use ani_desk_core::{
    media,
    providers::{StreamInfo, Subtitle},
};
use anyhow::{Context, Result};
use axum::body::Body;
use axum::extract::{Path, RawQuery, State};
use axum::http::{header as axum_header, HeaderMap, HeaderName, HeaderValue, Response, StatusCode};
use axum::routing::get;
use axum::Router;
use std::time::{Duration, Instant};

use reqwest::{header as reqwest_header, Client};

use std::collections::HashMap;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::RwLock;
use tower_http::cors::{Any, CorsLayer};
use url::Url;
use uuid::Uuid;

#[derive(Clone)]
pub struct ProxyState {
    base_url: String,
    client: Client,
    insecure_client: Client,
    sessions: Arc<RwLock<HashMap<String, ProxySession>>>,
}

#[derive(Clone)]
struct ProxySession {
    files: Vec<std::path::PathBuf>,
    stream_url: String,
    headers: HashMap<String, String>,
    created: Instant,
    resources: Arc<RwLock<Resources>>,
    playback: PlaybackSession,
    allow_invalid_certs: bool,
}

#[derive(Clone)]
pub struct PlaybackSession {
    pub subtitles: Vec<Subtitle>,
    pub session_id: String,
    pub playback_url: String,
}

// URLs are scoped to one playback session. Clients can only request
// resources issued by the proxy from provider metadata or a manifest.
#[derive(Default)]
struct Resources {
    urls: HashMap<String, Url>,
    tokens: HashMap<Url, String>,
    order: std::collections::VecDeque<String>,
}
fn register(resources: &mut Resources, url: &Url) -> String {
    if let Some(id) = resources.tokens.get(url) {
        return id.clone();
    }
    let ext = match media::stream_kind(url.as_str(), "") {
        "hls" => ".m3u8",
        _ if url.path().ends_with(".ts") || url.path().ends_with(".png") => ".ts",
        _ if url.path().ends_with(".mp4") => ".mp4",
        _ if url.path().ends_with(".m4s") => ".m4s",
        _ => "",
    };
    let id = format!("{}{ext}", Uuid::new_v4());
    if resources.order.len() >= 8192 {
        if let Some(key) = resources.order.pop_front() {
            if let Some(old) = resources.urls.remove(&key) {
                resources.tokens.remove(&old);
            }
        }
    }
    resources.tokens.insert(url.clone(), id.clone());
    resources.urls.insert(id.clone(), url.clone());
    resources.order.push_back(id.clone());
    id
}

