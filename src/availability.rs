//! Catalog matching and source health shared by the desktop and hosted app.
use crate::providers::{Anime, AnimeProvider, Language, ProviderCapabilities, ProviderRegistry};
use serde::Serialize;
use std::time::Duration;
use tokio::time::timeout;
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceDto {
    pub name: String,
    language: String,
    language_group: String,
    language_groups: Vec<String>,
    status: String,
    failure_code: Option<String>,
    capabilities: ProviderCapabilities,
    website_url: Option<String>,
    verification_url: Option<String>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAvailabilityDto {
    provider: String,
    language: String,
    status: String,
    failure_code: Option<String>,
    anime: Option<AnimeDto>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimeDto {
    id: String,
    catalog_id: Option<i64>,
    provider: String,
    title: String,
    cover_url: String,
    banner_url: Option<String>,
    language: String,
    total_episodes: Option<u32>,
    synopsis: Option<String>,
    is_favorite: bool,
}
pub fn map_anime(anime: Anime, is_favorite: bool, catalog_id: Option<i64>) -> AnimeDto {
    AnimeDto {
        id: anime.id,
        catalog_id: catalog_id.or(anime.anilist_id),
        provider: anime.provider,
        title: anime.title,
        cover_url: anime.cover_url,
        banner_url: anime.banner_url,
        language: language_label(anime.language).to_string(),
        total_episodes: anime.total_episodes,
        synopsis: anime.synopsis,
        is_favorite,
    }
}

pub fn language_label(language: Language) -> &'static str {
    match language {
        Language::English => "English",
        Language::Vietnamese => "Vietnamese",
    }
}

pub fn language_group(language: Language) -> &'static str {
    match language {
        Language::English => "english",
        Language::Vietnamese => "vietnamese",
    }
}

pub fn normalize_title(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn push_title_variant(variants: &mut Vec<String>, value: &str) {
    let trimmed = value.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() {
        return;
    }
    if !variants
        .iter()
        .any(|existing| normalize_title(existing) == normalize_title(trimmed))
    {
        variants.push(trimmed.to_string());
    }
}

fn fixed_title_aliases(title: &str) -> Vec<&'static str> {
    match normalize_title(title).as_str() {
        "yourname" | "kiminonawa" => vec!["Your Name", "Kimi no Na wa"],
        "caseclosed" | "detectiveconan" | "meitanteiconan" => {
            vec!["Case Closed", "Detective Conan", "Meitantei Conan"]
        }
        "onepiece" | "daohaitac" | "đảohảitặc" => vec!["One Piece", "Đảo Hải Tặc"],
        _ => Vec::new(),
    }
}

pub fn source_dto(
    provider: &dyn AnimeProvider,
    status: &str,
    failure_code: Option<String>,
) -> SourceDto {
    SourceDto {
        name: provider.name().into(),
        language: language_label(provider.language()).into(),
        language_groups: language_groups(provider),
        language_group: language_group(provider.language()).into(),
        status: status.into(),
        failure_code,
        capabilities: provider.capabilities(),
        website_url: provider.website_url().map(str::to_string),
        verification_url: provider.verification_url().map(str::to_string),
    }
}

pub fn classify_provider_error(value: &str) -> &'static str {
    let lower = value.to_ascii_lowercase();
    if lower.contains("timeout") || lower.contains("timed out") {
        "NETWORK_TIMEOUT"
    } else if lower.contains("browser check")
        || lower.contains("captcha")
        || lower.contains("cloudflare")
    {
        "PROVIDER_CAPTCHA"
    } else if lower.contains("403") || lower.contains("forbidden") {
        "STREAM_FORBIDDEN"
    } else if lower.contains("429") {
        "PROVIDER_RATE_LIMITED"
    } else {
        "PROVIDER_UNAVAILABLE"
    }
}

pub fn language_groups(provider: &dyn AnimeProvider) -> Vec<String> {
    [Language::English, Language::Vietnamese]
        .into_iter()
        .filter(|lang| provider.supports(*lang))
        .map(|lang| language_group(lang).into())
        .collect()
}

#[derive(Debug, PartialEq, Eq)]
pub enum ProbeStatus {
    Healthy,
    TimedOut,
}

// A full search → episode → stream check can exceed the background budget
// even when individual searches work. Keep these providers selectable.
async fn probe_with_budget(
    budget: Duration,
    check: impl std::future::Future<Output = anyhow::Result<()>>,
) -> anyhow::Result<ProbeStatus> {
    match timeout(budget, check).await {
        Ok(result) => result.map(|()| ProbeStatus::Healthy),
        Err(_) => Ok(ProbeStatus::TimedOut),
    }
}

