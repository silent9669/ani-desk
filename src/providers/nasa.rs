//! Documentaries from the NASA Image and Video Library.
use super::{Anime, AnimeProvider, Episode, Language, StreamInfo, Subtitle};
use anyhow::{ensure, Context, Result};
use async_trait::async_trait;
use serde_json::Value;
use std::time::Duration;
use url::Url;

const NAME: &str = "NASA";
const API: &str = "https://images-api.nasa.gov";

pub struct Nasa(reqwest::Client);
impl Default for Nasa {
    fn default() -> Self {
        Self(crate::net::client(Duration::from_secs(12)))
    }
}

fn valid_id(id: &str) -> bool {
    (1..=200).contains(&id.len()) && !id.contains(['/', '\\']) && !id.starts_with('.')
}
// The API lists its HTTPS media host with an http scheme.
fn resource(value: &Value) -> Option<String> {
    let mut url = Url::parse(value.as_str()?).ok()?;
    if url.host_str() != Some("images-assets.nasa.gov") {
        return None;
    }
    url.set_scheme("https").ok()?;
    Some(url.into())
}
fn stream(items: &Value) -> Result<StreamInfo> {
    let links: Vec<String> = items
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| resource(&item["href"]))
        .collect();
    let video_url = ["~large.mp4", "~medium.mp4", "~orig.mp4", "~mobile.mp4"]
        .iter()
        .find_map(|size| links.iter().find(|url| url.ends_with(size)))
        .context("No NASA video file")?
        .clone();
    let subtitles = [".vtt", ".srt"]
        .iter()
        .find_map(|kind| links.iter().find(|url| url.ends_with(kind)))
        .map(|url| Subtitle {
            language: "English".into(),
            url: url.clone(),
        })
        .into_iter()
        .collect();
    Ok(StreamInfo {
        video_url,
        subtitles,
        qualities: vec![],
        headers: Default::default(),
    })
}
impl Nasa {
    async fn json(&self, path: &[&str], params: &[(&str, &str)]) -> Result<Value> {
        let mut url = Url::parse(API)?;
        url.path_segments_mut()
            .map_err(|_| anyhow::anyhow!("Invalid NASA address"))?
            .extend(path);
        let response = self
            .0
            .get(url)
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
impl AnimeProvider for Nasa {
    fn name(&self) -> &str {
        NAME
    }
    fn language(&self) -> Language {
        Language::English
    }
    fn supported_languages(&self) -> Vec<String> {
        vec!["en".into()]
    }
    fn website_url(&self) -> Option<&'static str> {
        Some("https://images.nasa.gov")
    }
    async fn health_check(&self) -> Result<()> {
        ensure!(!self.search("apollo").await?.is_empty(), "No NASA results");
        Ok(())
    }
    async fn search(&self, query: &str) -> Result<Vec<Anime>> {
        let response = self
            .json(
                &["search"],
                &[
                    ("q", query.trim()),
                    ("media_type", "video"),
                    ("page_size", "20"),
                ],
            )
            .await?;
        Ok(response["collection"]["items"]
            .as_array()
            .context("Missing NASA results")?
            .iter()
            .filter_map(|entry| {
                let data = &entry["data"][0];
                let id = data["nasa_id"].as_str().filter(|id| valid_id(id))?;
                let mut item = Anime::new(NAME, Language::English, id, data["title"].as_str()?);
                item.cover_url = entry["links"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|link| link["render"] == "image")
                    .find_map(|link| resource(&link["href"]))
                    .unwrap_or_default();
                item.total_episodes = Some(1);
                item.synopsis = data["description"].as_str().map(String::from);
                Some(item)
            })
            .collect())
    }
    async fn get_episodes(&self, id: &str) -> Result<Vec<Episode>> {
        ensure!(valid_id(id), "Invalid NASA ID");
        Ok(vec![Episode::new(id, 1)])
    }
    async fn get_stream_url(&self, id: &str) -> Result<StreamInfo> {
        ensure!(valid_id(id), "Invalid NASA ID");
        stream(&self.json(&["asset", id], &[]).await?["collection"]["items"])
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prefers_large_video_and_upgrades_to_https() {
        let result = stream(&serde_json::json!([
            {"href":"http://images-assets.nasa.gov/video/a/a~orig.mp4"},
            {"href":"http://images-assets.nasa.gov/video/a/a~large.mp4"},
            {"href":"http://images-assets.nasa.gov/video/a/a.vtt"},
            {"href":"http://example.org/a~large.mp4"}
        ]))
        .unwrap();
        assert_eq!(
            result.video_url,
            "https://images-assets.nasa.gov/video/a/a~large.mp4"
        );
        assert_eq!(result.subtitles.len(), 1);
        assert!(stream(&serde_json::json!([])).is_err());
    }
}
