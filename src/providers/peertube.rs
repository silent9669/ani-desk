//! PeerTube's public video API. Only configured instances supply playback URLs.
use super::{Anime, AnimeProvider, Episode, Language, StreamInfo, Subtitle};
use anyhow::{ensure, Context, Result};
use async_trait::async_trait;
use serde_json::Value;
use std::time::Duration;
use url::Url;

pub struct PeerTube {
    name: &'static str,
    base: &'static str,
    client: reqwest::Client,
}

fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}
fn secure(base: &str, value: &Value) -> Option<String> {
    let url = Url::parse(base).ok()?.join(value.as_str()?).ok()?;
    (url.scheme() == "https"
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none())
    .then(|| url.to_string())
}
fn media_url(base: &str, v: &Value) -> Option<String> {
    let playlists = v["streamingPlaylists"].as_array().into_iter().flatten();
    if let Some(hls) = playlists
        .clone()
        .find_map(|p| secure(base, &p["playlistUrl"]))
    {
        return Some(hls);
    }
    v["files"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(playlists.flat_map(|p| p["files"].as_array().into_iter().flatten()))
        .filter_map(|f| {
            Some((
                f["resolution"]["id"].as_u64().unwrap_or_default(),
                secure(base, &f["fileUrl"]).or_else(|| secure(base, &f["fileDownloadUrl"]))?,
            ))
        })
        .max_by_key(|f| f.0)
        .map(|f| f.1)
}
impl PeerTube {
    pub fn community() -> Self {
        Self::new("PeerTube", "https://peertube.tv")
    }
    pub fn blender() -> Self {
        Self::new("Blender", "https://video.blender.org")
    }
    fn new(name: &'static str, base: &'static str) -> Self {
        Self {
            name,
            base,
            client: crate::net::client(Duration::from_secs(12)),
        }
    }
    async fn json(&self, path: &str, params: &[(&str, &str)]) -> Result<Value> {
        let response = self
            .client
            .get(format!("{}/api/v1/{path}", self.base))
            .query(params)
            .send()
            .await?
            .error_for_status()?;
        Ok(serde_json::from_slice(
            &crate::media::read_limited(response, 4 * 1024 * 1024).await?,
        )?)
    }
}
#[async_trait]
impl AnimeProvider for PeerTube {
    fn name(&self) -> &str {
        self.name
    }
    fn language(&self) -> Language {
        Language::English
    }
    fn supported_languages(&self) -> Vec<String> {
        vec!["en".into()]
    }
    fn website_url(&self) -> Option<&'static str> {
        Some(self.base)
    }
    async fn health_check(&self) -> Result<()> {
        self.json("config", &[]).await?;
        Ok(())
    }
    async fn search(&self, query: &str) -> Result<Vec<Anime>> {
        let response = self
            .json(
                "search/videos",
                &[("search", query), ("count", "20"), ("nsfw", "false")],
            )
            .await?;
        Ok(response["data"]
            .as_array()
            .context("Missing PeerTube video list")?
            .iter()
            .filter_map(|v| {
                let id = v["uuid"].as_str()?;
                if !valid_id(id) || v["isLive"] == true || v["nsfw"] == true {
                    return None;
                }
                let mut item = Anime::new(self.name, Language::English, id, v["name"].as_str()?);
                item.cover_url = secure(self.base, &v["thumbnailPath"]).unwrap_or_default();
                item.banner_url = secure(self.base, &v["previewPath"]);
                item.total_episodes = Some(1);
                item.synopsis = v["description"].as_str().map(String::from);
                Some(item)
            })
            .collect())
    }
    async fn get_episodes(&self, id: &str) -> Result<Vec<Episode>> {
        ensure!(valid_id(id), "Invalid video ID");
        Ok(vec![Episode::new(id, 1)])
    }
    async fn get_stream_url(&self, id: &str) -> Result<StreamInfo> {
        ensure!(valid_id(id), "Invalid video ID");
        let video = self.json(&format!("videos/{id}"), &[]).await?;
        let video_url = media_url(self.base, &video).context("No public PeerTube stream")?;
        let captions = self
            .json(&format!("videos/{id}/captions"), &[])
            .await
            .unwrap_or_default();
        let subtitles = captions["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| {
                Some(Subtitle {
                    language: v["language"]["id"].as_str()?.to_owned(),
                    url: secure(self.base, &v["captionPath"])?,
                })
            })
            .collect();
        Ok(StreamInfo {
            video_url,
            subtitles,
            headers: Default::default(),
            qualities: vec![],
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selects_playlist_then_best_file() {
        let mut v = serde_json::json!({"files":[{"fileUrl":"/a.mp4","resolution":{"id":360}},{"fileUrl":"/b.mp4","resolution":{"id":720}}],"streamingPlaylists":[{"playlistUrl":"file:///etc/passwd"}]});
        assert_eq!(
            media_url("https://example.org", &v).unwrap(),
            "https://example.org/b.mp4"
        );
        v["streamingPlaylists"][0]["playlistUrl"] = "/index.m3u8".into();
        assert_eq!(
            media_url("https://example.org", &v).unwrap(),
            "https://example.org/index.m3u8"
        );
        assert!(!valid_id("../bad"));
    }
    #[tokio::test]
    #[ignore = "live network"]
    async fn live_public_video_metadata() {
        for p in [PeerTube::community(), PeerTube::blender()] {
            let results = p.search("animation").await.unwrap();
            let id = &results[0].id;
            let stream = p.resolve_stream(id).await.unwrap();
            let response = p
                .client
                .get(stream.video_url)
                .header("Range", "bytes=0-2047")
                .send()
                .await
                .unwrap();
            assert!(
                response.status().is_success(),
                "{} {}",
                p.name,
                response.status()
            );
            eprintln!("{} stream {}", p.name, response.status());
        }
    }
}
