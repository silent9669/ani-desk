pub mod allanime;
pub mod animegg;
pub mod animehay;
pub mod animevietsub;
pub mod anizone;
pub mod archive;
pub mod commons;
pub mod hianime;
pub mod kkphim;
pub mod miruro;
pub mod moviebox;
pub mod nasa;
pub mod ophim;
pub mod peertube;
pub mod vsmov;

use crate::config::Config;
use anyhow::Result;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub search: bool,
    pub details: bool,
    pub episodes: bool,
    pub playback: bool,
    pub subtitles: bool,
}

impl Default for ProviderCapabilities {
    fn default() -> Self {
        Self {
            search: true,
            details: true,
            episodes: true,
            playback: true,
            subtitles: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Anime {
    #[serde(default)]
    pub alt_title: Option<String>,
    #[serde(default)]
    pub anilist_id: Option<i64>,
    pub id: String,
    pub provider: String,
    pub title: String,
    pub cover_url: String,
    pub banner_url: Option<String>,
    pub language: Language,
    pub total_episodes: Option<u32>,
    pub synopsis: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Episode {
    pub id: String,
    pub number: u32,
    pub title: Option<String>,
    pub thumbnail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamInfo {
    pub video_url: String,
    pub subtitles: Vec<Subtitle>,
    pub qualities: Vec<String>,
    pub headers: std::collections::HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Subtitle {
    pub language: String,
    pub url: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub enum Language {
    English,
    Vietnamese,
}

impl std::fmt::Display for Language {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Language::English => write!(f, "EN"),
            Language::Vietnamese => write!(f, "VN"),
        }
    }
}

impl Anime {
    pub fn new(
        provider: &str,
        language: Language,
        id: impl Into<String>,
        title: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            provider: provider.into(),
            title: title.into(),
            language,
            cover_url: String::new(),
            banner_url: None,
            total_episodes: None,
            synopsis: None,
            alt_title: None,
            anilist_id: None,
        }
    }
}

impl Episode {
    pub fn new(id: impl Into<String>, number: u32) -> Self {
        Self {
            id: id.into(),
            number,
            title: None,
            thumbnail: None,
        }
    }
}

#[async_trait]
pub trait AnimeProvider: Send + Sync {
    fn name(&self) -> &str;
    fn language(&self) -> Language;
    fn supported_languages(&self) -> Vec<String>;
    fn supports(&self, language: Language) -> bool {
        let code = match language {
            Language::English => "en",
            Language::Vietnamese => "vi",
        };
        language == self.language()
            || self
                .supported_languages()
                .iter()
                .any(|item| item.eq_ignore_ascii_case(code))
    }
    async fn timed_search(&self, query: &str) -> Result<Vec<Anime>> {
        tokio::time::timeout(std::time::Duration::from_secs(14), self.search(query))
            .await
            .map_err(|_| anyhow::anyhow!("Source search timed out"))?
    }
    async fn episodes_for(&self, id: &str) -> Result<Vec<Episode>> {
        tokio::time::timeout(std::time::Duration::from_secs(18), self.get_episodes(id))
            .await
            .map_err(|_| anyhow::anyhow!("Episode list timed out"))?
    }

    async fn resolve_stream(&self, episode_id: &str) -> Result<StreamInfo> {
        let stream = tokio::time::timeout(
            std::time::Duration::from_secs(30),
            self.get_stream_url(episode_id),
        )
        .await
        .map_err(|_| anyhow::anyhow!("Stream timed out"))??;
        let url = url::Url::parse(&stream.video_url)?;
        anyhow::ensure!(
            matches!(url.scheme(), "http" | "https") && url.has_host(),
            "Expected an HTTP video stream"
        );
        Ok(stream)
    }
    fn website_url(&self) -> Option<&'static str> {
        None
    }
    fn verification_url(&self) -> Option<&'static str> {
        None
    }
    async fn apply_verification_cookies(&self, _cookie_header: String) -> Result<()> {
        Ok(())
    }
    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities::default()
    }

    async fn health_check(&self) -> Result<()> {
        if self.search("One Piece").await?.is_empty() {
            anyhow::bail!("Provider returned no health-check results");
        }
        Ok(())
    }

    async fn search(&self, query: &str) -> Result<Vec<Anime>>;
    async fn get_anime_details(&self, _anime_id: &str) -> Result<Option<Anime>> {
        Ok(None)
    }
    async fn get_episodes(&self, anime_id: &str) -> Result<Vec<Episode>>;
    async fn get_stream_url(&self, episode_id: &str) -> Result<StreamInfo>;
}

pub struct ProviderRegistry {
    providers: Vec<Arc<dyn AnimeProvider>>,
}

impl ProviderRegistry {
    pub fn new(config: &Config) -> Self {
        let mut providers: Vec<Arc<dyn AnimeProvider>> = Vec::new();

        if config.sources.miruro {
            providers.push(Arc::new(miruro::Miruro::new()));
        }
        if config.sources.anizone {
            providers.push(Arc::new(anizone::AniZone::new()));
        }

        if config.sources.allanime {
            providers.push(Arc::new(allanime::AllAnimeProvider::new()));
        }

        if config.sources.animegg {
            providers.push(Arc::new(animegg::AnimeGgProvider::new()));
        }

        if config.sources.moviebox {
            providers.push(Arc::new(moviebox::MovieBoxProvider::new()));
        }

        // Older ani-tui configs can enable HiAnime. Its desktop stub has
        // no search or playback implementation, so do not list it as usable.

        if config.sources.animehay {
            providers.push(Arc::new(animehay::AnimeHay::new()));
        }
        if config.sources.vsmov {
            providers.push(Arc::new(vsmov::VsMov::new()));
        }

        if config.sources.kkphim {
            providers.push(Arc::new(kkphim::KkphimProvider::new()));
        }

        if config.sources.ophim {
            providers.push(Arc::new(ophim::OphimProvider::new()));
        }

        if config.sources.peertube {
            providers.push(Arc::new(peertube::PeerTube::community()));
        }
        if config.sources.blender {
            providers.push(Arc::new(peertube::PeerTube::blender()));
        }
        if config.sources.commons {
            providers.push(Arc::new(commons::Commons::default()));
        }
        if config.sources.archive {
            providers.push(Arc::new(archive::Archive::default()));
        }
        if config.sources.nasa {
            providers.push(Arc::new(nasa::Nasa::default()));
        }
        Self { providers }
    }

