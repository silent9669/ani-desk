//! VSMov. Media proxies normalize PNG-prefixed transport stream segments.

use super::{episode_number, Anime, AnimeProvider, Episode, Language, StreamInfo, Subtitle};
use crate::net;
use anyhow::{Context, Result};
use async_trait::async_trait;
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;
use url::Url;

const NAME: &str = "VSMov";
const SITE: &str = "https://vsmov.com";

pub struct VsMov {
    client: reqwest::Client,
}

impl Default for VsMov {
    fn default() -> Self {
        Self::new()
    }
}

impl VsMov {
    pub fn new() -> Self {
        Self {
            client: net::client(Duration::from_secs(20)),
        }
    }

    async fn page(&self, url: &str, referer: &str) -> Result<String> {
        net::text(&self.client, NAME, url, &[("Referer", referer)]).await
    }

    async fn detail(&self, slug: &str) -> Result<Value> {
        anyhow::ensure!(net::is_slug(slug), "VSMov show id is invalid");
        let body = self.page(&format!("{SITE}/api/phim/{slug}"), SITE).await?;
        serde_json::from_str(&body).context("VSMov sent something that is not JSON")
    }
}

fn items(detail: &Value) -> impl Iterator<Item = &Value> {
    detail["episodes"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|server| server["server_data"].as_array().into_iter().flatten())
}

fn parse_episodes(slug: &str, detail: &Value) -> Vec<Episode> {
    let mut episodes: Vec<Episode> = items(detail)
        .filter_map(|item| {
            let number = episode_number(item["name"].as_str()?);
            (number > 0).then(|| Episode::new(format!("{slug}:{number}"), number))
        })
        .collect();
    episodes.sort_by_key(|e| e.number);
    episodes.dedup_by_key(|e| e.number);
    episodes
}

/// Preserve available dialogue tracks in both library languages.
fn parse_subtitles(embed: &str, origin: &Url) -> Vec<Subtitle> {
    let tracks: Vec<Value> = Regex::new(r"(?m)^\s*subtitles:\s*(\[.*\]),\s*$")
        .ok()
        .and_then(|pattern| pattern.captures(embed))
        .and_then(|found| serde_json::from_str(&found[1]).ok())
        .unwrap_or_default();
    tracks
        .iter()
        .filter_map(|track| {
            let language = match track["code"].as_str()? {
                "vie" | "vi" => "Vietnamese",
                "eng" | "en" => "English",
                _ => return None,
            };
            let url = origin.join(track["url"].as_str()?).ok()?;
            (url.scheme() == "https" && url.username().is_empty() && url.password().is_none()).then(
                || Subtitle {
                    language: language.into(),
                    url: url.into(),
                },
            )
        })
        .collect()
}

#[async_trait]
impl AnimeProvider for VsMov {
    fn name(&self) -> &'static str {
        NAME
    }

    fn language(&self) -> Language {
        Language::Vietnamese
    }
    fn supported_languages(&self) -> Vec<String> {
        vec!["vi".into(), "en".into()]
    }
    fn website_url(&self) -> Option<&'static str> {
        Some(SITE)
    }
    fn capabilities(&self) -> super::ProviderCapabilities {
        super::ProviderCapabilities {
            details: false,
            subtitles: true,
            ..Default::default()
        }
    }

    async fn search(&self, query: &str) -> Result<Vec<Anime>> {
        let mut url = Url::parse(&format!("{SITE}/api/tim-kiem"))?;
        url.query_pairs_mut()
            .append_pair("keyword", query)
            .append_pair("limit", "40");
        let body = self.page(url.as_str(), SITE).await?;
        let response: Value =
            serde_json::from_str(&body).context("VSMov sent something that is not JSON")?;
        Ok(response["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| {
                let mut anime = Anime::new(
                    NAME,
                    Language::Vietnamese,
                    item["slug"].as_str()?,
                    item["name"].as_str()?,
                );
                anime.alt_title = item["origin_name"].as_str().map(str::to_string);
                anime.cover_url = item["thumb_url"].as_str().unwrap_or_default().to_string();
                Some(anime)
            })
            .collect())
    }

    async fn get_episodes(&self, anime_id: &str) -> Result<Vec<Episode>> {
        Ok(parse_episodes(anime_id, &self.detail(anime_id).await?))
    }

    async fn get_stream_url(&self, episode_id: &str) -> Result<StreamInfo> {
        let (slug, number) = episode_id
            .split_once(':')
            .context("VSMov episode id is invalid")?;
        let number: u32 = number.parse().context("VSMov episode id is invalid")?;
        let detail = self.detail(slug).await?;
        let embed = items(&detail)
            .find(|item| {
                item["name"]
                    .as_str()
                    .is_some_and(|name| episode_number(name) == number)
            })
            .and_then(|item| item["link_embed"].as_str())
            .context("VSMov has no player for this episode")?;
        let embed = Url::parse(embed)?;
        anyhow::ensure!(embed.scheme() == "https", "VSMov's player is not HTTPS");
        let hash = embed
            .path()
            .strip_prefix("/video/")
            .filter(|hash| net::is_slug(hash))
            .context("VSMov's player link changed")?
            .to_string();
        let origin = format!("{}/", embed.origin().ascii_serialization());
        let page = self.page(embed.as_str(), SITE).await?;
        let video_url = format!("{origin}stream/{hash}/master.m3u8");
        Ok(StreamInfo {
            qualities: vec![],
            video_url,
            subtitles: parse_subtitles(&page, &embed),
            headers: HashMap::from([
                ("Referer".to_string(), origin),
                ("User-Agent".to_string(), net::BROWSER.to_string()),
            ]),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_episodes_and_vietnamese_subtitles() {
        let detail: Value = serde_json::from_str(
            r#"{"episodes":[{"server_data":[{"name":"2"},{"name":"1"},{"name":"1.5"}]}]}"#,
        )
        .unwrap();
        assert_eq!(
            parse_episodes("x", &detail)
                .iter()
                .map(|e| e.number)
                .collect::<Vec<_>>(),
            [1, 2]
        );
        let embed = "  subtitles: [{\"url\":\"/video/a/subtitle/vie.vtt\",\"code\":\"vie\"},{\"url\":\"/e.vtt\",\"code\":\"eng\"}],\n";
        let subtitles = parse_subtitles(embed, &Url::parse("https://v7.example/video/a").unwrap());
        assert_eq!(subtitles.len(), 2);
        assert_eq!(subtitles[1].language, "English");
        assert_eq!(
            subtitles[0].url,
            "https://v7.example/video/a/subtitle/vie.vtt"
        );
    }
}