pub async fn check_health(provider: &dyn AnimeProvider) -> anyhow::Result<ProbeStatus> {
    probe_with_budget(Duration::from_secs(10), provider.health_check()).await
}

/// Automatic switching requires a reliable identity. A search hit for a
/// sequel, special, or movie must not silently replace a series episode.
fn score(anime: &Anime, id: i64, variants: &[String]) -> u8 {
    if let Some(actual) = anime.anilist_id.filter(|_| id > 0) {
        return if actual == id { 2 } else { 0 };
    }
    let exact = std::iter::once(anime.title.as_str())
        .chain(anime.alt_title.as_deref())
        .map(normalize_title)
        .any(|t| !t.is_empty() && variants.iter().any(|v| normalize_title(v) == t));
    u8::from(exact)
}

async fn find(
    provider: &dyn AnimeProvider,
    id: i64,
    variants: &[String],
) -> Result<Anime, &'static str> {
    let mut failure = "TITLE_NOT_AVAILABLE";
    for title in variants {
        match provider.search(title).await {
            Ok(items) => {
                if let Some(item) = items
                    .into_iter()
                    .filter_map(|a| {
                        let rank = score(&a, id, variants);
                        (rank > 0).then_some((rank, a))
                    })
                    .max_by_key(|(rank, a)| (*rank, a.total_episodes.unwrap_or(0)))
                {
                    return Ok(item.1);
                }
            }
            Err(error) => {
                failure = classify_provider_error(&error.to_string());
                break;
            }
        }
    }
    Err(failure)
}

pub async fn resolve(
    registry: &ProviderRegistry,
    id: i64,
    title: &str,
    aliases: &[String],
    group: Option<&str>,
) -> Vec<ProviderAvailabilityDto> {
    let mut variants = Vec::new();
    push_title_variant(&mut variants, title);
    for alias in fixed_title_aliases(title)
        .into_iter()
        .chain(aliases.iter().take(2).map(String::as_str))
    {
        push_title_variant(&mut variants, alias);
    }
    let mut tasks = tokio::task::JoinSet::new();
    for (index, p) in registry.list_providers().iter().enumerate() {
        if !p.capabilities().playback
            || group.is_some_and(|g| {
                !language_groups(p.as_ref())
                    .iter()
                    .any(|v| v.eq_ignore_ascii_case(g))
            })
        {
            continue;
        }
        let provider = p.clone();
        let variants = variants.clone();
        tasks.spawn(async move {
            let result = timeout(
                Duration::from_secs(14),
                find(provider.as_ref(), id, &variants),
            )
            .await
            .unwrap_or(Err("NETWORK_TIMEOUT"));
            let status = if result.is_ok() {
                "available"
            } else {
                "unavailable"
            };
            (
                index,
                ProviderAvailabilityDto {
                    provider: provider.name().into(),
                    language: language_label(provider.language()).into(),
                    status: status.into(),
                    failure_code: result.as_ref().err().map(|code| code.to_string()),
                    anime: result
                        .ok()
                        .map(|anime| map_anime(anime, false, (id > 0).then_some(id))),
                },
            )
        });
    }
    let mut items = Vec::new();
    while let Some(result) = tasks.join_next().await {
        if let Ok(entry) = result {
            items.push(entry)
        }
    }
    items.sort_by_key(|(index, item)| {
        (
            group.is_some_and(|g| !g.eq_ignore_ascii_case(&item.language)),
            *index,
        )
    });
    items.into_iter().map(|(_, item)| item).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn slow_probes_do_not_disable_search() {
        let budget = Duration::from_millis(1);
        assert_eq!(
            probe_with_budget(budget, std::future::pending())
                .await
                .unwrap(),
            ProbeStatus::TimedOut
        );
        assert_eq!(
            probe_with_budget(budget, async { Ok(()) }).await.unwrap(),
            ProbeStatus::Healthy
        );
        assert!(
            probe_with_budget(budget, async { anyhow::bail!("unavailable") })
                .await
                .is_err()
        );
    }

    #[test]
    fn rejects_sequels_and_mismatched_ids() {
        let mut anime = Anime::new("test", Language::English, "abc", "One Piece Film Red");
        let variants = vec!["One Piece".into()];
        assert_eq!(score(&anime, 21, &variants), 0);
        anime.alt_title = Some("ONE PIECE".into());
        assert_eq!(score(&anime, 21, &variants), 1);
        anime.anilist_id = Some(42);
        assert_eq!(score(&anime, 21, &variants), 0);
        assert_eq!(score(&anime, 42, &variants), 2);
    }
}
