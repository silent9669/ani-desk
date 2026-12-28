use ani_desk_core::providers::StreamInfo;
use anyhow::{bail, Context, Result};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tokio::fs::{self, File};
use tokio::io::AsyncWriteExt;
use tokio::time::timeout;

const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_READ_IDLE_TIMEOUT: Duration = Duration::from_secs(45);
const DOWNLOAD_REQUEST_TIMEOUT: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRequest {
    pub id: String,
    pub provider: String,
    pub anime_id: String,
    pub episode_id: String,
    pub anime_title: String,
    pub cover_url: String,
    pub episode_number: u32,
    pub episode_title: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadResult {
    pub id: String,
    pub file_path: String,
    pub file_name: String,
    pub bytes_downloaded: u64,
    pub media_kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEvent {
    pub event: String,
    pub progress: f64,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub completed_segments: Option<usize>,
    pub total_segments: Option<usize>,
    pub file_name: Option<String>,
}

struct MediaPlaylist {
    initialization: Option<Url>,
    segments: Vec<Url>,
}

pub async fn download_episode(
    app: &AppHandle,
    proxy: &crate::proxy::ProxyState,
    stream: &StreamInfo,
    request: &DownloadRequest,
    on_event: &Channel<DownloadEvent>,
) -> Result<DownloadResult> {
    let source_url = Url::parse(&stream.video_url).context("Stream URL is invalid")?;
    let source_path = source_url.path().to_ascii_lowercase();
    let client = build_client(stream)?;
    let mime = if !source_path.ends_with(".m3u8") && !source_path.ends_with(".mpd") {
        client
            .head(source_url.clone())
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .ok()
            .and_then(|r| {
                r.headers()
                    .get("content-type")?
                    .to_str()
                    .ok()
                    .map(str::to_owned)
            })
            .unwrap_or_default()
    } else {
        String::new()
    };
    let kind = ani_desk_core::media::stream_kind(&stream.video_url, &mime);
    let is_hls = kind == "hls";
    let ffmpeg = tool("ffmpeg");
    let extension = match kind {
        "dash" => "mp4",
        "hls" if ffmpeg.is_some() => "mp4",
        "hls" => "ts",
        _ => direct_media_extension(source_url.path()),
    };
    let destination = destination_path(app, request, extension).await?;
    let file_name = destination
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("ani-desk-download")
        .to_string();
    let partial = partial_path(&destination);

    send_event(
        on_event,
        DownloadEvent {
            event: "started".into(),
            progress: 0.0,
            downloaded_bytes: 0,
            total_bytes: None,
            completed_segments: None,
            total_segments: None,
            file_name: Some(file_name.clone()),
        },
    );

    let outcome = if kind == "dash" || (is_hls && ffmpeg.is_some()) {
        let session = proxy.create_session(stream).await?;
        let result = remux(&session.playback_url, &partial, kind == "dash").await;
        if result.is_err() && is_hls {
            let _ = fs::remove_file(&partial).await;
            // The built-in path also handles providers that wrap TS packets.
            let raw = partial_path(&partial);
            let converted = match download_hls(&client, source_url, &raw, on_event).await {
                Ok(_) => remux(raw.to_str().context("Invalid path")?, &partial, false).await,
                Err(err) => Err(err),
            };
            let _ = fs::remove_file(raw).await;
            converted
        } else {
            result
        }
    } else if is_hls {
        download_hls(&client, source_url, &partial, on_event).await
    } else {
        download_direct(&client, source_url, &partial, on_event).await
    };

    let bytes_downloaded = match outcome {
        Ok(bytes) => bytes,
        Err(error) => {
            let _ = fs::remove_file(&partial).await;
            return Err(error);
        }
    };

    if let Err(error) = fs::rename(&partial, &destination).await {
        let _ = fs::remove_file(&partial).await;
        return Err(error).with_context(|| format!("Could not finish {}", destination.display()));
    }

    save_captions(&client, stream, &destination).await;
    send_event(
        on_event,
        DownloadEvent {
            event: "finished".into(),
            progress: 100.0,
            downloaded_bytes: bytes_downloaded,
            total_bytes: Some(bytes_downloaded),
            completed_segments: None,
            total_segments: None,
            file_name: Some(file_name.clone()),
        },
    );

    Ok(DownloadResult {
        id: request.id.clone(),
        file_path: destination.to_string_lossy().into_owned(),
        file_name,
        bytes_downloaded,
        media_kind: if kind == "native" {
            "direct".into()
        } else {
            format!("{kind}-{extension}")
        },
    })
}

pub async fn validated_registered_path(app: &AppHandle, registered_path: &str) -> Result<PathBuf> {
    let root = app
        .path()
        .download_dir()
        .context("The system Downloads folder is unavailable")?
        .join("ani-desk");
    fs::create_dir_all(&root)
        .await
        .with_context(|| format!("Could not create {}", root.display()))?;
    let canonical_root = fs::canonicalize(&root)
        .await
        .with_context(|| format!("Could not inspect {}", root.display()))?;
    let candidate = PathBuf::from(registered_path);
    let resolved = if fs::try_exists(&candidate).await.unwrap_or(false) {
        fs::canonicalize(&candidate)
            .await
            .with_context(|| format!("Could not inspect {}", candidate.display()))?
    } else {
        let relative = candidate
            .strip_prefix(&root)
            .context("The registered download is outside the ani-desk download folder")?;
        if relative.as_os_str().is_empty()
            || relative
                .components()
                .any(|component| !matches!(component, Component::Normal(_)))
        {
            bail!("The registered download path is invalid");
        }

        let mut ancestor = candidate
            .parent()
            .context("The registered download path has no parent")?;
        while !fs::try_exists(ancestor).await.unwrap_or(false) {
            ancestor = ancestor
                .parent()
                .context("The registered download is outside the ani-desk download folder")?;
            if !ancestor.starts_with(&root) {
                bail!("The registered download is outside the ani-desk download folder");
            }
        }
        let canonical_ancestor = fs::canonicalize(ancestor)
            .await
            .with_context(|| format!("Could not inspect {}", ancestor.display()))?;
        if !canonical_ancestor.starts_with(&canonical_root) {
            bail!("The registered download is outside the ani-desk download folder");
        }
        canonical_ancestor.join(candidate.strip_prefix(ancestor)?)
    };

    if !resolved.starts_with(&canonical_root) {
        bail!("The registered download is outside the ani-desk download folder");
    }
    Ok(resolved)
}

fn build_client(stream: &StreamInfo) -> Result<Client> {
    let mut headers = HeaderMap::new();
    for (name, value) in &stream.headers {
        headers.insert(
            HeaderName::from_bytes(name.as_bytes()).context("Invalid stream header name")?,
            HeaderValue::from_str(value).context("Invalid stream header value")?,
        );
    }

    let source_url = Url::parse(&stream.video_url).context("Stream URL is invalid")?;
    let allow_invalid_certs = is_mp4upload_host(&source_url);
    Client::builder()
        .connect_timeout(DOWNLOAD_CONNECT_TIMEOUT)
        .timeout(DOWNLOAD_REQUEST_TIMEOUT)
        .default_headers(headers)
        .danger_accept_invalid_certs(allow_invalid_certs)
        .build()
        .context("Could not create the download client")
}

fn is_mp4upload_host(url: &Url) -> bool {
    url.host_str().is_some_and(|host| {
        host.eq_ignore_ascii_case("mp4upload.com")
            || host.to_ascii_lowercase().ends_with(".mp4upload.com")
    })
}

async fn download_direct(
    client: &Client,
    url: Url,
    partial: &Path,
    on_event: &Channel<DownloadEvent>,
) -> Result<u64> {
    let mut response = client
        .get(url)
        .send()
        .await
        .context("Direct media download failed")?
        .error_for_status()
        .context("The media host rejected the download")?;
    let mime = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    anyhow::ensure!(
        !mime.starts_with("text/")
            && !mime.contains("json")
            && ani_desk_core::media::stream_kind("", mime) == "native",
        "Expected video data, received a page or manifest"
    );
    let total = response.content_length();
    let mut file = File::create(partial)
        .await
        .with_context(|| format!("Could not create {}", partial.display()))?;
    let mut downloaded = 0_u64;

    while let Some(chunk) = timeout(DOWNLOAD_READ_IDLE_TIMEOUT, response.chunk())
        .await
        .context("Media download stalled while waiting for data")?
        .context("Media download was interrupted")?
    {
        file.write_all(&chunk)
            .await
            .context("Could not write the media file")?;
        downloaded += chunk.len() as u64;
        send_event(
            on_event,
            DownloadEvent {
                event: "progress".into(),
                progress: total
                    .filter(|value| *value > 0)
                    .map(|value| downloaded as f64 / value as f64 * 100.0)
                    .unwrap_or(0.0),
                downloaded_bytes: downloaded,
                total_bytes: total,
                completed_segments: None,
                total_segments: None,
                file_name: None,
            },
        );
    }

    file.flush()
        .await
        .context("Could not flush the media file")?;
    anyhow::ensure!(downloaded > 0, "Empty video");
    Ok(downloaded)
}

async fn download_hls(
    client: &Client,
    source_url: Url,
    partial: &Path,
    on_event: &Channel<DownloadEvent>,
) -> Result<u64> {
    let playlist = resolve_media_playlist(client, source_url).await?;
    let mut file = File::create(partial)
        .await
        .with_context(|| format!("Could not create {}", partial.display()))?;
    let total_segments = playlist.segments.len();
    let mut downloaded = 0_u64;

    if let Some(initialization) = playlist.initialization {
        let bytes = fetch_bytes(client, initialization, "HLS initialization segment").await?;
        file.write_all(&bytes)
            .await
            .context("Could not write the HLS initialization segment")?;
        downloaded += bytes.len() as u64;
    }

    for (index, segment) in playlist.segments.into_iter().enumerate() {
        let bytes = fetch_bytes(client, segment, "HLS media segment").await?;
        let bytes = ani_desk_core::media::segment_payload(&bytes)?;
        file.write_all(bytes)
            .await
            .context("Could not write an HLS media segment")?;
        downloaded += bytes.len() as u64;
        let completed = index + 1;
        send_event(
            on_event,
            DownloadEvent {
                event: "progress".into(),
                progress: completed as f64 / total_segments as f64 * 100.0,
                downloaded_bytes: downloaded,
                total_bytes: None,
                completed_segments: Some(completed),
                total_segments: Some(total_segments),
                file_name: None,
            },
        );
    }

    file.flush()
        .await
        .context("Could not flush the HLS media file")?;
    anyhow::ensure!(downloaded > 0, "Empty video");
    Ok(downloaded)
}

async fn resolve_media_playlist(client: &Client, source_url: Url) -> Result<MediaPlaylist> {
    let mut playlist_url = source_url;
    let mut body = fetch_text(client, playlist_url.clone()).await?;

    for _ in 0..3 {
        let Some(variant) = highest_bandwidth_variant(&playlist_url, &body)? else {
            break;
        };
        playlist_url = variant;
        body = fetch_text(client, playlist_url.clone()).await?;
    }

    if body.lines().any(|line| {
        let line = line.trim().to_ascii_uppercase();
        line.starts_with("#EXT-X-KEY") && !line.contains("METHOD=NONE")
    }) {
        bail!("Encrypted HLS downloads are not supported by this provider yet");
    }
    if body
        .lines()
        .any(|line| line.trim().starts_with("#EXT-X-BYTERANGE"))
    {
        bail!("Byte-range HLS downloads are not supported by this provider yet");
    }

    let initialization = body
        .lines()
        .find_map(|line| parse_map_uri(line.trim()))
        .map(|value| join_playlist_url(&playlist_url, &value))
        .transpose()?;
    let segments = body
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(|line| join_playlist_url(&playlist_url, line))
        .collect::<Result<Vec<_>>>()?;

    if segments.is_empty() {
        bail!("The HLS playlist did not contain downloadable media segments");
    }

    Ok(MediaPlaylist {
        initialization,
        segments,
    })
}

fn highest_bandwidth_variant(base: &Url, body: &str) -> Result<Option<Url>> {
    let mut pending_bandwidth = None;
    let mut variants = Vec::new();

    for line in body.lines().map(str::trim) {
        if line.starts_with("#EXT-X-STREAM-INF") {
            pending_bandwidth = Some(parse_bandwidth(line));
        } else if !line.is_empty() && !line.starts_with('#') {
            if let Some(bandwidth) = pending_bandwidth.take() {
                variants.push((bandwidth, join_playlist_url(base, line)?));
            }
        }
    }

    variants.sort_by_key(|(bandwidth, _)| *bandwidth);
    Ok(variants.pop().map(|(_, url)| url))
}

fn parse_bandwidth(line: &str) -> u64 {
    line.split(',')
        .find_map(|part| part.trim().strip_prefix("BANDWIDTH="))
        .and_then(|value| value.parse().ok())
        .unwrap_or(0)
}

fn parse_map_uri(line: &str) -> Option<String> {
    let attributes = line.strip_prefix("#EXT-X-MAP:")?;
    let uri = attributes
        .split(',')
        .find_map(|part| part.trim().strip_prefix("URI="))?;
    Some(uri.trim_matches('"').to_string())
}

fn join_playlist_url(base: &Url, value: &str) -> Result<Url> {
    base.join(value)
        .with_context(|| format!("Invalid HLS resource URL in {}", base))
}

async fn fetch_text(client: &Client, url: Url) -> Result<String> {
    let response = timeout(DOWNLOAD_READ_IDLE_TIMEOUT, client.get(url).send())
        .await
        .context("Timed out while fetching the HLS playlist")?
        .context("Could not fetch the HLS playlist")?
        .error_for_status()
        .context("The HLS host rejected the playlist request")?;
    timeout(DOWNLOAD_READ_IDLE_TIMEOUT, response.text())
        .await
        .context("Timed out while reading the HLS playlist")?
        .context("Could not read the HLS playlist")
}

async fn fetch_bytes(client: &Client, url: Url, label: &str) -> Result<Vec<u8>> {
    let response = timeout(DOWNLOAD_READ_IDLE_TIMEOUT, client.get(url).send())
        .await
        .with_context(|| format!("Timed out while fetching {label}"))?
        .with_context(|| format!("Could not fetch {label}"))?
        .error_for_status()
        .with_context(|| format!("The media host rejected a {label} request"))?;
    Ok(timeout(DOWNLOAD_READ_IDLE_TIMEOUT, response.bytes())
        .await
        .with_context(|| format!("Timed out while reading {label}"))?
        .with_context(|| format!("Could not read {label}"))?
        .to_vec())
}

async fn destination_path(
    app: &AppHandle,
    request: &DownloadRequest,
    extension: &str,
) -> Result<PathBuf> {
    let root = app
        .path()
        .download_dir()
        .context("The system Downloads folder is unavailable")?
        .join("ani-desk")
        .join(sanitize_file_component(&request.anime_title));
    fs::create_dir_all(&root)
        .await
        .with_context(|| format!("Could not create {}", root.display()))?;

    let episode_title = request
        .episode_title
        .as_deref()
        .filter(|title| !title.trim().is_empty())
        .map(sanitize_file_component);
    let stem = match episode_title {
        Some(title) if !is_generic_episode_title(&title, request.episode_number) => {
            format!("E{:02} - {}", request.episode_number, title)
        }
        _ => format!("Episode {:02}", request.episode_number),
    };

    unique_path(&root, &stem, extension).await
}

fn is_generic_episode_title(title: &str, episode_number: u32) -> bool {
    title.eq_ignore_ascii_case(&format!("Episode {episode_number}"))
        || title.eq_ignore_ascii_case(&format!("Episode {episode_number:02}"))
}

async fn unique_path(directory: &Path, stem: &str, extension: &str) -> Result<PathBuf> {
    for suffix in 0..10_000_u32 {
        let name = if suffix == 0 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem} ({suffix}).{extension}")
        };
        let candidate = directory.join(name);
        if !fs::try_exists(&candidate)
            .await
            .with_context(|| format!("Could not inspect {}", candidate.display()))?
        {
            return Ok(candidate);
        }
    }
    bail!("Could not choose a unique download file name")
}