impl ProxyState {
    pub async fn start() -> Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .context("Failed to bind playback proxy")?;
        let addr = listener
            .local_addr()
            .context("Failed to read proxy address")?;
        let state = Self {
            base_url: format!("http://{}", addr),
            client: Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::limited(10))
                .build()
                .context("Failed to create proxy HTTP client")?,
            insecure_client: Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::limited(10))
                .danger_accept_invalid_certs(true)
                .build()
                .context("Failed to create fallback proxy HTTP client")?,
            sessions: Arc::new(RwLock::new(HashMap::new())),
        };

        let app = Router::new()
            .route("/play/:session_id", get(play_session))
            .route("/local/:session_id/:index", get(play_file))
            .route("/resource/:session_id/:token", get(play_resource))
            .route(
                "/dash/:session_id/base/:token/*path",
                get(play_dash_resource),
            )
            .layer(
                CorsLayer::new()
                    .allow_origin(Any)
                    .allow_methods(Any)
                    .allow_headers(Any),
            )
            .with_state(state.clone());

        tauri::async_runtime::spawn(async move {
            if let Err(error) = axum::serve(listener, app).await {
                tracing::error!("Playback proxy stopped: {}", error);
            }
        });

        Ok(state)
    }

    pub async fn create_session(&self, stream: &StreamInfo) -> Result<PlaybackSession> {
        if stream.video_url.trim().is_empty() {
            anyhow::bail!("Cannot proxy an empty stream URL");
        }

        let session_id = Uuid::new_v4().to_string();
        let playback_url = format!("{}/play/{}", self.base_url, session_id);
        let mut resources = Resources::default();
        let subtitles = stream
            .subtitles
            .iter()
            .filter_map(|track| {
                let url = Url::parse(&track.url).ok()?;
                if !matches!(url.scheme(), "https" | "http") {
                    return None;
                }
                let token = register(&mut resources, &url);
                Some(Subtitle {
                    language: track.language.clone(),
                    url: format!("{}/resource/{session_id}/{token}", self.base_url),
                })
            })
            .collect();
        let playback = PlaybackSession {
            session_id: session_id.clone(),
            playback_url,
            subtitles,
        };
        let mut sessions = self.sessions.write().await;
        sessions.retain(|_, s| s.created.elapsed() < Duration::from_secs(6 * 3600));
        if sessions.len() >= 32 {
            if let Some(key) = sessions
                .iter()
                .min_by_key(|(_, s)| s.created)
                .map(|(k, _)| k.clone())
            {
                sessions.remove(&key);
            }
        }
        sessions.insert(
            session_id,
            ProxySession {
                files: vec![],
                stream_url: stream.video_url.clone(),
                headers: stream.headers.clone(),
                allow_invalid_certs: requires_insecure_tls(stream),
                created: Instant::now(),
                resources: Arc::new(RwLock::new(resources)),
                playback: playback.clone(),
            },
        );
        Ok(playback)
    }

    pub async fn local(
        &self,
        path: std::path::PathBuf,
        tracks: Vec<(String, std::path::PathBuf)>,
    ) -> Result<PlaybackSession> {
        // Reuse session expiration and the same opaque IDs that mpv understands.
        let mut session = self
            .create_session(&StreamInfo {
                video_url: "offline:".into(),
                subtitles: vec![],
                qualities: vec![],
                headers: Default::default(),
            })
            .await?;
        let base = format!("{}/local/{}", self.base_url, session.session_id);
        session.playback_url = format!("{base}/0");
        let mut files = vec![path];
        for (language, file) in tracks {
            session.subtitles.push(Subtitle {
                language,
                url: format!("{base}/{}", files.len()),
            });
            files.push(file);
        }
        let mut sessions = self.sessions.write().await;
        let entry = sessions
            .get_mut(&session.session_id)
            .context("Session expired")?;
        entry.files = files;
        entry.playback = session.clone();
        Ok(session)
    }

    pub async fn playback(&self, id: &str) -> Option<PlaybackSession> {
        self.sessions
            .read()
            .await
            .get(id)
            .map(|s| s.playback.clone())
    }
}

async fn play_file(
    State(state): State<ProxyState>,
    Path((id, index)): Path<(String, usize)>,
    req: axum::extract::Request,
) -> Response<Body> {
    let file = state
        .sessions
        .read()
        .await
        .get(&id)
        .filter(|s| s.created.elapsed() < Duration::from_secs(6 * 3600))
        .and_then(|s| s.files.get(index))
        .cloned();
    let Some(path) = file else {
        return text_response(StatusCode::NOT_FOUND, "Unknown local track");
    };
    if !tokio::fs::symlink_metadata(&path)
        .await
        .is_ok_and(|m| m.is_file())
    {
        return text_response(StatusCode::NOT_FOUND, "File unavailable");
    }
    let mut service = tower_http::services::ServeFile::new(path);
    match service.try_call(req).await {
        Ok(response) => response.map(Body::new),
        Err(_) => text_response(StatusCode::NOT_FOUND, "File unavailable"),
    }
}

async fn play_session(
    State(state): State<ProxyState>,
    Path(session_id): Path<String>,
    incoming_headers: HeaderMap,
) -> Response<Body> {
    let Some(session) = state.sessions.read().await.get(&session_id).cloned() else {
        return text_response(StatusCode::NOT_FOUND, "Playback session not found");
    };

    proxy_url(
        &state,
        &session_id,
        &session,
        &session.stream_url,
        &incoming_headers,
        false,
    )
    .await
}