    pub async fn search_all(&self, query: &str) -> Result<Vec<Anime>> {
        self.search_filtered(query, &[Language::English, Language::Vietnamese])
            .await
    }
    pub async fn search_filtered(&self, query: &str, languages: &[Language]) -> Result<Vec<Anime>> {
        let mut tasks = tokio::task::JoinSet::new();
        for (idx, provider) in self.providers.iter().enumerate() {
            if !provider.capabilities().search
                || !languages.iter().any(|lang| provider.supports(*lang))
            {
                continue;
            }
            let provider = provider.clone();
            let q = query.to_owned();
            tasks.spawn(async move { (idx, provider.timed_search(&q).await.unwrap_or_default()) });
        }
        let mut batches = Vec::new();
        while let Some(result) = tasks.join_next().await {
            if let Ok(batch) = result {
                batches.push(batch);
            }
        }
        batches.sort_by_key(|(idx, _)| *idx);
        Ok(batches.into_iter().flat_map(|(_, shows)| shows).collect())
    }

    pub fn get_provider(&self, name: &str) -> Option<&Arc<dyn AnimeProvider>> {
        self.providers.iter().find(|p| p.name() == name)
    }

    pub fn list_providers(&self) -> &[Arc<dyn AnimeProvider>] {
        &self.providers
    }
}

/// The episode number in a label such as "Tập 07", "Episode 12" or "Full".
/// Half episodes ("12.5") are not numbered episodes and give 0.
pub fn episode_number(label: &str) -> u32 {
    let label = label.trim();
    if label.eq_ignore_ascii_case("full") {
        return 1;
    }
    let digits: String = label
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    if digits.contains('.') && !digits.ends_with('.') {
        return 0;
    }
    digits.trim_end_matches('.').parse().unwrap_or(0)
}

pub use episode_number as parse_episode_number;

#[cfg(test)]
mod tests {
    use super::{parse_episode_number, ProviderRegistry};
    use crate::config::Config;

    #[test]
    fn episode_parser_does_not_merge_decimal_specials() {
        assert_eq!(parse_episode_number("Tập 1004.5"), 0);
        assert_eq!(parse_episode_number("Episode 1167"), 1167);
        assert_eq!(parse_episode_number("Full"), 1);
    }

    #[test]
    fn registry_includes_certified_sources_and_omits_retired_duplicates() {
        let mut config = Config::default();
        config.sources.moviebox = true;
        config.sources.animevietsub = true;
        config.sources.animetvn = true;
        config.sources.niniyo = true;
        let registry = ProviderRegistry::new(&config);
        let names = registry
            .list_providers()
            .iter()
            .map(|provider| provider.name())
            .collect::<Vec<_>>();

        for name in ["Miruro", "AniZone", "AnimeHay", "VSMov", "MovieBox"] {
            assert!(names.contains(&name));
        }
        assert!(!names.contains(&"AnimeVietSub"));
        assert!(!names.contains(&"AnimeTVN"));
        assert!(!names.contains(&"Niniyo"));
    }
}