fn partial_path(destination: &Path) -> PathBuf {
    let mut value = destination.as_os_str().to_os_string();
    value.push(".part");
    PathBuf::from(value)
}

fn sanitize_file_component(value: &str) -> String {
    let cleaned = value
        .chars()
        .map(|character| {
            if character.is_alphanumeric() || matches!(character, ' ' | '-' | '_' | '.') {
                character
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(['.', ' '])
        .chars()
        .take(120)
        .collect::<String>();

    if cleaned.is_empty() {
        "ani-desk".into()
    } else {
        cleaned
    }
}

fn direct_media_extension(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or_default();
    [
        "mkv", "webm", "m4v", "mov", "avi", "flv", "ogv", "ts", "m2ts", "wmv", "mpg", "mpeg", "3gp",
    ]
    .into_iter()
    .find(|v| v.eq_ignore_ascii_case(ext))
    .unwrap_or("mp4")
}

fn send_event(channel: &Channel<DownloadEvent>, event: DownloadEvent) {
    let _ = channel.send(event);
}

fn tool(name: &str) -> Option<PathBuf> {
    let standard = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from);
    standard
        .into_iter()
        .chain(std::env::split_paths(
            &std::env::var_os("PATH").unwrap_or_default(),
        ))
        .filter(|d| d.is_absolute())
        .map(|d| d.join(format!("{name}{}", std::env::consts::EXE_SUFFIX)))
        .find(|p| p.is_file())
}

async fn remux(input: &str, output: &Path, dash: bool) -> Result<u64> {
    let ffmpeg = tool("ffmpeg").context("Install FFmpeg for adaptive downloads")?;
    let mut temp = None;
    let mut command = if dash {
        let dir = output.with_file_name(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).await?;
        temp = Some(dir.clone());
        // Some macOS FFmpeg builds omit the DASH demuxer. yt-dlp can read
        // the existing loopback MPD, including separate audio/video renditions.
        let mut cmd = tokio::process::Command::new(
            tool("yt-dlp").context("Install yt-dlp for DASH downloads")?,
        );
        cmd.args([
            "--ignore-config",
            "--no-playlist",
            "--no-progress",
            "--no-part",
            "--no-cache-dir",
            "--ffmpeg-location",
        ])
        .arg(ffmpeg)
        .args([
            "-f",
            "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
            "--merge-output-format",
            "mp4",
            "--remux-video",
            "mp4",
            "-o",
        ])
        .arg(dir.join("media.%(ext)s"))
        .arg("--")
        .arg(input);
        cmd
    } else {
        let mut cmd = tokio::process::Command::new(ffmpeg);
        let protocol = if input.starts_with("http://127.0.0.1:") {
            "http,tcp"
        } else {
            "file"
        };
        cmd.args([
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            protocol,
            "-i",
            input,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
            "-n",
        ])
        .arg(output);
        cmd
    };
    let status = timeout(
        DOWNLOAD_REQUEST_TIMEOUT,
        command
            .kill_on_drop(true)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status(),
    )
    .await;
    if let Some(dir) = temp {
        let moved = if matches!(&status,Ok(Ok(s)) if s.success()) {
            fs::rename(dir.join("media.mp4"), output).await
        } else {
            Ok(())
        };
        let _ = fs::remove_dir_all(dir).await;
        moved?;
    }
    anyhow::ensure!(status??.success(), "Could not remux adaptive video");
    let len = fs::metadata(output).await?.len();
    anyhow::ensure!(len > 0, "Empty adaptive download");
    Ok(len)
}

pub fn caption_path(path: &Path, index: usize) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(format!(".ani-{index}.vtt"));
    PathBuf::from(name)
}
pub const CAPTIONS: usize = 8;
async fn save_captions(client: &Client, stream: &StreamInfo, path: &Path) {
    let mut tasks = tokio::task::JoinSet::new();
    for (index, sub) in stream.subtitles.iter().take(CAPTIONS).enumerate() {
        let dest = caption_path(path, index);
        let request = client.get(&sub.url).timeout(Duration::from_secs(12));
        let label = sub
            .language
            .chars()
            .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_'))
            .take(40)
            .collect::<String>();
        tasks.spawn(async move {
            let body = ani_desk_core::media::subtitle_body(request.send().await?).await?;
            anyhow::ensure!(body.contains("-->"), "No timed captions");
            let text = body.replacen("WEBVTT", &format!("WEBVTT {label}"), 1);
            let mut f = File::create_new(dest).await?;
            f.write_all(text.as_bytes()).await?;
            f.flush().await?;
            Ok::<_, anyhow::Error>(())
        });
    }
    while let Some(result) = tasks.join_next().await {
        if !matches!(result, Ok(Ok(()))) {
            tracing::warn!("A caption track could not be saved");
        }
    }
}
pub async fn saved_captions(path: &Path) -> Vec<(String, PathBuf)> {
    use tokio::io::AsyncReadExt;
    let mut tracks = vec![];
    for i in 0..CAPTIONS {
        let sub = caption_path(path, i);
        if !fs::symlink_metadata(&sub).await.is_ok_and(|m| m.is_file()) {
            continue;
        }
        let Ok(mut file) = File::open(&sub).await else {
            continue;
        };
        let mut buf = [0; 160];
        let Ok(n) = file.read(&mut buf).await else {
            continue;
        };
        let head = String::from_utf8_lossy(&buf[..n]);
        let lang = head
            .lines()
            .next()
            .and_then(|line| line.strip_prefix("WEBVTT "))
            .unwrap_or("Subtitles");
        tracks.push((lang.to_owned(), sub));
    }
    tracks
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::get, Router};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[tokio::test]
    #[ignore = "requires ffmpeg and yt-dlp"]
    async fn offline_round_trip() -> Result<()> {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).await?;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let base = format!("http://{}", listener.local_addr()?);
        let server = Router::new().fallback_service(tower_http::services::ServeDir::new(&root));
        let serving = tokio::spawn(async move { axum::serve(listener, server).await.unwrap() });
        fs::write(
            root.join("sub.srt"),
            "1\n00:00:00,000 --> 00:00:01,900\nTest\n",
        )
        .await?;
        let proxy = crate::proxy::ProxyState::start().await?;
        for (kind, ext) in [("hls", "m3u8"), ("dash", "mpd")] {
            let file = format!("test.{ext}");
            let created = tokio::process::Command::new("ffmpeg")
                .current_dir(&root)
                .args([
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=320x180:rate=24",
                    "-f",
                    "lavfi",
                    "-i",
                    "anullsrc",
                    "-t",
                    "2",
                    "-c:a",
                    "aac",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-f",
                    kind,
                    &file,
                ])
                .status()
                .await?;
            assert!(created.success());
            let stream = StreamInfo {
                video_url: format!("{base}/{file}"),
                subtitles: vec![ani_desk_core::providers::Subtitle {
                    url: format!("{base}/sub.srt"),
                    language: "en".into(),
                }],
                qualities: vec![],
                headers: Default::default(),
            };
            let session = proxy.create_session(&stream).await?;
            let output = root.join(format!("{kind}.mp4.part"));
            let result = remux(&session.playback_url, &output, kind == "dash").await;
            anyhow::ensure!(result.is_ok(), "{kind}: {result:?}");
            let path = root.join(format!("{kind}.mp4"));
            fs::rename(output, &path).await?;
            save_captions(&Client::new(), &stream, &path).await;
        }
        serving.abort();
        for kind in ["hls", "dash"] {
            let path = root.join(format!("{kind}.mp4"));
            let tracks = saved_captions(&path).await;
            assert_eq!(tracks[0].0, "en");
            let session = proxy.local(path, tracks).await?;
            let decoded = tokio::process::Command::new("ffmpeg")
                .args([
                    "-v",
                    "error",
                    "-i",
                    &session.playback_url,
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a:0",
                    "-frames:v",
                    "5",
                    "-f",
                    "null",
                    "-",
                ])
                .status()
                .await?;
            assert!(decoded.success());
        }
        fs::remove_dir_all(root).await?;
        Ok(())
    }
    #[test]
    fn selects_highest_bandwidth_hls_variant() {
        let base = Url::parse("https://cdn.example/master/index.m3u8").unwrap();
        let body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\nhigh/index.m3u8\n";
        let selected = highest_bandwidth_variant(&base, body).unwrap().unwrap();
        assert_eq!(
            selected.as_str(),
            "https://cdn.example/master/high/index.m3u8"
        );
    }

    #[test]
    fn sanitizes_cross_platform_file_names() {
        assert_eq!(
            sanitize_file_component("One Piece: Episode 1 / The Start?"),
            "One Piece Episode 1 The Start"
        );
        assert_eq!(sanitize_file_component("..."), "ani-desk");
    }

    #[test]
    fn only_relaxes_tls_for_mp4upload_hosts() {
        assert!(is_mp4upload_host(
            &Url::parse("https://mp4upload.com/video/123").unwrap()
        ));
        assert!(is_mp4upload_host(
            &Url::parse("https://cdn.mp4upload.com/video/123").unwrap()
        ));
        assert!(!is_mp4upload_host(
            &Url::parse("https://example.com/video?next=mp4upload.com").unwrap()
        ));
        assert!(!is_mp4upload_host(
            &Url::parse("https://mp4upload.com.evil.example/video").unwrap()
        ));
    }

    #[test]
    fn recognizes_padded_and_unpadded_generic_episode_titles() {
        assert!(is_generic_episode_title("Episode 1", 1));
        assert!(is_generic_episode_title("Episode 01", 1));
        assert!(is_generic_episode_title("episode 01", 1));
        assert!(!is_generic_episode_title("A New Beginning", 1));
    }

    #[test]
    fn parses_hls_initialization_map() {
        assert_eq!(
            parse_map_uri("#EXT-X-MAP:URI=\"init.mp4\",BYTERANGE=\"1000@0\""),
            Some("init.mp4".into())
        );
    }

    #[tokio::test]
    async fn assembles_local_hls_segments_in_playlist_order() {
        let router = Router::new()
            .route(
                "/master.m3u8",
                get(|| async { "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nmedia.m3u8\n" }),
            )
            .route(
                "/media.m3u8",
                get(|| async { "#EXTM3U\n#EXTINF:2,\nfirst.ts\n#EXTINF:2,\nsecond.ts\n" }),
            )
            .route("/first.ts", get(|| async { vec![1_u8, 2, 3] }))
            .route("/second.ts", get(|| async { vec![4_u8, 5, 6] }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let destination = std::env::temp_dir().join(format!("ani-desk-hls-{suffix}.ts.part"));
        let channel = Channel::<DownloadEvent>::new(|_| Ok(()));

        let downloaded = download_hls(
            &Client::new(),
            Url::parse(&format!("http://{address}/master.m3u8")).unwrap(),
            &destination,
            &channel,
        )
        .await
        .unwrap();
        let assembled = fs::read(&destination).await.unwrap();

        assert_eq!(downloaded, 6);
        assert_eq!(assembled, vec![1, 2, 3, 4, 5, 6]);
        let _ = fs::remove_file(destination).await;
        server.abort();
    }
}
