use ani_desk_core::providers::{
    allanime::AllAnimeProvider, animegg::AnimeGgProvider, kkphim::KkphimProvider,
    moviebox::MovieBoxProvider, ophim::OphimProvider, AnimeProvider, StreamInfo,
};
use anyhow::{Context, Result};
use reqwest::{header, Client, Url};
use std::time::Duration;

async fn assert_live_playback(provider: &dyn AnimeProvider, query: &str) -> Result<()> {
    let anime_results = provider.search(query).await?;
    let mut last_error = None;

    for anime in anime_results.into_iter().take(5) {
        let episodes = match provider.get_episodes(&anime.id).await {
            Ok(episodes) => episodes,
            Err(error) => {
                last_error = Some(error);
                continue;
            }
        };

        for episode in episodes.into_iter().rev().take(24) {
            match provider.get_stream_url(&episode.id).await {
                Ok(stream) => {
                    probe_stream(&stream).await.with_context(|| {
                        format!(
                            "{} resolved {} episode {}, but its media was not playable",
                            provider.name(),
                            anime.title,
                            episode.number
                        )
                    })?;
                    eprintln!(
                        "{} playback passed: {} episode {}",
                        provider.name(),
                        anime.title,
                        episode.number
                    );
                    return Ok(());
                }
                Err(error) => last_error = Some(error),
            }
        }
    }

    Err(last_error
        .unwrap_or_else(|| anyhow::anyhow!("{} returned no playable episodes", provider.name())))
}

async fn probe_stream(stream: &StreamInfo) -> Result<()> {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .timeout(Duration::from_secs(20))
        .build()?;
    let (url, content_type, body) =
        fetch_media(&client, &stream.video_url, &stream.headers).await?;

    if content_type.contains("mpegurl")
        || url.path().to_ascii_lowercase().contains(".m3u8")
        || body.starts_with(b"#EXTM3U")
    {
        let playlist = String::from_utf8(body)?;
        let media_url = first_playlist_resource(&url, &playlist)
            .context("HLS playlist contained no media playlist or segment")?;
        let (media_url, media_type, media_body) =
            fetch_media(&client, media_url.as_str(), &stream.headers).await?;

        if media_type.contains("mpegurl")
            || media_url.path().to_ascii_lowercase().contains(".m3u8")
            || media_body.starts_with(b"#EXTM3U")
        {
            let media_playlist = String::from_utf8(media_body)?;
            let segment_url = first_playlist_resource(&media_url, &media_playlist)
                .context("HLS media playlist contained no segment")?;
            let (_, _, segment) =
                fetch_media(&client, segment_url.as_str(), &stream.headers).await?;
            anyhow::ensure!(!segment.is_empty(), "HLS segment was empty");
        } else {
            anyhow::ensure!(!media_body.is_empty(), "HLS resource was empty");
        }
    } else if content_type.contains("dash+xml") || url.path().to_ascii_lowercase().contains(".mpd")
    {
        let manifest = String::from_utf8(body)?;
        anyhow::ensure!(manifest.contains("<MPD"), "DASH manifest was invalid");
    } else {
        anyhow::ensure!(!body.is_empty(), "media response was empty");
    }

    Ok(())
}

async fn fetch_media(
    client: &Client,
    url: &str,
    headers: &std::collections::HashMap<String, String>,
) -> Result<(Url, String, Vec<u8>)> {
    let mut request = client
        .get(url)
        .header(header::RANGE, "bytes=0-262143")
        .header(header::ACCEPT_ENCODING, "identity");
    for (name, value) in headers {
        request = request.header(name, value);
    }
    let mut response = request.send().await?;
    let status = response.status();
    anyhow::ensure!(
        status.is_success() || status == reqwest::StatusCode::PARTIAL_CONTENT,
        "media request returned HTTP {status}"
    );
    let final_url = response.url().clone();
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        let remaining = 262_144usize.saturating_sub(body.len());
        if remaining == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
    }
    Ok((final_url, content_type, body))
}