async fn play_resource(
    State(state): State<ProxyState>,
    Path((id, token)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response<Body> {
    let Some(session) = state.sessions.read().await.get(&id).cloned() else {
        return text_response(StatusCode::NOT_FOUND, "Unknown session");
    };
    let Some(url) = session.resources.read().await.urls.get(&token).cloned() else {
        return text_response(StatusCode::NOT_FOUND, "Unknown resource");
    };
    let subtitle = session
        .playback
        .subtitles
        .iter()
        .any(|t| t.url.ends_with(&format!("/{token}")));
    proxy_url(&state, &id, &session, url.as_str(), &headers, subtitle).await
}

async fn play_dash_resource(
    State(state): State<ProxyState>,
    Path((id, token, path)): Path<(String, String, String)>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response<Body> {
    let Some(session) = state.sessions.read().await.get(&id).cloned() else {
        return text_response(StatusCode::NOT_FOUND, "Unknown session");
    };
    let Some(base) = session.resources.read().await.urls.get(&token).cloned() else {
        return text_response(StatusCode::NOT_FOUND, "Unknown resource");
    };
    let Ok(mut url) = base.join(&path) else {
        return text_response(StatusCode::BAD_REQUEST, "Invalid path");
    };
    if base.origin() != url.origin() {
        return text_response(StatusCode::BAD_REQUEST, "Invalid origin");
    }
    if let Some(query) = query {
        let combined = match url.query() {
            Some(old) if !old.is_empty() => format!("{old}&{query}"),
            _ => query,
        };
        url.set_query(Some(&combined));
    }
    proxy_url(&state, &id, &session, url.as_str(), &headers, false).await
}

async fn proxy_url(
    state: &ProxyState,
    session_id: &str,
    session: &ProxySession,
    url: &str,
    incoming_headers: &HeaderMap,
    subtitle: bool,
) -> Response<Body> {
    let client = if session.allow_invalid_certs && session.stream_url == url {
        &state.insecure_client
    } else {
        &state.client
    };
    let mut request = client.get(url);
    for (key, value) in &session.headers {
        request = request.header(key.as_str(), value.as_str());
    }
    request = request.header(reqwest_header::ACCEPT_ENCODING, "identity");

    let expects_manifest = media::stream_kind(url, "") != "native";
    let wrapped = Url::parse(url).is_ok_and(|u| media::is_wrapped_segment(&u, ""));
    if !subtitle && !expects_manifest && !wrapped {
        for header_name in [axum_header::RANGE, axum_header::IF_RANGE] {
            if let Some(value) = incoming_headers
                .get(header_name.as_str())
                .and_then(|value| value.to_str().ok())
            {
                request = request.header(header_name.as_str(), value);
            }
        }
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(error) => {
            return text_response(
                StatusCode::BAD_GATEWAY,
                &format!("Failed to fetch upstream stream: {}", error.without_url()),
            );
        }
    };

    let status = StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::OK);
    let content_type = response
        .headers()
        .get(reqwest_header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string();

    let upstream_headers = response.headers().clone();

    let base = response.url().clone();
    if !status.is_success() {
        return text_response(status, "Upstream media unavailable");
    }
    if subtitle {
        return match media::subtitle_body(response).await {
            Ok(vtt) => response_with_body(status, "text/vtt; charset=utf-8", Body::from(vtt)),
            Err(_) => text_response(StatusCode::BAD_GATEWAY, "Invalid subtitles"),
        };
    }
    let mut kind = media::stream_kind(base.as_str(), &content_type);
    if kind == "native" && expects_manifest {
        kind = media::stream_kind(url, "");
    }
    if kind != "native" {
        let Ok(bytes) = media::read_limited(response, 8 * 1024 * 1024).await else {
            return text_response(StatusCode::BAD_GATEWAY, "Cannot read manifest");
        };
        let text = String::from_utf8_lossy(&bytes);
        let mut resources = session.resources.write().await;
        let (mime, body) = if kind == "hls" {
            if !text
                .trim_start_matches('\u{feff}')
                .trim_start()
                .starts_with("#EXTM3U")
            {
                return text_response(StatusCode::BAD_GATEWAY, "Invalid HLS playlist");
            }
            (
                "application/vnd.apple.mpegurl",
                media::rewrite_hls(&base, &text, |url| {
                    format!(
                        "{}/resource/{session_id}/{}",
                        state.base_url,
                        register(&mut resources, url)
                    )
                }),
            )
        } else {
            (
                "application/dash+xml",
                media::rewrite_dash(&base, &text, |url| {
                    format!(
                        "{}/dash/{session_id}/base/{}/",
                        state.base_url,
                        register(&mut resources, url)
                    )
                }),
            )
        };
        return response_with_body(StatusCode::OK, mime, Body::from(body));
    }
    if status == StatusCode::OK && (wrapped || media::is_wrapped_segment(&base, &content_type)) {
        return match media::segment_body(response).await {
            Ok(bytes) => response_with_body(status, "video/mp2t", Body::from(bytes)),
            Err(_) => text_response(StatusCode::BAD_GATEWAY, "Invalid transport stream"),
        };
    }

    response_with_stream(
        status,
        &upstream_headers,
        if content_type.is_empty() {
            "application/octet-stream"
        } else {
            &content_type
        },
        Body::from_stream(response.bytes_stream()),
    )
}

fn requires_insecure_tls(stream: &StreamInfo) -> bool {
    Url::parse(&stream.video_url).is_ok_and(|url| {
        url.host_str()
            .is_some_and(|host| host == "mp4upload.com" || host.ends_with(".mp4upload.com"))
    })
}

fn response_with_body(status: StatusCode, content_type: &str, body: Body) -> Response<Body> {
    let mut headers = HeaderMap::new();
    if let Ok(value) = HeaderValue::from_str(content_type) {
        headers.insert(axum_header::CONTENT_TYPE, value);
    }

    let mut response = Response::new(body);
    *response.status_mut() = status;
    *response.headers_mut() = headers;
    response
}

fn response_with_stream(
    status: StatusCode,
    upstream_headers: &reqwest_header::HeaderMap,
    content_type: &str,
    body: Body,
) -> Response<Body> {
    let mut response = response_with_body(status, content_type, body);
    for name in [
        "accept-ranges",
        "content-length",
        "content-range",
        "cache-control",
        "etag",
        "last-modified",
    ] {
        copy_upstream_header(response.headers_mut(), upstream_headers, name);
    }
    response
}

fn copy_upstream_header(
    outgoing: &mut HeaderMap,
    upstream_headers: &reqwest_header::HeaderMap,
    name: &str,
) {
    let Some(value) = upstream_headers
        .get(name)
        .and_then(|value| value.to_str().ok())
    else {
        return;
    };

    let Ok(header_name) = HeaderName::from_bytes(name.as_bytes()) else {
        return;
    };
    let Ok(header_value) = HeaderValue::from_str(value) else {
        return;
    };

    outgoing.insert(header_name, header_value);
}

fn text_response(status: StatusCode, message: &str) -> Response<Body> {
    response_with_body(
        status,
        "text/plain; charset=utf-8",
        Body::from(message.to_string()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use ani_desk_core::providers::{allanime::AllAnimeProvider, AnimeProvider};

    #[test]
    fn limits_invalid_certificate_fallback_to_mp4upload_sessions() {
        let normal = StreamInfo {
            video_url: "https://cdn.example.com/video.mp4".into(),
            subtitles: Vec::new(),
            qualities: Vec::new(),
            headers: HashMap::new(),
        };
        assert!(!requires_insecure_tls(&normal));

        let mut mp4upload = normal.clone();
        mp4upload.video_url = "https://a4.mp4upload.com/video.mp4".into();
        assert!(requires_insecure_tls(&mp4upload));

        let mut redirected = normal;
        redirected
            .headers
            .insert("Referer".into(), "https://www.mp4upload.com/".into());
        assert!(!requires_insecure_tls(&redirected));
    }

    #[tokio::test]
    #[ignore = "requires live AllAnime and mp4upload network access"]
    async fn live_allanime_episode_plays_through_local_proxy() -> Result<()> {
        let provider = AllAnimeProvider::new();
        let anime = provider
            .search("One Piece: Gyojin Tou-hen")
            .await?
            .into_iter()
            .find(|anime| anime.title == "One Piece: Gyojin Tou-hen")
            .context("AllAnime title was not found")?;
        let episode = provider
            .get_episodes(&anime.id)
            .await?
            .into_iter()
            .find(|episode| episode.number == 1)
            .context("AllAnime episode 1 was not found")?;
        let stream = provider.get_stream_url(&episode.id).await?;

        let proxy = ProxyState::start().await?;
        let session = proxy.create_session(&stream).await?;
        let mut response = Client::new().get(session.playback_url).send().await?;
        anyhow::ensure!(
            response.status().is_success(),
            "local playback proxy returned HTTP {}",
            response.status()
        );
        let content_type = response
            .headers()
            .get(reqwest_header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        if content_type.contains("mpegurl") {
            let playlist = response.text().await?;
            anyhow::ensure!(
                playlist.starts_with("#EXTM3U"),
                "proxy returned invalid HLS"
            );
            let resource_url = playlist
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty() && !line.starts_with('#'))
                .context("proxy HLS playlist contained no resource")?;
            let mut resource = Client::new().get(resource_url).send().await?;
            anyhow::ensure!(
                resource.status().is_success(),
                "proxy HLS resource returned HTTP {}",
                resource.status()
            );
            let first_chunk = resource
                .chunk()
                .await?
                .context("proxy HLS resource returned an empty body")?;
            anyhow::ensure!(!first_chunk.is_empty(), "proxy HLS resource was empty");
        } else {
            anyhow::ensure!(
                content_type.starts_with("video/") || content_type == "application/octet-stream",
                "local playback proxy returned {content_type}"
            );
            let first_chunk = response
                .chunk()
                .await?
                .context("local playback proxy returned an empty body")?;
            anyhow::ensure!(
                !first_chunk.is_empty(),
                "local playback proxy returned no media"
            );
        }
        Ok(())
    }

    #[test]
    fn registered_urls_are_opaque_and_stable() {
        let mut resources = Resources::default();
        let url = Url::parse("https://cdn.example/segment.ts?secret=opaque").unwrap();
        let token = register(&mut resources, &url);
        assert_eq!(token, register(&mut resources, &url));
        assert!(!token.contains("secret"));
        assert_eq!(resources.urls[&token], url);
    }

    async fn fixture(segment: Vec<u8>) -> Result<(ProxyState, PlaybackSession)> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let base = format!("http://{}", listener.local_addr()?);
        let origin=Router::new()
            .route("/start.m3u8",get(||async {axum::response::Redirect::temporary("/show/master.m3u8")}))
            .route("/show/master.m3u8",get(||async {"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nindex.m3u8\n"}))
            .route("/show/index.m3u8",get(||async {"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\nchunk.png\n#EXT-X-ENDLIST\n"}))
            .route("/show/chunk.png",get(move|headers:HeaderMap|async move{
                assert_eq!(headers.get("referer").unwrap(),"https://source.example/");
                let mut bytes=b"\x89PNG\r\n\x1a\n".to_vec();
                bytes.extend(segment);
                ([(axum_header::CONTENT_TYPE,"image/png")],bytes)
            }))
            .route("/en.srt",get(||async{"1\n00:00:00,000 --> 00:00:01,000\nHello\n"}));
        tokio::spawn(async move { axum::serve(listener, origin).await.unwrap() });
        let proxy = ProxyState::start().await?;
        let session = proxy
            .create_session(&StreamInfo {
                video_url: format!("{base}/start.m3u8"),
                headers: HashMap::from([("Referer".into(), "https://source.example/".into())]),
                qualities: vec![],
                subtitles: vec![Subtitle {
                    language: "English".into(),
                    url: format!("{base}/en.srt"),
                }],
            })
            .await?;
        Ok((proxy, session))
    }

    #[tokio::test]
    async fn nested_hls_and_subtitles_through_proxy() -> Result<()> {
        let mut segment = vec![0; 600];
        for n in [0, 188, 376] {
            segment[n] = 0x47;
        }
        let (proxy, session) = fixture(segment.clone()).await?;
        let mut url = session.playback_url;
        for _ in 0..2 {
            let manifest = reqwest::get(&url).await?.error_for_status()?.text().await?;
            url = manifest
                .lines()
                .find(|l| l.starts_with("http"))
                .context("media URL missing")?
                .into();
            assert!(url.starts_with(&proxy.base_url));
        }
        let response = reqwest::get(url).await?.error_for_status()?;
        assert_eq!(response.headers()["content-type"], "video/mp2t");
        assert_eq!(response.bytes().await?.as_ref(), segment);
        let captions = reqwest::get(&session.subtitles[0].url)
            .await?
            .error_for_status()?
            .text()
            .await?;
        assert!(captions.starts_with("WEBVTT") && captions.contains("00:00:01.000"));
        let bad = format!("{}/resource/{}/unknown", proxy.base_url, session.session_id);
        assert_eq!(reqwest::get(bad).await?.status().as_u16(), 404);
        Ok(())
    }

    #[tokio::test]
    #[ignore = "requires ffmpeg and mpv on PATH"]
    async fn decodes_synthetic_hls_frames() -> Result<()> {
        use tokio::process::Command;
        let ts = Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=320x180:rate=24",
                "-t",
                "2",
                "-an",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-f",
                "mpegts",
                "pipe:1",
            ])
            .output()
            .await?;
        anyhow::ensure!(
            ts.status.success(),
            "{}",
            String::from_utf8_lossy(&ts.stderr)
        );
        let (_, session) = fixture(ts.stdout).await?;
        let output = tokio::time::timeout(
            Duration::from_secs(15),
            Command::new("ffmpeg")
                .args([
                    "-v",
                    "error",
                    "-i",
                    &session.playback_url,
                    "-map",
                    "0:v",
                    "-f",
                    "framemd5",
                    "pipe:1",
                ])
                .kill_on_drop(true)
                .output(),
        )
        .await??;
        anyhow::ensure!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let frames = String::from_utf8_lossy(&output.stdout)
            .lines()
            .filter(|l| l.starts_with("0,"))
            .count();
        assert_eq!(frames, 48);
        let mpv = tokio::time::timeout(
            Duration::from_secs(15),
            Command::new("mpv")
                .args([
                    "--no-config",
                    "--vo=null",
                    "--ao=null",
                    "--no-audio",
                    "--frames=8",
                    "--hwdec=auto-safe",
                    &session.playback_url,
                ])
                .kill_on_drop(true)
                .output(),
        )
        .await??;
        anyhow::ensure!(
            mpv.status.success(),
            "{} {}",
            String::from_utf8_lossy(&mpv.stdout),
            String::from_utf8_lossy(&mpv.stderr)
        );
        Ok(())
    }
}

#[cfg(test)]
mod offline_tests {
    use super::*;
    #[tokio::test]
    async fn offline_playback_seeks_and_serves_only_registered_captions() -> Result<()> {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        tokio::fs::create_dir(&root).await?;
        let path = root.join("a.mp4");
        let sub = root.join("a.vtt");
        tokio::fs::write(&path, b"0123456789").await?;
        tokio::fs::write(&sub, b"WEBVTT").await?;
        let state = ProxyState::start().await?;
        let session = state.local(path, vec![("en".into(), sub)]).await?;
        let client = Client::new();
        let response = client
            .get(&session.playback_url)
            .header("Range", "bytes=2-4")
            .send()
            .await?;
        assert_eq!(response.status().as_u16(), 206);
        assert_eq!(response.text().await?, "234");
        assert_eq!(
            client
                .get(&session.subtitles[0].url)
                .send()
                .await?
                .text()
                .await?,
            "WEBVTT"
        );
        assert_eq!(
            client
                .get(format!("{}2", session.playback_url))
                .send()
                .await?
                .status()
                .as_u16(),
            404
        );
        tokio::fs::remove_dir_all(root).await?;
        Ok(())
    }
}
