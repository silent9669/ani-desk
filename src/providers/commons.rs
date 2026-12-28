//! Wikimedia Commons videos with English or Vietnamese timed text.
use super::{Anime, AnimeProvider, Episode, Language, ProviderCapabilities, StreamInfo, Subtitle};
use anyhow::{ensure, Context, Result};
use async_trait::async_trait;
use serde_json::Value;
use std::time::Duration;
use url::Url;

const NAME: &str = "Wikimedia Commons";
const API: &str = "https://commons.wikimedia.org/w/api.php";

pub struct Commons(reqwest::Client);
impl Default for Commons {
    fn default() -> Self {
        Self(crate::net::client(Duration::from_secs(12)))
    }
}

fn resource(value: &Value, host: &str) -> Option<String> {
    let url = Url::parse(value.as_str()?).ok()?;
    (url.scheme() == "https"
        && url.host_str() == Some(host)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none())
    .then(|| url.into())
}
fn tracks(info: &Value) -> Vec<Subtitle> {
    info["timedtext"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|track| {
            let language = match track["srclang"].as_str()? {
                "en" => "English",
                "vi" => "Vietnamese",
                _ => return None,
            };
            Some(Subtitle {
                language: language.into(),
                url: resource(&track["src"], "commons.wikimedia.org")?,
            })
        })
        .collect()
}
fn stream(info: &Value) -> Result<StreamInfo> {
    let video_url = info["derivatives"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let height = item["height"].as_u64()?;
            let url = resource(&item["src"], "upload.wikimedia.org")?;
            (height <= 1080 && url.ends_with(".webm")).then_some((height, url))
        })
        .max_by_key(|(h, _)| *h)
        .map(|(_, url)| url)
        .or_else(|| resource(&info["url"], "upload.wikimedia.org"))
        .context("No Commons video file")?;
    Ok(StreamInfo {
        video_url,
        subtitles: tracks(info),
        qualities: vec![],
        headers: Default::default(),
    })
}
impl Commons {
    async fn query(&self, params: &[(&str, &str)]) -> Result<Vec<Value>> {
        let response = self
            .0
            .get(API)
            .header(
                "User-Agent",
                "ani-desk/1.0 (https://github.com/silent9669/ani-desk)",
            )
            .query(&[
                ("action", "query"),
                ("format", "json"),
                ("formatversion", "2"),
                ("prop", "videoinfo"),
            ])
            .query(params)
            .send()
            .await?
            .error_for_status()?;
        let mut data: Value =
            serde_json::from_slice(&crate::media::read_limited(response, 4 * 1024 * 1024).await?)?;
        if let Some(message) = data["error"]["info"].as_str() {
            anyhow::bail!("Commons: {message}")
        }
        if data["query"].is_null() {
            return Ok(vec![]);
        }
        Ok(serde_json::from_value(data["query"]["pages"].take())?)
    }
    async fn video(&self, id: &str) -> Result<StreamInfo> {
        let page = id.parse::<u64>()?;
        ensure!(page > 0, "Invalid Commons ID");
        let pages = self
            .query(&[("pageids", id), ("viprop", "url|timedtext|derivatives")])
            .await?;
        let item = pages.first().context("Missing Commons page")?;
        ensure!(
            item["ns"] == 6 && item["pageid"] == page,
            "Expected a Commons file"
        );
        stream(&item["videoinfo"][0])
    }
}
#[async_trait]
impl AnimeProvider for Commons {
    fn name(&self) -> &'static str {
        NAME
    }
    fn language(&self) -> Language {
        Language::English
    }
    fn supported_languages(&self) -> Vec<String> {
        vec!["en".into(), "vi".into()]
    }
    fn website_url(&self) -> Option<&'static str> {
        Some("https://commons.wikimedia.org")
    }
    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            details: false,
            ..Default::default()
        }
    }
    async fn health_check(&self) -> Result<()> {
        self.video("71719912").await.map(|_| ())
    }
    async fn search(&self, query: &str) -> Result<Vec<Anime>> {
        let search = format!("filetype:video {}", query.trim());
        let search_results = self
            .query(&[
                ("generator", "search"),
                ("gsrnamespace", "6"),
                ("gsrsearch", &search),
                ("gsrlimit", "12"),
                ("viprop", "url|timedtext"),
                ("viurlwidth", "360"),
            ])
            .await;
        // The full-text service can be overloaded while the file title index is healthy.
        let mut pages = match search_results {
            Ok(pages) => pages,
            Err(error) if error.to_string().contains("too busy") => {
                self.query(&[
                    ("generator", "allpages"),
                    ("gapnamespace", "6"),
                    ("gapprefix", query.trim()),
                    ("gaplimit", "12"),
                    ("viprop", "url|timedtext"),
                    ("viurlwidth", "360"),
                ])
                .await?
            }
            Err(error) => return Err(error),
        };
        pages.sort_by_key(|p| p["index"].as_u64());
        Ok(pages
            .iter()
            .filter_map(|p| {
                let info = &p["videoinfo"][0];
                let captions = tracks(info);
                let language = if captions.iter().any(|t| t.language == "English") {
                    Language::English
                } else if !captions.is_empty() {
                    Language::Vietnamese
                } else {
                    return None;
                };
                let filename = p["title"].as_str()?.strip_prefix("File:")?;
                let title = filename.rsplit_once('.').map_or(filename, |(stem, _)| stem);
                let mut item = Anime::new(NAME, language, p["pageid"].as_u64()?.to_string(), title);
                item.cover_url = resource(&info["thumburl"], "thumb.wikimedia.org")
                    .or_else(|| resource(&info["thumburl"], "upload.wikimedia.org"))
                    .unwrap_or_default();
                item.total_episodes = Some(1);
                item.synopsis = Some(format!(
                    "Wikimedia Commons · {}",
                    captions
                        .iter()
                        .map(|t| t.language.as_str())
                        .collect::<Vec<_>>()
                        .join(" / ")
                ));
                Some(item)
            })
            .collect())
    }
    async fn get_episodes(&self, id: &str) -> Result<Vec<Episode>> {
        ensure!(id.parse::<u64>()? > 0, "Invalid Commons ID");
        Ok(vec![Episode::new(id, 1)])
    }
    async fn get_stream_url(&self, id: &str) -> Result<StreamInfo> {
        self.video(id).await
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pairs_tracks_and_limits_video_hosts() {
        let info = serde_json::json!({"derivatives":[
            {"height":720,"src":"https://upload.wikimedia.org/test.webm"},
            {"height":1080,"src":"https://invalid.example/test.webm"}],
            "timedtext":[{"srclang":"en","src":"https://commons.wikimedia.org/en.vtt"},
            {"srclang":"vi","src":"https://commons.wikimedia.org/vi.vtt"},
            {"srclang":"en","src":"file:///private"}]});
        let result = stream(&info).unwrap();
        assert_eq!(result.video_url, "https://upload.wikimedia.org/test.webm");
        assert_eq!(result.subtitles.len(), 2);
        assert_eq!(result.subtitles[1].language, "Vietnamese");
    }
    #[tokio::test]
    #[ignore = "requires Wikimedia Commons"]
    async fn commons_caption_metadata() -> Result<()> {
        let provider = Commons::default();
        let results = provider.search("Elephants Dream").await?;
        let item = results
            .iter()
            .find(|item| item.id == "71719912")
            .context("No matching video")?;
        let video = provider.resolve_stream(&item.id).await?;
        eprintln!(
            "Commons: {:?}",
            video
                .subtitles
                .iter()
                .map(|t| &t.language)
                .collect::<Vec<_>>()
        );
        ensure!(!video.subtitles.is_empty(), "No timed text");
        Ok(())
    }
}