fn first_playlist_resource(base: &Url, playlist: &str) -> Option<Url> {
    playlist
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        .and_then(|line| base.join(line).ok())
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_allanime_live_health() -> Result<()> {
    AllAnimeProvider::new().health_check().await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_animegg_live_health() -> Result<()> {
    AnimeGgProvider::new().health_check().await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_kkphim_live_health() -> Result<()> {
    KkphimProvider::new().health_check().await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_ophim_live_health() -> Result<()> {
    OphimProvider::new().health_check().await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_allanime_live_playback() -> Result<()> {
    assert_live_playback(&AllAnimeProvider::new(), "One Piece").await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_animegg_live_playback() -> Result<()> {
    assert_live_playback(&AnimeGgProvider::new(), "One Piece").await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_kkphim_live_playback() -> Result<()> {
    assert_live_playback(&KkphimProvider::new(), "One Piece").await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_ophim_live_playback() -> Result<()> {
    assert_live_playback(&OphimProvider::new(), "One Piece").await
}

#[tokio::test]
#[ignore = "requires live provider network access"]
async fn test_moviebox_live_playback() -> Result<()> {
    assert_live_playback(&MovieBoxProvider::new(), "One Piece").await
}

/// Probe metadata and HLS manifests only. Video decoding is tested separately
/// with a locally generated fixture in the desktop proxy tests.
#[tokio::test]
#[ignore = "requires live provider network access"]
async fn added_sources() -> Result<()> {
    use ani_desk_core::{config::Config, providers::ProviderRegistry};
    let registry = ProviderRegistry::new(&Config::default());
    let mut tasks = tokio::task::JoinSet::new();
    for name in ["Miruro", "AniZone", "AnimeHay", "VSMov"] {
        let provider = registry.get_provider(name).unwrap().clone();
        tasks.spawn(async move {
            let probe = async {
                let results = provider.timed_search("One Piece").await?;
                eprintln!("{name}: {} shows", results.len());
                let show = results
                    .iter()
                    .find(|a| {
                        a.title.eq_ignore_ascii_case("One Piece")
                            || a.alt_title
                                .as_deref()
                                .is_some_and(|title| title.eq_ignore_ascii_case("One Piece"))
                    })
                    .context("No results")?;
                let episodes = provider.get_episodes(&show.id).await?;
                eprintln!("{name}: {} episodes for {}", episodes.len(), show.title);
                let stream = provider
                    .resolve_stream(&episodes.first().context("No episodes")?.id)
                    .await?;
                let url = Url::parse(&stream.video_url)?;
                if url.path().ends_with(".m3u8") {
                    let mut request = Client::new().get(url);
                    for (key, value) in stream.headers {
                        request = request.header(key, value);
                    }
                    let response = request.send().await.map_err(reqwest::Error::without_url)?;
                    anyhow::ensure!(
                        response.status().is_success(),
                        "manifest HTTP {}",
                        response.status()
                    );
                    let data =
                        ani_desk_core::media::read_limited(response, 4 * 1024 * 1024).await?;
                    anyhow::ensure!(data.starts_with(b"#EXTM3U"), "expected HLS");
                    eprintln!("{name}: HLS OK, {} subtitles", stream.subtitles.len());
                } else {
                    eprintln!("{name}: resolved non-HLS URL");
                }
                Ok::<_, anyhow::Error>(())
            };
            let status = tokio::time::timeout(Duration::from_secs(50), probe)
                .await
                .map_err(anyhow::Error::from)
                .and_then(|r| r);
            if let Err(e) = &status {
                eprintln!("{name}: {e}");
            }
            status.is_ok()
        });
    }
    let mut count = 0;
    while let Some(result) = tasks.join_next().await {
        if result? {
            count += 1;
        }
    }
    anyhow::ensure!(count == 4, "{count}/4 passed");
    Ok(())
}

#[tokio::test]
#[ignore = "live network"]
async fn open_film_sources_play() -> Result<()> {
    use ani_desk_core::providers::{archive::Archive, nasa::Nasa};
    assert_live_playback(&Archive::default(), "nosferatu").await?;
    assert_live_playback(&Nasa::default(), "apollo 11").await
}
