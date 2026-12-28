import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, ArrowLeft, Download, Film, Loader2, Play, Search, SlidersHorizontal, Star } from "lucide-react";
import { animeKey } from "./api";
import { EmptyPanel, IconButton, LOGO_SRC, plainDescription, showLogoFallback } from "./components";
import { groupResults, sourcesForGroup } from "./sources";
import type { Anime, AppError, CatalogAnime, Favorite, ProviderAvailability, Source } from "./types";

export function SearchStage({
  allSources,
  query,
  results,
  providerResults,
  catalogError,
  loading,
  sources,
  languageGroup,
  availability,
  selectedSource,
  selectedCatalog,
  selectedAnime,
  onQueryChange,
  onSearch,
  onLanguageChange,
  onProviderSourceSelect,
  onOpenProviderAccess,
  onCompleteProviderVerification,
  providerAccessPending,
  onSelectProviderResult,
  onSelectCatalog,
  onOpenAnime,
  onDownload,
  onToggleMyList,
  onBack,
  myList,
}: {
  allSources: boolean;
  query: string;
  results: CatalogAnime[];
  providerResults: Anime[];
  catalogError: AppError | null;
  loading: boolean;
  sources: Source[];
  languageGroup: "english" | "vietnamese";
  availability: ProviderAvailability[];
  selectedSource: Source | null;
  selectedCatalog: CatalogAnime | null;
  selectedAnime: Anime | null;
  onQueryChange: (query: string) => void;
  onSearch: () => void;
  onLanguageChange: (language: "english" | "vietnamese") => void;
  onProviderSourceSelect: (source: Source | null) => void;
  onOpenProviderAccess: (source: Source) => void;
  onCompleteProviderVerification: (source: Source) => void;
  providerAccessPending: string | null;
  onSelectProviderResult: (anime: Anime) => void;
  onSelectCatalog: (anime: CatalogAnime) => void;
  onOpenAnime: (anime: Anime) => void;
  onDownload: (anime: Anime) => void;
  onToggleMyList: (anime: Anime) => void;
  onBack: () => void;
  myList: Favorite[];
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(Boolean(selectedCatalog));
  const previewImage =
    selectedCatalog?.bannerUrl ||
    selectedAnime?.bannerUrl ||
    selectedCatalog?.coverUrl ||
    selectedAnime?.coverUrl ||
    LOGO_SRC;
  const languageSources = sourcesForGroup(sources, languageGroup);
  const grouped = useMemo(() => groupResults(providerResults), [providerResults]);
  const previewTitle = selectedCatalog?.title ?? selectedAnime?.title ?? "";
  const previewDescription = selectedCatalog?.description ?? selectedAnime?.synopsis ?? "";
  const previewMeta = selectedCatalog
    ? {
        episodes: selectedCatalog.totalEpisodes,
        category: selectedCatalog.genres.slice(0, 2).join(" / ") || selectedCatalog.format || "Uncategorized",
      }
    : {
        episodes: selectedAnime?.totalEpisodes,
        category: selectedAnime?.provider ?? "Provider result",
      };
  const recoverySource = !allSources && selectedSource?.status === "unavailable" && (selectedSource.verificationUrl || selectedSource.websiteUrl)
    ? selectedSource
    : null;

  function setMobileSearchStep(previewOpen: boolean) {
    setMobilePreviewOpen(previewOpen);
    if (!window.matchMedia("(max-width: 760px)").matches) return;
    window.requestAnimationFrame(() => {
      inputRef.current
        ?.closest(".search-stage")
        ?.querySelector(".search-layout")
        ?.scrollIntoView({ behavior: "auto", block: "nearest" });
    });
  }

  useEffect(() => {
    setMobilePreviewOpen(false);
  }, [query]);

  useEffect(() => {
    if (selectedCatalog) setMobilePreviewOpen(true);
  }, [selectedCatalog]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <section className="search-stage">
      <div className="search-command-panel">
        <div className="search-header">
          <IconButton label="Back" onClick={onBack}>
            <ArrowLeft size={21} />
          </IconButton>
          <div className="search-input-shell">
            <Search size={20} />
            <input
              ref={inputRef}
              value={query}
              placeholder="Search anime, films, OVAs..."
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onSearch();
              }}
            />
            {loading && <Loader2 className="spin" size={19} />}
          </div>
        </div>
        <div className="search-source-row">
          <div className="language-switch" aria-label="Subtitle language">
            <button className={languageGroup === "english" ? "active" : ""} onClick={() => onLanguageChange("english")}>English</button>
            <button className={languageGroup === "vietnamese" ? "active" : ""} onClick={() => onLanguageChange("vietnamese")}>Vietnamese</button>
          </div>
          <div className="availability-strip" aria-label="Available providers">
            {languageSources.length ? (
              <button className={allSources && !selectedCatalog ? "provider-chip active" : "provider-chip"} onClick={() => onProviderSourceSelect(null)}><strong>All sources</strong></button>
            ) : (
              <span className="source-empty" role="status">No providers enabled for this language. Catalog search is available.</span>
            )}
            {languageSources.map((source) => {
              const option = availability.find((item) => item.provider === source.name);
              const hasDirectResult = providerResults.some((anime) => anime.provider === source.name);
              const recoverable = Boolean(source.verificationUrl || source.websiteUrl);
              const enabled = source.capabilities.search && (source.status !== "unavailable" || recoverable);
              const isActive = (!allSources || !!selectedCatalog) && selectedSource?.name === source.name;
              return (
                <button
                  key={source.name}
                  className={isActive ? "provider-chip active" : "provider-chip"}
                  disabled={!enabled}
                  title={source.failureCode || option?.failureCode || undefined}
                  onClick={() => onProviderSourceSelect(source)}
                >
                  <i className={`health-dot ${source.status}`} />
                  <strong>{source.name}</strong>
                  <span>{source.status === "unavailable" && source.verificationUrl ? "Verify / Xác minh" : option?.anime ? "Available" : hasDirectResult ? "Results" : source.status === "unavailable" ? "Offline" : enabled ? "Search" : "Unavailable"}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {recoverySource && (
        <aside className="provider-recovery" aria-live="polite">
          <div className="provider-recovery-icon"><AlertTriangle size={20} /></div>
          <div>
            <strong>{recoverySource.verificationUrl ? "Provider verification / Xác minh nguồn" : "Provider website / Trang nguồn"}</strong>
            <p>
              {recoverySource.verificationUrl
                ? `Open ${recoverySource.name}, complete Cloudflare manually, then return here and retry. Mở ${recoverySource.name}, tự hoàn tất Cloudflare, sau đó quay lại và thử lại.`
                : `${recoverySource.name} cannot play inside ani-desk right now. Open its website as a fallback. Hiện chưa thể phát ${recoverySource.name} trong ani-desk; hãy mở trang nguồn để xem thủ công.`}
            </p>
          </div>
          <div className="provider-recovery-actions">
            <button
              onClick={() => onOpenProviderAccess(recoverySource)}
              disabled={providerAccessPending !== null}
            >
              {providerAccessPending === `open:${recoverySource.name}` ? <Loader2 className="spin" size={16} /> : null}
              Open site / Mở trang
            </button>
            {recoverySource.verificationUrl && (
              <button
                className="primary"
                onClick={() => onCompleteProviderVerification(recoverySource)}
                disabled={providerAccessPending !== null}
              >
                {providerAccessPending === `retry:${recoverySource.name}` ? <Loader2 className="spin" size={16} /> : null}
                I finished — retry / Đã xong — thử lại
              </button>
            )}
          </div>
        </aside>
      )}

      {query.trim().length < 2 && !recoverySource && (
        <motion.section
          className="search-welcome"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          <div className="search-welcome-copy">
            <h1>Search {allSources ? "all sources" : selectedSource?.name ?? "a provider"}</h1>
            <p>Type at least two letters. Your query stays in place when you switch language or source.</p>
            <div className="search-suggestions" aria-label="Search suggestions">
              {["One Piece", "Naruto", "Your Name"].map((suggestion) => (
                <button
                  type="button"
                  key={suggestion}
                  onClick={() => {
                    onQueryChange(suggestion);
                    inputRef.current?.focus();
                  }}
                >
                  <Search size={15} />
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
          <aside className="search-welcome-provider">
            <Film size={22} />
            <div>
              <strong>{allSources ? "All sources" : selectedSource?.name ?? "Choose a provider"}</strong>
              <span>{allSources ? "Results appear as providers respond." : selectedSource ? `${selectedSource.language} · ${providerStatusLabel(selectedSource)}` : "Select a source above to search its catalog."}</span>
            </div>
          </aside>
        </motion.section>
      )}

      {query.trim().length >= 2 && (
        <div className={`search-layout${mobilePreviewOpen ? " mobile-preview-open" : ""}`}>
          <aside className="search-results-pane">
            <div className="pane-title">
              <span>{selectedCatalog ? "Matching sources" : allSources ? "All sources" : selectedSource?.name ?? "Results"}</span>
              <strong>{selectedCatalog ? (loading ? "…" : availability.filter((entry) => entry.anime).length) : grouped.length}</strong>
            </div>
            {grouped.map((entries, index) => {
              const anime = entries.find((item) => item.provider === selectedAnime?.provider && item.id === selectedAnime?.id) ?? entries[0];
              const active = selectedAnime && !selectedCatalog && animeKey(selectedAnime.provider, selectedAnime.id) === animeKey(anime.provider, anime.id);
              return (
                <motion.button
                  className={active ? "search-result active" : "search-result"}
                  key={animeKey(anime.provider, anime.id)}
                  onClick={() => {
                    onSelectProviderResult(anime);
                    setMobileSearchStep(true);
                  }}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.16, delay: Math.min(index * 0.01, 0.08) }}
                >
                  <img src={anime.coverUrl || LOGO_SRC} alt="" onError={showLogoFallback} />
                  <span>{anime.title}</span>
                  <small>{entries.map((item) => item.provider).join(" · ")}</small>
                </motion.button>
              );
            })}
            {results.length > 0 && <div className="pane-title"><span>AniList</span><strong>{results.length}</strong></div>}
            {results.map((item) => (
              <button key={item.catalogId} className={selectedCatalog?.catalogId === item.catalogId ? "search-result active" : "search-result"}
                onClick={() => { onSelectCatalog(item); setMobileSearchStep(true); }}>
                <img src={item.coverUrl || LOGO_SRC} alt="" loading="lazy" onError={showLogoFallback} />
                <span>{item.title}</span>
                <small>{[item.format, item.seasonYear].filter(Boolean).join(" · ")}</small>
              </button>
            ))}
            {catalogError && (
              <div className="inline-status">
                <strong>{catalogError.code}</strong>
                <span>{catalogError.message}</span>
              </div>
            )}
            {loading && !providerResults.length ? (
              Array.from({ length: 9 }).map((_, index) => <div className="result-skeleton" key={index} />)
            ) : (
              !providerResults.length && !results.length && <EmptyPanel title={query.trim().length < 2 ? "ani-desk" : "No results"} compact />
            )}


          </aside>

            <motion.div
              className="search-preview"
              key={selectedCatalog?.catalogId ?? (selectedAnime ? animeKey(selectedAnime.provider, selectedAnime.id) : "empty")}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
            >
              <button
                type="button"
                className="mobile-preview-back"
                onClick={() => setMobileSearchStep(false)}
              >
                <ArrowLeft size={18} />
                Results
              </button>
              {selectedCatalog || selectedAnime ? (
                <>
                  <div className="preview-art" style={{ backgroundImage: `url(${previewImage})` }} />
                  <div className="preview-copy">
                    <p className="eyebrow">{selectedAnime ? `${selectedAnime.provider} / ${selectedAnime.language}` : "Catalog title"}</p>
                    <h1>{previewTitle}</h1>
                    <p>{plainDescription(previewDescription) || "No synopsis is available for this title."}</p>
                    <div className="preview-meta">
                      <span><Film size={16} /> {previewMeta.episodes ? `${previewMeta.episodes} episodes` : selectedCatalog?.format || "Title"}</span>
                      <span><SlidersHorizontal size={16} /> {previewMeta.category}</span>
                    </div>
                    <div className="detail-actions">
                      <button className="primary" disabled={!selectedAnime} onClick={() => selectedAnime && onOpenAnime(selectedAnime)}>
                        <Play size={18} />
                        {selectedAnime ? "Open" : loading ? "Finding sources…" : "Unavailable"}
                      </button>
                      <button onClick={() => {
                        const current = selectedAnime ?? catalogOnlyAnime(selectedCatalog!);
                        onToggleMyList(current);
                      }}>
                        {(() => {
                          const current = selectedAnime ?? catalogOnlyAnime(selectedCatalog!);
                          const isFavorite = current.isFavorite || myList.some((item) => item.animeId === animeKey(current.provider, current.id));
                          return (
                            <>
                              <Star size={18} fill={isFavorite ? "var(--red)" : "none"} style={{ color: "var(--red)" }} />
                              {isFavorite ? "In My List" : "My List"}
                            </>
                          );
                        })()}
                      </button>
                      <button
                        disabled={!selectedAnime}
                        aria-label="Choose an episode to download"
                        title="Choose an episode to download"
                        onClick={() => selectedAnime && onDownload(selectedAnime)}
                      >
                        <Download size={18} />
                        Download
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <EmptyPanel title="ani-desk" />
              )}
            </motion.div>
        </div>
      )}
    </section>
  );
}

function catalogOnlyAnime(catalog: CatalogAnime): Anime {
  return {
    id: String(catalog.catalogId),
    catalogId: catalog.catalogId,
    provider: "Catalog",
    title: catalog.title,
    coverUrl: catalog.coverUrl,
    bannerUrl: catalog.bannerUrl,
    language: "Catalog",
    totalEpisodes: catalog.totalEpisodes,
    synopsis: catalog.description,
    isFavorite: false,
  };
}

function providerStatusLabel(source: Source) {
  if (source.status === "healthy") return "Healthy";
  if (source.status === "degraded") return "Limited";
  if (source.status === "unavailable" && source.verificationUrl) return "Verify";
  if (source.status === "unavailable") return "Offline";
  return "Checking";
}
