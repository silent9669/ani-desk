//! Public-domain and Creative Commons films from the Internet Archive.
use super::{Anime, AnimeProvider, Episode, Language, StreamInfo, Subtitle};
use anyhow::{ensure, Context, Result};
use async_trait::async_trait;
use serde_json::Value;
use std::time::Duration;
use url::Url;

const NAME: &str = "Internet Archive";
const BASE: &str = "https://archive.org";
// Anyone can upload to the Archive. Curated film shelves and an open license
// keep unlicensed uploads out of the results.
const FILMS: &str = "mediatype:movies AND licenseurl:*creativecommons* AND collection:(feature_films OR silent_films OR SciFi_Horror OR Film_Noir OR Comedy_Films OR animationandcartoons)";

pub struct Archive(reqwest::Client);
impl Default for Archive {
    fn default() -> Self {
        Self(crate::net::client(Duration::from_secs(12)))
    }
}

fn valid_id(id: &str) -> bool {
    (1..=100).contains(&id.len())
        && !id.starts_with('.')
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
}
fn link(kind: &str, id: &str, file: &str) -> Result<String> {
    let mut url = Url::parse(BASE)?;
    url.path_segments_mut()
        .map_err(|_| anyhow::anyhow!("Invalid Archive address"))?
        .extend([kind, id])
        .extend(file.split('/').filter(|part| !part.is_empty()));
    Ok(url.into())
}
fn stem(name: &str) -> &str {
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    stem.strip_suffix("_512kb")
        .or_else(|| stem.strip_suffix(".ia"))
        .unwrap_or(stem)
}
/// The best MP4 for each part of a film, in file order.
fn videos(files: &Value) -> Vec<&str> {
    let mut parts: Vec<(&str, u64, &str)> = Vec::new();
    for file in files.as_array().into_iter().flatten() {
        let Some(name) = file["name"].as_str() else {
            continue;
        };
        let height = file["height"]
            .as_str()
            .and_then(|h| h.parse().ok())
            .unwrap_or(0);
        if !name.to_ascii_lowercase().ends_with(".mp4")
            || file["private"] == "true"
            || height > 1080
        {
            continue;
        }
        match parts.iter_mut().find(|part| part.0 == stem(name)) {
            Some(part) if part.1 < height => (part.1, part.2) = (height, name),
            Some(_) => {}
            None => parts.push((stem(name), height, name)),
        }
    }
    parts.sort_by_key(|part| part.0);
    parts.into_iter().map(|part| part.2).collect()
}
fn subtitles(id: &str, files: &Value, video: &str) -> Vec<Subtitle> {
    files
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|file| {
            let name = file["name"].as_str()?;
            let suffix = name.strip_prefix(stem(video))?.to_ascii_lowercase();
            let label = suffix
                .strip_suffix(".srt")
                .or_else(|| suffix.strip_suffix(".vtt"))?;
            let language = match label.trim_matches(['.', '_', '-']) {
                "" | "asr" | "en" | "eng" | "english" => "English",
                "vi" | "vie" | "vietnamese" => "Vietnamese",
                "es" | "spa" | "spanish" => "es",
                "fr" | "fre" | "french" => "fr",
                _ => return None,
            };
            Some(Subtitle {
                language: language.into(),
                url: link("download", id, name).ok()?,
            })
        })
        .collect()
}
impl Archive {
    async fn json(&self, path: &str, params: &[(&str, &str)]) -> Result<Value> {
        let response = self
            .0
            .get(format!("{BASE}/{path}"))
            .query(params)
            .send()
            .await?
            .error_for_status()?;
        Ok(serde_json::from_slice(
            &crate::media::read_limited(response, 4 * 1024 * 1024).await?,
        )?)
    }
    async fn files(&self, id: &str) -> Result<Value> {
        ensure!(valid_id(id), "Invalid Archive ID");
        Ok(self.json(&format!("metadata/{id}"), &[]).await?["files"].take())
    }
}
#[async_trait]
impl AnimeProvider for Archive {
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
        Some("https://archive.org/details/feature_films")
    }
    async fn health_check(&self) -> Result<()> {
        ensure!(
            !self.search("nosferatu").await?.is_empty(),
            "No Archive results"
        );
        Ok(())
    }
    async fn search(&self, query: &str) -> Result<Vec<Anime>> {
        // Keep the user's text out of the Archive's query syntax.
        let words = query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty())
            .map(str::to_lowercase)
            .collect::<Vec<_>>()
            .join(" ");
        if words.is_empty() {
            return Ok(vec![]);
        }
        let response = self
            .json(
                "advancedsearch.php",
                &[
                    ("q", &format!("title:({words}) AND {FILMS}")),
                    ("fl[]", "identifier"),
                    ("fl[]", "title"),
                    ("fl[]", "year"),
                    ("sort[]", "downloads desc"),
                    ("rows", "20"),
                    ("output", "json"),
                ],
            )
            .await?;
        Ok(response["response"]["docs"]
            .as_array()
            .context("Missing Archive results")?
            .iter()
            .filter_map(|doc| {
                let id = doc["identifier"].as_str().filter(|id| valid_id(id))?;
                let mut item = Anime::new(NAME, Language::English, id, doc["title"].as_str()?);
                item.cover_url = link("services", "img", id).ok()?;
                item.synopsis = doc["year"].as_u64().map(|year| year.to_string());
                Some(item)
            })
            .collect())
    }
    async fn get_episodes(&self, id: &str) -> Result<Vec<Episode>> {
        let files = self.files(id).await?;
        let parts = videos(&files);
        Ok(parts
            .iter()
            .enumerate()
            .map(|(index, name)| {
                let mut episode = Episode::new(format!("{id}/{name}"), index as u32 + 1);
                if parts.len() > 1 {
                    episode.title = Some(stem(name).replace('_', " "));
                }
                episode
            })
            .collect())
    }
    async fn get_stream_url(&self, episode_id: &str) -> Result<StreamInfo> {
        let (id, video) = episode_id
            .split_once('/')
            .context("Invalid Archive episode")?;
        let files = self.files(id).await?;
        ensure!(
            videos(&files).contains(&video),
            "This film is no longer available"
        );
        Ok(StreamInfo {
            video_url: link("download", id, video)?,
            subtitles: subtitles(id, &files, video),
            qualities: vec![],
            headers: Default::default(),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picks_one_file_per_part_and_its_captions() {
        let files = serde_json::json!([
            {"name":"film 2.mp4","height":"480"},
            {"name":"film 1_512kb.mp4","height":"240"},
            {"name":"film 1.mp4","height":"720"},
            {"name":"film 1.asr.srt"},
            {"name":"film 1.vi.vtt"},
            {"name":"film 1.zz.srt"},
            {"name":"film 2.srt"},
            {"name":"locked.mp4","private":"true"},
            {"name":"huge.mp4","height":"2160"}
        ]);
        assert_eq!(videos(&files), ["film 1.mp4", "film 2.mp4"]);
        let tracks = subtitles("item", &files, "film 1.mp4");
        assert_eq!(tracks.len(), 2);
        assert_eq!(
            tracks[0].url,
            "https://archive.org/download/item/film%201.asr.srt"
        );
        assert_eq!(tracks[1].language, "Vietnamese");
        assert!(!valid_id("../x") && !valid_id("a/b") && valid_id("Night.Of_1"));
    }
}
