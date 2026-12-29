#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod captions;
mod download;
mod library;
mod proxy;
mod system_icons;
use ani_desk_core::availability::{
    self, language_group, language_label, normalize_title, AnimeDto, ProviderAvailabilityDto,
    SourceDto,
};

use ani_desk_core::catalog::{
    apply_personal_matches, CatalogAnime, CatalogClient, CatalogFilters, CatalogPage,
    DiscoveryCatalog, TastePreference,
};
use ani_desk_core::config::Config;
use ani_desk_core::db::{Database, DownloadRecord, WatchHistory};
use ani_desk_core::metadata::MetadataCache;
use ani_desk_core::player::Player;
use ani_desk_core::providers::{
    Episode, ProviderCapabilities, ProviderRegistry, StreamInfo, Subtitle,
};
use anyhow::Context;
use chrono::Utc;
use download::{DownloadEvent, DownloadRequest, DownloadResult};
use proxy::ProxyState;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::sync::RwLock;
use uuid::Uuid;

struct AppState {
    db: Arc<Database>,
    providers: ProviderRegistry,
    proxy: ProxyState,
    metadata: MetadataCache,
    catalog: CatalogClient,
    provider_health: RwLock<HashMap<String, ProviderHealthDto>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderHealthDto {
    name: String,
    language: String,
    language_group: String,
    language_groups: Vec<String>,
    status: String,
    failure_code: Option<String>,
    checked_at: Option<String>,
    capabilities: ProviderCapabilities,
    website_url: Option<String>,
    verification_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppErrorDto {
    code: String,
    message: String,
    provider: Option<String>,
    operation: String,
    retryable: bool,
    correlation_id: String,
    technical: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct AnimeDetailsDto {
    cover_url: Option<String>,
    banner_url: Option<String>,
    total_episodes: Option<u32>,
    synopsis: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EpisodeDto {
    id: String,
    number: u32,
    title: Option<String>,
    thumbnail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchHistoryDto {
    anime_id: String,
    catalog_id: Option<i64>,
    provider: String,
    title: String,
    cover_url: String,
    episode_number: u32,
    episode_title: Option<String>,
    position_seconds: u64,
    total_seconds: u64,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FavoriteDto {
    anime_id: String,
    catalog_id: Option<i64>,
    provider: String,
    title: String,
    cover_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadRecordDto {
    id: String,
    provider: String,
    anime_id: String,
    anime_title: String,
    cover_url: String,
    episode_id: String,
    episode_number: u32,
    episode_title: Option<String>,
    file_path: String,
    file_name: String,
    bytes_downloaded: u64,
    media_kind: String,
    completed_at: String,
    file_exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlaybackDto {
    session_id: String,
    playback_url: String,
    original_url: String,
    stream_kind: String,
    subtitles: Vec<SubtitleDto>,
    qualities: Vec<String>,
    can_fallback_to_mpv: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SubtitleDto {
    language: String,
    url: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnimeInput {
    id: String,
    catalog_id: Option<i64>,
    provider: String,
    title: String,
    cover_url: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProgressInput {
    anime_id: String,
    catalog_id: Option<i64>,
    provider: String,
    title: String,
    cover_url: String,
    episode_number: u32,
    episode_title: Option<String>,
    position_seconds: u64,
    total_seconds: u64,
}

#[tauri::command]
async fn list_sources(state: State<'_, AppState>) -> Result<Vec<SourceDto>, Box<AppErrorDto>> {
    let health = state.provider_health.read().await.clone();
    Ok(state
        .providers
        .list_providers()
        .iter()
        .map(|provider| {
            let current = health.get(provider.name());
            availability::source_dto(
                provider.as_ref(),
                current.map_or("unknown", |h| h.status.as_str()),
                current.and_then(|h| h.failure_code.clone()),
            )
        })
        .collect())
}

#[tauri::command]
async fn list_provider_health(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderHealthDto>, Box<AppErrorDto>> {
    let health = ensure_provider_health(&state, None).await;
    Ok(provider_health_in_registry_order(&state, &health))
}

#[tauri::command]
async fn retry_provider_health(
    state: State<'_, AppState>,
    provider: Option<String>,
) -> Result<Vec<ProviderHealthDto>, Box<AppErrorDto>> {
    let health = refresh_provider_health(&state, provider.as_deref()).await;
    Ok(provider_health_in_registry_order(&state, &health))
}

fn provider_health_in_registry_order(
    state: &AppState,
    health: &HashMap<String, ProviderHealthDto>,
) -> Vec<ProviderHealthDto> {
    state
        .providers
        .list_providers()
        .iter()
        .filter_map(|provider| health.get(provider.name()).cloned())
        .collect()
}

const PROVIDER_ACCESS_WINDOW: &str = "provider-access";
const PROVIDER_BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

#[tauri::command]
async fn open_provider_access(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    provider: String,
) -> Result<(), Box<AppErrorDto>> {
    let provider_ref = state.providers.get_provider(&provider).ok_or_else(|| {
        app_error_message(
            "PROVIDER_UNAVAILABLE",
            "provider-access",
            Some(&provider),
            "This provider is no longer available in ani-desk.",
            false,
        )
    })?;
    let access_url = provider_ref
        .verification_url()
        .or_else(|| provider_ref.website_url())
        .ok_or_else(|| {
            app_error_message(
                "PROVIDER_UNAVAILABLE",
                "provider-access",
                Some(&provider),
                "This provider does not offer a browser recovery page.",
                false,
            )
        })?;
    let url = url::Url::parse(access_url).map_err(|error| {
        app_error(
            "PROVIDER_UNAVAILABLE",
            "provider-access",
            Some(&provider),
            error,
            false,
        )
    })?;

    if let Some(existing) = app.get_webview_window(PROVIDER_ACCESS_WINDOW) {
        let _ = existing.close();
    }

    let allowed_host = url.host_str().map(str::to_string);
    tauri::WebviewWindowBuilder::new(
        &app,
        PROVIDER_ACCESS_WINDOW,
        tauri::WebviewUrl::External(url),
    )
    .title(format!("Verify {provider} - ani-desk"))
    .inner_size(1040.0, 760.0)
    .min_inner_size(720.0, 560.0)
    .center()
    .user_agent(PROVIDER_BROWSER_USER_AGENT)
    .on_navigation(move |candidate| {
        candidate.scheme() == "https"
            && candidate.host_str().is_some_and(|host| {
                Some(host) == allowed_host.as_deref()
                    || host == "cloudflare.com"
                    || host.ends_with(".cloudflare.com")
            })
    })
    .build()
    .map_err(|error| {
        app_error(
            "PROVIDER_UNAVAILABLE",
            "provider-access",
            Some(&provider),
            error,
            true,
        )
    })?;
    Ok(())
}

#[tauri::command]
async fn complete_provider_verification(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    provider: String,
) -> Result<Vec<ProviderHealthDto>, Box<AppErrorDto>> {
    let provider_ref = state
        .providers
        .get_provider(&provider)
        .cloned()
        .ok_or_else(|| {
            app_error_message(
                "PROVIDER_UNAVAILABLE",
                "provider-verification",
                Some(&provider),
                "This provider is no longer available in ani-desk.",
                false,
            )
        })?;
    let verification_url = provider_ref.verification_url().ok_or_else(|| {
        app_error_message(
            "PROVIDER_UNAVAILABLE",
            "provider-verification",
            Some(&provider),
            "This provider does not require browser verification.",
            false,
        )
    })?;
    let window = app
        .get_webview_window(PROVIDER_ACCESS_WINDOW)
        .ok_or_else(|| {
            app_error_message(
                "PROVIDER_CAPTCHA",
                "provider-verification",
                Some(&provider),
                "Open the verification window first, complete the provider check, then retry.",
                true,
            )
        })?;
    let url = url::Url::parse(verification_url).map_err(|error| {
        app_error(
            "PROVIDER_CAPTCHA",
            "provider-verification",
            Some(&provider),
            error,
            true,
        )
    })?;
    let cookie_header = window
        .cookies_for_url(url)
        .map_err(|error| {
            app_error(
                "PROVIDER_CAPTCHA",
                "provider-verification",
                Some(&provider),
                error,
                true,
            )
        })?
        .into_iter()
        .map(|cookie| format!("{}={}", cookie.name(), cookie.value()))
        .collect::<Vec<_>>()
        .join("; ");
    provider_ref
        .apply_verification_cookies(cookie_header)
        .await
        .map_err(|error| {
            app_error(
                "PROVIDER_CAPTCHA",
                "provider-verification",
                Some(&provider),
                error,
                true,
            )
        })?;

    let health = refresh_provider_health(&state, Some(&provider)).await;
    if health
        .get(&provider)
        .is_some_and(|item| item.status == "healthy")
    {
        let _ = window.close();
    }
    Ok(provider_health_in_registry_order(&state, &health))
}

#[tauri::command]
async fn get_discovery(state: State<'_, AppState>) -> Result<DiscoveryCatalog, Box<AppErrorDto>> {
    let mut discovery = state
        .catalog
        .discovery()
        .await
        .map_err(|error| app_error("CATALOG_UNAVAILABLE", "discovery", None, error, true))?;
    personalize_items(&state, &mut discovery.trending).await;
    personalize_items(&state, &mut discovery.popular_this_season).await;
    Ok(discovery)
}

#[tauri::command]
async fn get_genre_catalog(
    state: State<'_, AppState>,
    genre: String,
) -> Result<Vec<CatalogAnime>, Box<AppErrorDto>> {
    let mut items = state
        .catalog
        .by_genre(genre.trim(), 18)
        .await
        .map_err(|error| app_error("CATALOG_UNAVAILABLE", "genre", None, error, true))?;
    personalize_items(&state, &mut items).await;
    Ok(items)
}

#[tauri::command]
async fn search_catalog(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<CatalogAnime>, Box<AppErrorDto>> {
    let query = query.trim();
    if query.len() < 2 {
        return Ok(Vec::new());
    }
    let mut items = state
        .catalog
        .search(query, 24)
        .await
        .map_err(|error| app_error("CATALOG_UNAVAILABLE", "search", None, error, true))?;
    personalize_items(&state, &mut items).await;
    Ok(items)
}

#[tauri::command]
async fn get_catalog(
    state: State<'_, AppState>,
    filters: CatalogFilters,
    sort: String,
    page: u32,
) -> Result<CatalogPage, Box<AppErrorDto>> {
    let mut result = state
        .catalog
        .catalog(&filters, &sort, page, 24)
        .await
        .map_err(|error| app_error("CATALOG_UNAVAILABLE", "catalog", None, error, true))?;
    personalize_items(&state, &mut result.items).await;
    if sort == "personalMatch" {
        result
            .items
            .sort_by_key(|item| std::cmp::Reverse(item.personal_match.unwrap_or(0)));
    }
    Ok(result)
}

#[tauri::command]
async fn resolve_availability(
    state: State<'_, AppState>,
    catalog_id: i64,
    title: String,
    language_group_filter: Option<String>,
    aliases: Option<Vec<String>>,
) -> Result<Vec<ProviderAvailabilityDto>, Box<AppErrorDto>> {
    Ok(availability::resolve(
        &state.providers,
        catalog_id,
        &title,
        aliases.as_deref().unwrap_or_default(),
        language_group_filter.as_deref(),
    )
    .await)
}

#[tauri::command]
async fn get_continue_watching(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<WatchHistoryDto>, Box<AppErrorDto>> {
    state
        .db
        .get_continue_watching(limit.unwrap_or(20))
        .await
        .map(|items| items.into_iter().map(map_history).collect())
        .map_err(|error| app_error("DATABASE_ERROR", "history", None, error, true))
}

#[tauri::command]
async fn get_my_list(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<FavoriteDto>, Box<AppErrorDto>> {
    state
        .db
        .get_favorites(limit.unwrap_or(100))
        .await
        .map(|items| {
            items
                .into_iter()
                .map(
                    |(anime_id, catalog_id, provider, title, cover_url)| FavoriteDto {
                        anime_id,
                        catalog_id,
                        provider,
                        title,
                        cover_url,
                    },
                )
                .collect()
        })
        .map_err(|error| app_error("DATABASE_ERROR", "favorites", None, error, true))
}

#[tauri::command]
async fn search_source(
    state: State<'_, AppState>,
    source: String,
    query: String,
) -> Result<Vec<AnimeDto>, Box<AppErrorDto>> {
    let query = query.trim().to_string();
    if query.len() < 2 {
        return Ok(Vec::new());
    }

    let provider = state
        .providers
        .get_provider(&source)
        .cloned()
        .ok_or_else(|| {
            app_error_message(
                "PROVIDER_UNAVAILABLE",
                "search",
                Some(&source),
                "Source is not available",
                false,
            )
        })?;

    let results = provider
        .timed_search(&query)
        .await
        .map_err(|error| provider_error("search", &source, error))?;
    let mut mapped = Vec::with_capacity(results.len());
    for anime in results {
        let key = anime_key(&anime.provider, &anime.id);
        let is_favorite = state.db.is_favorite(&key).await.unwrap_or(false);
        mapped.push(availability::map_anime(anime, is_favorite, None));
    }

    Ok(mapped)
}

#[tauri::command]
async fn get_anime_details(
    state: State<'_, AppState>,
    provider: String,
    anime_id: String,
    title: String,
) -> Result<AnimeDetailsDto, Box<AppErrorDto>> {
    let mut details = AnimeDetailsDto::default();

    if let Some(provider_ref) = state.providers.get_provider(&provider).cloned() {
        match provider_ref.get_anime_details(&anime_id).await {
            Ok(Some(anime)) => {
                details.cover_url = non_empty(anime.cover_url);
                details.banner_url = anime.banner_url.and_then(non_empty);
                details.total_episodes = anime.total_episodes;
                details.synopsis = anime.synopsis.and_then(non_empty);
            }
            Ok(None) => {}
            Err(error) => {
                tracing::warn!(
                    "Provider detail lookup failed for {}:{}: {}",
                    provider,
                    anime_id,
                    error
                );
            }
        }
    }

    if details.synopsis.is_none() || details.banner_url.is_none() || details.cover_url.is_none() {
        match state.metadata.search_and_cache(title.trim()).await {
            Ok(metadata) => {
                if let Some(metadata) = metadata.into_iter().next() {
                    if details.synopsis.is_none() {
                        details.synopsis = metadata.description.and_then(non_empty);
                    }
                    if details.banner_url.is_none() {
                        details.banner_url = metadata.banner_url.and_then(non_empty);
                    }
                    if details.cover_url.is_none() {
                        details.cover_url = metadata.cover_url.and_then(non_empty);
                    }
                    if details.total_episodes.is_none() {
                        details.total_episodes = metadata
                            .episode_count
                            .and_then(|count| u32::try_from(count).ok());
                    }
                }
            }
            Err(error) => {
                tracing::warn!("AniList detail fallback failed for '{}': {}", title, error);
            }
        }
    }

    Ok(details)
}

#[tauri::command]
async fn get_episodes(
    state: State<'_, AppState>,
    provider: String,
    anime_id: String,
) -> Result<Vec<EpisodeDto>, Box<AppErrorDto>> {
    let provider_ref = state
        .providers
        .get_provider(&provider)
        .cloned()
        .ok_or_else(|| {
            app_error_message(
                "PROVIDER_UNAVAILABLE",
                "episodes",
                Some(&provider),
                "Provider is not available",
                false,
            )
        })?;

    provider_ref
        .episodes_for(&anime_id)
        .await
        .map(|episodes| episodes.into_iter().map(map_episode).collect())
        .map_err(|error| provider_error("episodes", &provider, error))
}

#[tauri::command]
async fn prepare_playback(
    state: State<'_, AppState>,
    provider: String,
    episode_id: String,
) -> Result<PlaybackDto, Box<AppErrorDto>> {
    let stream = resolve_stream(&state, &provider, &episode_id).await?;
    let stream_kind = ani_desk_core::media::stream_kind(&stream.video_url, "").to_string();
    let session = state
        .proxy
        .create_session(&stream)
        .await
        .map_err(|error| app_error("PROXY_FAILED", "proxy", Some(&provider), error, true))?;

    Ok(PlaybackDto {
        session_id: session.session_id,
        playback_url: session.playback_url.clone(),
        original_url: session.playback_url.clone(),
        stream_kind,
        subtitles: session.subtitles.into_iter().map(map_subtitle).collect(),
        qualities: stream.qualities,
        can_fallback_to_mpv: true,
    })
}

#[tauri::command]
async fn download_episode(
    app: AppHandle,
    state: State<'_, AppState>,
    request: DownloadRequest,
    on_event: Channel<DownloadEvent>,
) -> Result<DownloadResult, Box<AppErrorDto>> {
    let provider = request.provider.clone();
    let stream = resolve_stream(&state, &provider, &request.episode_id).await?;
    let result = download::download_episode(&app, &state.proxy, &stream, &request, &on_event)
        .await
        .map_err(|error| app_error("DOWNLOAD_FAILED", "download", Some(&provider), error, true))?;
    let record = DownloadRecord {
        id: result.id.clone(),
        provider: request.provider,
        anime_id: request.anime_id,
        anime_title: request.anime_title,
        cover_url: request.cover_url,
        episode_id: if provider == "Direct" {
            result.id.clone()
        } else {
            request.episode_id
        },
        episode_number: request.episode_number,
        episode_title: request.episode_title,
        file_path: result.file_path.clone(),
        file_name: result.file_name.clone(),
        bytes_downloaded: result.bytes_downloaded,
        media_kind: result.media_kind.clone(),
        completed_at: Utc::now(),
    };
    for attempt in 1..=3 {
        match state.db.save_download(&record).await {
            Ok(()) => break,
            Err(error) if attempt < 3 => {
                tracing::warn!(
                    attempt,
                    path = %record.file_path,
                    %error,
                    "download finished but library persistence failed; retrying"
                );
                tokio::time::sleep(std::time::Duration::from_millis(150 * attempt)).await;
            }
            Err(error) => {
                tracing::error!(
                    path = %record.file_path,
                    %error,
                    "downloaded media could not be recorded in the library"
                );
                return Err(app_error("DATABASE_ERROR", "downloads", None, error, true));
            }
        }
    }
    Ok(result)
}

#[tauri::command]
async fn list_downloads(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<DownloadRecordDto>, Box<AppErrorDto>> {
    let records = state
        .db
        .get_downloads(limit.unwrap_or(500).min(2_000))
        .await
        .map_err(|error| app_error("DATABASE_ERROR", "downloads", None, error, true))?;
    let mut downloads = Vec::with_capacity(records.len());
    for record in records {
        let file_exists = tokio::fs::try_exists(&record.file_path)
            .await
            .unwrap_or(false);
        downloads.push(map_download_record(record, file_exists));
    }
    Ok(downloads)
}

#[tauri::command]
async fn prepare_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<PlaybackDto, Box<AppErrorDto>> {
    let record = get_download_record(&state, &id).await?;
    let path = download::validated_registered_path(&app, &record.file_path)
        .await
        .map_err(|e| app_error("DOWNLOAD_FILE_UNAVAILABLE", "downloads", None, e, false))?;
    if !path.is_file() {
        return Err(app_error_message(
            "DOWNLOAD_FILE_UNAVAILABLE",
            "downloads",
            None,
            "File missing",
            false,
        ));
    }
    let captions = download::saved_captions(&path).await;
    let session = state
        .proxy
        .local(path, captions)
        .await
        .map_err(|e| app_error("PROXY_FAILED", "downloads", None, e, true))?;
    Ok(PlaybackDto {
        session_id: session.session_id,
        playback_url: session.playback_url.clone(),
        original_url: session.playback_url,
        stream_kind: "native".into(),
        subtitles: session.subtitles.into_iter().map(map_subtitle).collect(),
        qualities: vec![],
        can_fallback_to_mpv: true,
    })
}

#[tauri::command]
async fn open_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), Box<AppErrorDto>> {
    let record = get_download_record(&state, &id).await?;
    let path = download::validated_registered_path(&app, &record.file_path)
        .await
        .map_err(|error| app_error("DOWNLOAD_FILE_UNAVAILABLE", "downloads", None, error, false))?;
    if !tokio::fs::try_exists(&path).await.unwrap_or(false) {
        return Err(app_error_message(
            "DOWNLOAD_FILE_UNAVAILABLE",
            "downloads",
            None,
            "This downloaded file is no longer on this Mac or PC.",
            false,
        ));
    }
    open_path(&path, false)
        .map_err(|error| app_error("DOWNLOAD_OPEN_FAILED", "downloads", None, error, true))
}

#[tauri::command]
async fn reveal_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), Box<AppErrorDto>> {
    let record = get_download_record(&state, &id).await?;
    let path = download::validated_registered_path(&app, &record.file_path)
        .await
        .map_err(|error| app_error("DOWNLOAD_FILE_UNAVAILABLE", "downloads", None, error, false))?;
    if !tokio::fs::try_exists(&path).await.unwrap_or(false) {
        return Err(app_error_message(
            "DOWNLOAD_FILE_UNAVAILABLE",
            "downloads",
            None,
            "This downloaded file is no longer on this Mac or PC.",
            false,
        ));
    }
    open_path(&path, true)
        .map_err(|error| app_error("DOWNLOAD_OPEN_FAILED", "downloads", None, error, true))
}

#[tauri::command]
async fn delete_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), Box<AppErrorDto>> {
    let record = get_download_record(&state, &id).await?;
    let path = download::validated_registered_path(&app, &record.file_path)
        .await
        .map_err(|error| app_error("DOWNLOAD_FILE_UNAVAILABLE", "downloads", None, error, false))?;
    if tokio::fs::try_exists(&path).await.unwrap_or(false) {
        tokio::fs::remove_file(&path)
            .await
            .map_err(|error| app_error("DOWNLOAD_DELETE_FAILED", "downloads", None, error, true))?;
    }
    for (_, sub) in download::saved_captions(&path).await {
        let _ = tokio::fs::remove_file(sub).await;
    }
    state
        .db
        .remove_download(&id)
        .await
        .map_err(|error| app_error("DATABASE_ERROR", "downloads", None, error, true))
}

async fn get_download_record(
    state: &AppState,
    id: &str,
) -> Result<DownloadRecord, Box<AppErrorDto>> {
    state
        .db
        .get_download(id)
        .await
        .map_err(|error| app_error("DATABASE_ERROR", "downloads", None, error, true))?
        .ok_or_else(|| {
            app_error_message(
                "DOWNLOAD_NOT_FOUND",
                "downloads",
                None,
                "This download is no longer in your library.",
                false,
            )
        })
}

fn map_download_record(record: DownloadRecord, file_exists: bool) -> DownloadRecordDto {
    DownloadRecordDto {
        id: record.id,
        provider: record.provider,
        anime_id: record.anime_id,
        anime_title: record.anime_title,
        cover_url: record.cover_url,
        episode_id: record.episode_id,
        episode_number: record.episode_number,
        episode_title: record.episode_title,
        file_path: record.file_path,
        file_name: record.file_name,
        bytes_downloaded: record.bytes_downloaded,
        media_kind: record.media_kind,
        completed_at: record.completed_at.to_rfc3339(),
        file_exists,
    }
}

fn open_path(path: &Path, reveal: bool) -> anyhow::Result<()> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        if reveal {
            command.arg("-R");
        }
        command.arg(path);
        command
    };

    #[cfg(windows)]
    let mut command = {
        let mut command = Command::new("explorer.exe");
        if reveal {
            command.arg(format!("/select,{}", path.display()));
        } else {
            command.arg(path);
        }
        command
    };

    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(if reveal {
            path.parent().unwrap_or(path)
        } else {
            path
        });
        command
    };

    command
        .spawn()
        .context("Could not open the downloaded file")?;
    Ok(())
}

#[tauri::command]
async fn open_in_mpv(
    state: State<'_, AppState>,
    provider: String,
    session_id: String,
    start_time: Option<u64>,
) -> Result<(), Box<AppErrorDto>> {
    let playback = state.proxy.playback(&session_id).await.ok_or_else(|| {
        app_error_message(
            "PLAYER_LAUNCH_FAILED",
            "player",
            Some(&provider),
            "Playback session expired",
            true,
        )
    })?;
    tokio::task::spawn_blocking(move || {
        Player::new().start_detached(
            &playback.playback_url,
            &playback.subtitles,
            &HashMap::new(),
            start_time,
        )
    })
    .await
    .map_err(|error| {
        app_error(
            "PLAYER_LAUNCH_FAILED",
            "player",
            Some(&provider),
            error,
            true,
        )
    })?
    .map_err(|error| {
        app_error(
            "PLAYER_LAUNCH_FAILED",
            "player",
            Some(&provider),
            error,
            true,
        )
    })
}

#[tauri::command]
async fn save_progress(
    state: State<'_, AppState>,
    progress: ProgressInput,
) -> Result<(), Box<AppErrorDto>> {
    let history = WatchHistory {
        anime_id: progress.anime_id,
        catalog_id: progress.catalog_id,
        provider: progress.provider,
        title: progress.title,
        cover_url: progress.cover_url,
        episode_number: progress.episode_number,
        episode_title: progress.episode_title,
        position_seconds: progress.position_seconds,
        total_seconds: progress.total_seconds,
        updated_at: Utc::now(),
    };

    state
        .db
        .save_watch_history(&history)
        .await
        .map_err(|error| app_error("DATABASE_ERROR", "progress", None, error, true))
}

#[tauri::command]
async fn add_to_my_list(
    state: State<'_, AppState>,
    anime: AnimeInput,
) -> Result<(), Box<AppErrorDto>> {
    let key = anime_key(&anime.provider, &anime.id);
    state
        .db
        .save_favorite(
            &key,
            anime.catalog_id,
            &anime.provider,
            &anime.title,
            &anime.cover_url,
        )
        .await
        .map_err(|error| app_error("DATABASE_ERROR", "favorites", None, error, true))
}

#[tauri::command]
async fn remove_from_my_list(
    state: State<'_, AppState>,
    anime_id: String,
) -> Result<(), Box<AppErrorDto>> {
    state
        .db
        .remove_favorite(&anime_id)
        .await
        .map_err(|error| app_error("DATABASE_ERROR", "favorites", None, error, true))
}

#[tauri::command]
async fn remove_continue_watching(
    state: State<'_, AppState>,
    anime_id: String,
) -> Result<(), Box<AppErrorDto>> {
    state
        .db
        .remove_from_continue_watching(&anime_id)
        .await
        .map_err(|error| app_error("DATABASE_ERROR", "history", None, error, true))
}

async fn resolve_stream(
    state: &AppState,
    provider: &str,
    episode_id: &str,
) -> Result<StreamInfo, Box<AppErrorDto>> {
    if provider == "Direct" {
        return library::direct(episode_id).await.map_err(|_| {
            app_error_message(
                "INVALID_STREAM",
                "stream",
                None,
                "Use a public HTTPS video URL",
                false,
            )
        });
    }
    let provider_ref = state
        .providers
        .get_provider(provider)
        .cloned()
        .ok_or_else(|| {
            app_error_message(
                "PROVIDER_UNAVAILABLE",
                "stream",
                Some(provider),
                "Provider is not available",
                false,
            )
        })?;

    provider_ref
        .resolve_stream(episode_id)
        .await
        .map_err(|error| provider_error("stream", provider, error))
}

fn map_episode(episode: Episode) -> EpisodeDto {
    EpisodeDto {
        id: episode.id,
        number: episode.number,
        title: episode.title,
        thumbnail: episode.thumbnail,
    }
}

fn map_history(history: WatchHistory) -> WatchHistoryDto {
    WatchHistoryDto {
        anime_id: history.anime_id,
        catalog_id: history.catalog_id,
        provider: history.provider,
        title: history.title,
        cover_url: history.cover_url,
        episode_number: history.episode_number,
        episode_title: history.episode_title,
        position_seconds: history.position_seconds,
        total_seconds: history.total_seconds,
        updated_at: history.updated_at.to_rfc3339(),
    }
}

fn map_subtitle(subtitle: Subtitle) -> SubtitleDto {
    SubtitleDto {
        language: subtitle.language,
        url: subtitle.url,
    }
}

fn anime_key(provider: &str, anime_id: &str) -> String {
    format!("{}:{}", provider, anime_id)
}

fn non_empty(value: String) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn provider_error(
    operation: &str,
    provider: &str,
    error: impl std::fmt::Display,
) -> Box<AppErrorDto> {
    let technical = error.to_string();
    let lower = technical.to_ascii_lowercase();
    let code = if lower.contains("need_captcha") || lower.contains("captcha") {
        "PROVIDER_CAPTCHA"
    } else if lower.contains("403") || lower.contains("forbidden") {
        "STREAM_FORBIDDEN"
    } else if lower.contains("timeout") || lower.contains("timed out") {
        "NETWORK_TIMEOUT"
    } else if lower.contains("mapping_not_found") || lower.contains("title_not_available") {
        "TITLE_NOT_AVAILABLE"
    } else if lower.contains("not certified") {
        "PROVIDER_NOT_CERTIFIED"
    } else if operation == "stream" {
        "STREAM_NOT_FOUND"
    } else {
        "PROVIDER_UNAVAILABLE"
    };
    app_error(code, operation, Some(provider), technical, true)
}

fn app_error(
    code: &str,
    operation: &str,
    provider: Option<&str>,
    error: impl std::fmt::Display,
    retryable: bool,
) -> Box<AppErrorDto> {
    let technical = sanitize_technical(&error.to_string());
    Box::new(AppErrorDto {
        code: code.into(),
        message: user_error_message(code).into(),
        provider: provider.map(str::to_string),
        operation: operation.into(),
        retryable,
        correlation_id: Uuid::new_v4().to_string(),
        technical: (!technical.is_empty()).then_some(technical),
    })
}

fn app_error_message(
    code: &str,
    operation: &str,
    provider: Option<&str>,
    message: &str,
    retryable: bool,
) -> Box<AppErrorDto> {
    let mut error = app_error(code, operation, provider, message, retryable);
    error.message = message.into();
    error
}

fn user_error_message(code: &str) -> &'static str {
    match code {
        "PROVIDER_CAPTCHA" => "This provider requires verification and is temporarily unavailable.",
        "PROVIDER_NOT_CERTIFIED" => "This provider has not passed playback certification.",
        "PROVIDER_UNAVAILABLE" => "The selected provider is currently unavailable.",
        "TITLE_NOT_AVAILABLE" => "This title is not available from the selected provider.",
        "STREAM_FORBIDDEN" => "The stream host rejected the playback request.",
        "STREAM_NOT_FOUND" => "No working stream was found for this episode.",
        "NETWORK_TIMEOUT" => "The provider did not respond in time.",
        "CATALOG_UNAVAILABLE" => "Anime discovery is temporarily unavailable.",
        "PROXY_FAILED" => "The local playback proxy could not start this stream.",
        "PLAYER_LAUNCH_FAILED" => "The external player could not be opened.",
        "DATABASE_ERROR" => "The local library could not be updated.",
        "DOWNLOAD_FAILED" => {
            "This episode could not be downloaded. Check the source and try again."
        }
        _ => "ani-desk could not complete this request.",
    }
}

fn sanitize_technical(value: &str) -> String {
    let sanitized = value
        .split_whitespace()
        .map(|part| {
            if part.starts_with("http://") || part.starts_with("https://") {
                "[redacted-url]"
            } else {
                part
            }
        })
        .collect::<Vec<_>>()
        .join(" ");
    sanitized.chars().take(600).collect()
}

async fn personalize_items(state: &AppState, items: &mut [CatalogAnime]) {
    let histories = state
        .db
        .get_continue_watching(100)
        .await
        .unwrap_or_default();
    let favorites = state.db.get_favorites(100).await.unwrap_or_default();
    let mut weighted_ids = Vec::new();

    for history in &histories {
        if let Some(catalog_id) = history.catalog_id {
            let progress = if history.total_seconds > 0 {
                history.position_seconds as f64 / history.total_seconds as f64
            } else {
                0.0
            };
            weighted_ids.push((catalog_id, 1.0 + 2.0 * progress.clamp(0.0, 1.0)));
        }
    }
    for (_, catalog_id, _, _, _) in &favorites {
        if let Some(catalog_id) = catalog_id {
            weighted_ids.push((*catalog_id, 3.0));
        }
    }

    // Resolve a bounded number of legacy rows per request so migration remains lazy.
    for history in histories
        .iter()
        .filter(|item| item.catalog_id.is_none())
        .take(2)
    {
        if let Ok(matches) = state.catalog.search(&history.title, 3).await {
            if let Some(item) = matches
                .into_iter()
                .find(|item| normalize_title(&item.title) == normalize_title(&history.title))
            {
                let _ = state
                    .db
                    .update_history_catalog_id(&history.anime_id, item.catalog_id)
                    .await;
                weighted_ids.push((item.catalog_id, 1.0));
            }
        }
    }
    for (anime_id, _catalog_id, _, title, _) in favorites
        .iter()
        .filter(|(_, catalog_id, _, _, _)| catalog_id.is_none())
        .take(2)
    {
        if let Ok(matches) = state.catalog.search(title, 3).await {
            if let Some(item) = matches
                .into_iter()
                .find(|item| normalize_title(&item.title) == normalize_title(title))
            {
                let _ = state
                    .db
                    .update_favorite_catalog_id(anime_id, item.catalog_id)
                    .await;
                weighted_ids.push((item.catalog_id, 3.0));
            }
        }
    }

    let ids = weighted_ids.iter().map(|(id, _)| *id).collect::<Vec<_>>();
    let metadata = state.catalog.by_ids(&ids).await.unwrap_or_default();
    let preferences = weighted_ids
        .into_iter()
        .filter_map(|(id, weight)| {
            metadata
                .iter()
                .find(|item| item.catalog_id == id)
                .map(|item| TastePreference {
                    genres: item.genres.clone(),
                    weight,
                })
        })
        .collect::<Vec<_>>();
    apply_personal_matches(items, &preferences);
}

async fn ensure_provider_health(
    state: &AppState,
    provider: Option<&str>,
) -> HashMap<String, ProviderHealthDto> {
    let cached = state.provider_health.read().await.clone();
    let cache_is_fresh = !cached.is_empty()
        && cached.values().all(|item| {
            item.checked_at
                .as_deref()
                .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
                .is_some_and(|checked| Utc::now().signed_duration_since(checked).num_minutes() < 5)
        });
    if provider.is_none() && cache_is_fresh {
        return cached;
    }
    refresh_provider_health(state, provider).await
}

async fn refresh_provider_health(
    state: &AppState,
    selected: Option<&str>,
) -> HashMap<String, ProviderHealthDto> {
    let mut tasks = tokio::task::JoinSet::new();
    for provider in state.providers.list_providers() {
        if selected.is_some_and(|name| name != provider.name()) {
            continue;
        }
        let provider = provider.clone();
        tasks.spawn(async move {
            let name = provider.name().to_string();
            let language = provider.language();
            let capabilities = provider.capabilities();
            let result = availability::check_health(provider.as_ref()).await;
            let (status, failure_code) = match result {
                Ok(availability::ProbeStatus::Healthy) => ("healthy".to_string(), None),
                Ok(availability::ProbeStatus::TimedOut) => {
                    ("degraded".to_string(), Some("NETWORK_TIMEOUT".to_string()))
                }
                Err(error) => {
                    let classified = provider_error("health", &name, error);
                    ("unavailable".to_string(), Some(classified.code))
                }
            };
            ProviderHealthDto {
                name,
                language: language_label(language).into(),
                language_group: language_group(language).into(),
                language_groups: availability::language_groups(provider.as_ref()),
                status,
                failure_code,
                checked_at: Some(Utc::now().to_rfc3339()),
                capabilities,
                website_url: provider.website_url().map(str::to_string),
                verification_url: provider.verification_url().map(str::to_string),
            }
        });
    }

    let mut updates = Vec::new();
    while let Some(result) = tasks.join_next().await {
        if let Ok(item) = result {
            updates.push(item);
        }
    }
    let mut health = state.provider_health.write().await;
    for item in updates {
        health.insert(item.name.clone(), item);
    }
    health.clone()
}

#[tauri::command]
fn sync_toolbar(
    window: tauri::WebviewWindow,
    index: i32,
    hidden: bool,
    downloads: u32,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        extern "C" {
            fn ani_update_toolbar(
                web: *mut std::ffi::c_void,
                index: i32,
                hidden: bool,
                downloads: u32,
            );
        }
        window
            .with_webview(move |view| {
                // Tauri invokes this closure on the main thread with a live WKWebView.
                unsafe { ani_update_toolbar(view.inner(), index, hidden, downloads) }
            })
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, index, hidden, downloads);
    Ok(())
}

fn main() {
    tracing_subscriber::fmt::init();

    let builder = tauri::Builder::default().plugin(tauri_plugin_process::init());

    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .setup(|app| {
            let config = Config::load().context("Failed to load ani-desk config")?;
            config.validate().context("Invalid ani-desk config")?;
            let db = tauri::async_runtime::block_on(Database::new())
                .context("Failed to open ani-desk database")?;
            let db = Arc::new(db);
            let providers = ProviderRegistry::new(&config);
            let proxy = tauri::async_runtime::block_on(ProxyState::start())
                .context("Failed to start playback proxy")?;
            let metadata = MetadataCache::new(db.clone());
            let catalog = CatalogClient::new();

            app.manage(AppState {
                db,
                providers,
                proxy,
                metadata,
                catalog,
                provider_health: RwLock::new(HashMap::new()),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            sync_toolbar,
            system_icons::system_icons,
            library::read_feed,
            captions::translate_captions,
            captions::read_page,
            list_sources,
            list_provider_health,
            retry_provider_health,
            open_provider_access,
            complete_provider_verification,
            get_discovery,
            get_genre_catalog,
            get_catalog,
            search_catalog,
            resolve_availability,
            get_continue_watching,
            get_my_list,
            search_source,
            get_anime_details,
            get_episodes,
            prepare_playback,
            prepare_download,
            download_episode,
            list_downloads,
            open_download,
            reveal_download,
            delete_download,
            open_in_mpv,
            save_progress,
            add_to_my_list,
            remove_from_my_list,
            remove_continue_watching,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ani-desk");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_errors_have_stable_codes() {
        assert_eq!(
            provider_error("stream", "AllAnime", "NEED_CAPTCHA").code,
            "PROVIDER_CAPTCHA"
        );
        assert_eq!(
            provider_error("stream", "Example", "HTTP 403 forbidden").code,
            "STREAM_FORBIDDEN"
        );
        assert_eq!(
            provider_error("stream", "Example", "no candidates").code,
            "STREAM_NOT_FOUND"
        );
    }

    #[test]
    fn diagnostics_redact_urls_and_are_bounded() {
        let sanitized = sanitize_technical(&format!(
            "request https://example.com/private?token=secret {}",
            "x".repeat(900)
        ));
        assert!(!sanitized.contains("secret"));
        assert!(sanitized.contains("[redacted-url]"));
        assert!(sanitized.chars().count() <= 600);
    }
}
