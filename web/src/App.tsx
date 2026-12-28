import { rememberPosition, savedPosition } from "./offline-progress";
import { MangaLibrary, SourceList } from "./Library";
import type { Video } from "./feeds";
import { invoke } from "@tauri-apps/api/core";
import { EmptyPanel, IconButton, LOGO_SRC, plainDescription, showLogoFallback } from "./components";
import { SearchStage } from "./SearchStage";
import { VideoPlayer, formatTime } from "./VideoPlayer";
import { sourcesForGroup, supports, resolveEpisode, type Group } from "./sources";
import {
  ArrowLeft, BookOpen, Layers,
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Film,
  FolderOpen,
  HardDrive,
  House,
  Bookmark,
  LayoutGrid,
  Clapperboard,
  Loader2,
  LogOut,
  Pause,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { animeKey, api, favoriteToAnime } from "./api";
import { episodeLabel, episodeTitleDetail } from "./episode-label";
import type {
  Anime,
  AnimeDetails,
  AppError,
  CatalogAnime,
  CatalogFilters,
  DiscoveryCatalog,
  DownloadRecord,
  Episode,
  EpisodeDownloadState,
  Favorite,
  ManagedUser,
  PlayerContext,
  ProviderAvailability,
  Source,
  SessionUser,
  WatchHistory,
} from "./types";
import {
  type AppUpdateState,
  checkForAppUpdate,
  downloadAndInstallAppUpdate,
  relaunchApp,
} from "./updater";

const SOURCE_STORAGE_KEY = "ani-desk:selected-source";
const THEME_STORAGE_KEY = "ani-desk:theme";
const APP_SCALE_STORAGE_KEY = "ani-desk:scale";
const APP_FONT_STORAGE_KEY = "ani-desk:font";
const EPISODE_RANGE_SIZE = 50;
type Route = "home" | "my-list" | "continue" | "downloads" | "admin" | "search" | "detail" | "catalog" | "settings" | "manga" | "sources";
const toolbarRoutes: Route[] = ["home", "catalog", "my-list", "downloads", "manga", "sources", "search", "settings"];
type AppTheme = "obsidian" | "oled" | "system";
type AppScale = "compact" | "comfortable" | "large";
type AppFont = "manrope" | "noto" | "system";
type ShelfSort = "recent" | "title" | "provider";
type HomeFeatureSlide = {
  id: string;
  title: string;
  image: string;
  description: string;
  catalog?: CatalogAnime;
};

function App() {
  const [session, setSession] = useState<SessionUser | null | undefined>(undefined);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [selectedSource, setSelectedSource] = useState<Source | null>(null);
  const [query, setQuery] = useState("");
  const [catalogResults, setCatalogResults] = useState<CatalogAnime[]>([]);
  const [providerResults, setProviderResults] = useState<Anime[]>([]);
  const [catalogSelection, setCatalogSelection] = useState<CatalogAnime | null>(null);
  const [availability, setAvailability] = useState<ProviderAvailability[]>([]);
  const [catalogSearchError, setCatalogSearchError] = useState<AppError | null>(null);
  const [languageGroup, setLanguageGroup] = useState<"english" | "vietnamese">("english");
  const [discovery, setDiscovery] = useState<DiscoveryCatalog | null>(null);
  const [searchSelection, setSearchSelection] = useState<Anime | null>(null);
  const [selectedAnime, setSelectedAnime] = useState<Anime | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [continueWatching, setContinueWatching] = useState<WatchHistory[]>([]);
  const [myList, setMyList] = useState<Favorite[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [allSources, setAllSources] = useState(true);
  const playbackGeneration = useRef(0);
  const detailGeneration = useRef(0);
  const attempted = useRef(new Set<string>());
  const [player, setPlayer] = useState<PlayerContext | null>(null);
  const [episodeDownloads, setEpisodeDownloads] = useState<Record<string, EpisodeDownloadState>>({});
  const [downloads, setDownloads] = useState<DownloadRecord[]>([]);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [route, setRoute] = useState<Route>("home");
  const [reading, setReading] = useState(false);
  const [mangaFeed, setMangaFeed] = useState<string>();
  const [routeStack, setRouteStack] = useState<Route[]>([]);
  const detailCacheRef = useRef<Record<string, Partial<Anime>>>({});
  const availabilityCacheRef = useRef(new Map<string, { expiresAt: number; items: ProviderAvailability[] }>());
  const catalogSearchCacheRef = useRef(new Map<string, { expiresAt: number; items: CatalogAnime[] }>());
  const catalogCooldownUntilRef = useRef(0);
  const availabilityGenerationRef = useRef(0);
  const catalogSearchGenerationRef = useRef(0);
  const pendingUpdateRef = useRef<Update | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState>({ status: "idle" });
  const [providerAccessPending, setProviderAccessPending] = useState<string | null>(null);
  const [theme, setTheme] = useState<AppTheme>(loadSavedTheme);
  const [appScale, setAppScale] = useState<AppScale>(loadSavedScale);
  const [appFont, setAppFont] = useState<AppFont>(loadSavedFont);

  useEffect(() => {
    void bootstrap();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.scale = appScale;
    saveScale(appScale);
  }, [appScale]);

  useEffect(() => {
    document.documentElement.dataset.font = appFont;
    saveFont(appFont);
  }, [appFont]);

  useEffect(() => {
    if (bootstrapping || !isTauriRuntime()) return;
    const handle = window.setTimeout(() => {
      void checkAppUpdates();
    }, 900);
    return () => window.clearTimeout(handle);
  }, [bootstrapping]);

  useEffect(() => {
    const userAgent = navigator.userAgent.toLowerCase();
    const root = document.documentElement;
    root.classList.toggle("platform-macos", userAgent.includes("mac"));
    root.classList.toggle("platform-windows", userAgent.includes("win"));
    root.classList.toggle("platform-linux", userAgent.includes("linux"));
  }, []);

  useEffect(() => {
    if (route !== "search" || catalogSelection) return;
    catalogSearchGenerationRef.current++;
    availabilityGenerationRef.current++;
    const cleanQuery = query.trim();
    setAvailability([]);
    setSearchSelection(null);
    if (cleanQuery.length < 2) {
      setLoading(false);
      setCatalogResults([]);
      setProviderResults([]);
      setCatalogSelection(null);
      setCatalogSearchError(null);
      return;
    }

    const handle = window.setTimeout(() => void searchCatalog(cleanQuery, allSources ? undefined : selectedSource), 320);

    return () => window.clearTimeout(handle);
  }, [query, route, languageGroup, allSources, allSources ? null : selectedSource?.name]);

  useEffect(() => {
    if (!sources.length) return;
    const current = selectedSource;
    if (current && supports(current, languageGroup)) return;
    const nextSource = firstSearchableSource(sources, languageGroup);
    if (nextSource) selectSource(nextSource);
  }, [sources, languageGroup, selectedSource?.name]);

  useEffect(() => {
    if (route !== "search" || !catalogSelection) return;
    void loadAvailability(catalogSelection, languageGroup);
    return () => { availabilityGenerationRef.current++; };
  }, [route, catalogSelection?.catalogId, languageGroup]);

  async function bootstrap() {
    try {
      const currentSession = await api.getSession();
      setSession(currentSession);
      if (!currentSession) return;
      const [sourceList, history, favorites, downloadLibrary] = await Promise.all([
        api.listSources(),
        api.getContinueWatching(200),
        api.getMyList(300),
        api.listDownloads(500),
      ]);
      const savedSourceName = loadSavedSourceName();
      const nextSource = sourceList.find((source) => source.name === savedSourceName) ?? sourceList[0] ?? null;

      setSources(sourceList);
      setSelectedSource(nextSource);
      if (nextSource) saveSourceName(nextSource.name);
      setContinueWatching(history);
      setMyList(favorites);
      setDownloads(downloadLibrary);
      void api.listProviderHealth().then((health) => {
        setSources(health);
        setSelectedSource((current) => health.find((source) => source.name === current?.name) ?? health[0] ?? null);
      }).catch((err) => setError(toAppError(err, "provider-health")));
      void api.getDiscovery().then((catalog) => {
        setDiscovery(catalog);
      }).catch((err) => setError(toAppError(err, "catalog")));
    } catch (err) {
      const appError = toAppError(err, "bootstrap");
      setError(appError);
      setAuthError(appError.message);
    } finally {
      setBootstrapping(false);
    }
  }

  async function refreshShelfData() {
    const [history, favorites] = await Promise.all([
      api.getContinueWatching(200),
      api.getMyList(300),
    ]);
    setContinueWatching(history);
    setMyList(favorites);
  }

  async function refreshDownloads() {
    setDownloads(await api.listDownloads(500));
  }

  async function signIn(username: string, password: string) {
    setAuthError(null);
    setBootstrapping(true);
    try {
      await api.login(username, password);
      await bootstrap();
    } catch (err) {
      setAuthError(toAppError(err, "login").message);
      setBootstrapping(false);
    }
  }

  async function signOut() {
    try {
      await api.logout();
    } finally {
      setSession(null);
      setRoute("home");
      setRouteStack([]);
      setSources([]);
      setContinueWatching([]);
      setMyList([]);
      setDownloads([]);
    }
  }

  async function checkAppUpdates() {
    setAppUpdate({ status: "checking" });
    try {
      const update = await checkForAppUpdate();
      pendingUpdateRef.current = update;

      if (!update) {
        setAppUpdate({ status: "idle" });
        return;
      }

      setAppUpdate({
        status: "available",
        version: update.version,
        currentVersion: update.currentVersion,
        notes: update.body,
      });
    } catch (err) {
      setAppUpdate({
        status: "error",
        message: `Update check failed: ${errorMessage(err)}`,
      });
    }
  }

  async function installUpdate() {
    const update = pendingUpdateRef.current;
    if (!update) return;

    setAppUpdate((current) => ({ ...current, status: "downloading", progress: 0, message: undefined }));
    try {
      await downloadAndInstallAppUpdate(update, (progress) => {
        setAppUpdate((current) => ({
          ...current,
          status: "downloading",
          progress: progress.percent,
          message: progress.total
            ? `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)}`
            : `${formatBytes(progress.downloaded)} downloaded`,
        }));
      });

      setAppUpdate((current) => ({ ...current, status: "ready", progress: 100, message: "Update installed. Relaunching ani-desk..." }));
      await relaunchApp();
    } catch (err) {
      setAppUpdate((current) => ({
        ...current,
        status: "error",
        message: `Update failed: ${errorMessage(err)}`,
      }));
    }
  }

  function navigate(nextRoute: Route, feed?: string) {
    if (nextRoute === route) return;
    if (route === "detail") cancelPlayback();
    setRouteStack((stack) => [...stack, route]);
    if (nextRoute === "manga") setMangaFeed(feed);
    setRoute(nextRoute);
    setError(null);
  }

  function goBack() {
    const currentRoute = route;
    if (route === "detail") cancelPlayback();
    setRouteStack((stack) => {
      const nextStack = [...stack];
      const previous = nextStack.pop();
      setRoute(previous ?? "home");
      setError(null);
      if (currentRoute === "detail") {
        setSelectedAnime(null);
        setEpisodes([]);
      }
      return nextStack;
    });
  }

  function selectSource(source: Source) {
    setSelectedSource(source);
    saveSourceName(source.name);
  }

  function openSearch() {
    if (route !== "search") navigate("search");
  }

  async function searchCatalog(nextQuery = query, sourceOverride?: Source | null) {
    setCatalogSelection(null);
    availabilityGenerationRef.current++;
    const cleanQuery = nextQuery.trim();
    const generation = ++catalogSearchGenerationRef.current;
    const activeSource = sourceOverride ?? selectedSource;
    if (cleanQuery.length < 2) {
      setLoading(false);
      setCatalogResults([]);
      setProviderResults([]);
      setCatalogSelection(null);
      setSearchSelection(null);
      setCatalogSearchError(null);
      return;
    }

    setLoading(true);
    setError(null);
    setCatalogSearchError(null);
    setAvailability([]);
    setSearchSelection(null);
    setProviderResults([]);
    setCatalogResults([]);
    const selected = sourceOverride || !allSources
      ? (activeSource ? [activeSource] : [])
      : sourcesForGroup(sources, languageGroup).filter((source) => source.capabilities.search);
    const errors: AppError[] = [];
    const batches = new Map<string, Anime[]>();
    const valid = () => generation === catalogSearchGenerationRef.current;
    const catalog = loadCatalogSearchResults(cleanQuery).then((outcome) => {
      if (!valid()) return;
      if (outcome.ok) setCatalogResults(outcome.items);
      else setCatalogSearchError(outcome.error);
    });
    const jobs = selected.map(async (source) => {
      try {
        const items = await searchProviderResults(cleanQuery, source);
        if (!valid() || !items.length) return;
        batches.set(source.name, items);
        setProviderResults(selected.flatMap((item) => batches.get(item.name) ?? []));
        setSearchSelection((current) => current ?? items[0]);
      } catch (err) {
        if (!valid()) return;
        const error = toAppError(err, "provider-search");
        errors.push(error);
        if (error.code === "PROVIDER_CAPTCHA") {
          setSources((current) => current.map((item) => item.name === source.name
            ? { ...item, status: "unavailable", failureCode: error.code } : item));
        }
      }
    });
    await Promise.all([catalog, ...jobs]);
    if (valid()) {
      if (!batches.size && errors.length) setError(errors[0]);
      setLoading(false);
    }
  }

  async function loadCatalogSearchResults(queryText: string): Promise<
    { ok: true; items: CatalogAnime[] } | { ok: false; error: AppError }
  > {
    const cacheKey = queryText.toLowerCase();
    const cached = catalogSearchCacheRef.current.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ok: true, items: cached.items };
    }
    if (catalogCooldownUntilRef.current > Date.now()) {
      return {
        ok: false,
        error: {
          code: "CATALOG_UNAVAILABLE",
          message: "AniList is rate limited. Showing provider results when available.",
          operation: "catalog-search",
          retryable: true,
          correlationId: crypto.randomUUID(),
          technical: "AniList search is cooling down after a 429 response.",
        },
      };
    }
    try {
      const items = await api.searchCatalog(queryText);
      catalogSearchCacheRef.current.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, items });
      return { ok: true, items };
    } catch (err) {
      const appError = toAppError(err, "catalog-search");
      if (appError.code === "CATALOG_UNAVAILABLE" && `${appError.technical ?? appError.message}`.includes("429")) {
        catalogCooldownUntilRef.current = Date.now() + 90_000;
      }
      return { ok: false, error: appError };
    }
  }

  async function searchProviderResults(queryText: string, source: Source) {
    if (!source.capabilities.search || (source.status === "unavailable" && source.verificationUrl)) return [];
    const items = await api.searchSource(source.name, queryText);

    const seen = new Set<string>();
    return items
      .map((item) => ({
        ...item,
        language: item.language || source.language,
        isFavorite: myList.some((favorite) => favorite.animeId === animeKey(item.provider, item.id)),
      }))
      .filter((item) => {
        const key = animeKey(item.provider, item.id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 36);
  }

  async function openProviderAccess(source: Source) {
    setProviderAccessPending(`open:${source.name}`);
    try {
      await api.openProviderAccess(source.name);
    } catch (err) {
      setError(toAppError(err, "provider-access"));
    } finally {
      setProviderAccessPending(null);
    }
  }

  async function completeProviderVerification(source: Source) {
    setProviderAccessPending(`retry:${source.name}`);
    try {
      const health = await api.completeProviderVerification(source.name);
      const verified = health.find((item) => item.name === source.name);
      setSources((current) => current.map((item) => health.find((update) => update.name === item.name) ?? item));
      if (verified) setSelectedSource(verified);
      if (verified?.status === "healthy" && query.trim().length >= 2) {
        await searchCatalog(query, verified);
      }
    } catch (err) {
      setError(toAppError(err, "provider-verification"));
    } finally {
      setProviderAccessPending(null);
    }
  }

  function selectProviderResult(anime: Anime) {
    setCatalogSelection(null);
    if (catalogSelection) setLoading(false);
    setAvailability([]);
    setSelectedSource(sources.find((source) => source.name === anime.provider) ?? null);
    setSearchSelection(anime);
  }

  function selectProviderSource(source: Source | null) {
    if (!source) {
      setCatalogSelection(null);
      setAllSources(true);
      if (allSources) void searchCatalog();
      return;
    }
    selectSource(source);
    const option = availability.find((item) => item.provider === source.name);
    if (catalogSelection && option?.anime) {
      void selectCatalogProvider(option);
      return;
    }
    setAllSources(false);
    setCatalogSelection(null);
    if (!allSources && selectedSource?.name === source.name) void searchCatalog(query, source);
  }

  function selectSearchLanguage(group: Group) {
    if (languageGroup === group) return;
    setLanguageGroup(group);
    const nextSource = firstSearchableSource(sources, group);
    if (nextSource) selectSource(nextSource);
  }

  function selectCatalogResult(anime: CatalogAnime) {
    catalogSearchGenerationRef.current++;
    if (catalogSelection?.catalogId === anime.catalogId) return;
    setCatalogSelection(anime);
    setSearchSelection(null);
  }

  async function loadAvailability(catalog: CatalogAnime, group: "english" | "vietnamese") {
    const generation = ++availabilityGenerationRef.current;
    const cacheKey = `${catalog.catalogId}:${group}`;
    setAvailability([]);
    setSearchSelection(null);
    setLoading(true);
    setError(null);
    try {
      const cached = availabilityCacheRef.current.get(cacheKey);
      const options = cached && cached.expiresAt > Date.now()
        ? cached.items
        : await api.resolveAvailability(catalog.catalogId, catalog.title, group, [catalog.romajiTitle, catalog.nativeTitle].filter((value): value is string => !!value));
      if (generation !== availabilityGenerationRef.current) return;
      if (options.some((item) => item.anime)) availabilityCacheRef.current.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, items: options });
      setAvailability(options);
      const choices = options.filter((item) => item.status === "available" && item.anime);
      const preferred = allSources ? undefined : choices.find((item) => item.provider === selectedSource?.name);
      const playable = (preferred ?? choices[0])?.anime ?? null;
      setSearchSelection(playable ? catalogToAnime(catalog, playable) : null);
      setSelectedSource(playable ? sources.find((source) => source.name === playable.provider) ?? null : null);
    } catch (err) {
      if (generation !== availabilityGenerationRef.current) return;
      setAvailability([]);
      setSearchSelection(null);
      setError(toAppError(err, "availability"));
    } finally {
      if (generation === availabilityGenerationRef.current) setLoading(false);
    }
  }

  async function selectCatalogProvider(option: ProviderAvailability) {
    if (!catalogSelection || !option.anime) return;
    setSelectedSource(sources.find((source) => source.name === option.provider) ?? null);
    setSearchSelection(catalogToAnime(catalogSelection, option.anime));
  }

  function openCatalogSearch(catalog: CatalogAnime) {
    catalogSearchGenerationRef.current++;
    setProviderResults([]);
    setQuery(catalog.title);
    setCatalogSelection(catalog);
    setCatalogResults([catalog]);
    setAvailability([]);
    setSearchSelection(null);
    if (route !== "search") navigate("search");
  }

  async function enrichAnime(anime: Anime): Promise<Anime> {
    const key = animeKey(anime.provider, anime.id);
    const cached = detailCacheRef.current[key];
    if (cached) return mergeAnimeDetails(anime, cached);

    try {
      const details = await api.getAnimeDetails(anime.provider, anime.id, anime.title);
      const patch = detailPatch(details);
      detailCacheRef.current[key] = patch;
      if (Object.keys(patch).length) mergeAnimeEverywhere(key, patch);
      return mergeAnimeDetails(anime, patch);
    } catch {
      detailCacheRef.current[key] = {};
      return anime;
    }
  }

  function mergeAnimeEverywhere(key: string, patch: Partial<Anime>) {
    setProviderResults((items) =>
      items.map((item) => (animeKey(item.provider, item.id) === key ? mergeAnimeDetails(item, patch) : item)),
    );
    setSearchSelection((anime) =>
      anime && animeKey(anime.provider, anime.id) === key ? mergeAnimeDetails(anime, patch) : anime,
    );
    setSelectedAnime((anime) =>
      anime && animeKey(anime.provider, anime.id) === key ? mergeAnimeDetails(anime, patch) : anime,
    );
  }

  async function openAnime(anime: Anime) {
    cancelPlayback();
    const generation = ++detailGeneration.current;
    setSelectedAnime(anime);
    setEpisodes([]);
    setLoadingEpisodes(true);
    setError(null);
    if (route !== "detail") navigate("detail");
    void enrichAnime(anime);
    try {
      const active = () => generation === detailGeneration.current;
      const providers = new Set<string>();
      const tryShow = async (show: Anime) => {
        if (!active() || providers.has(show.provider)) return false;
        providers.add(show.provider);
        const items = await api.getEpisodes(show.provider, show.id);
        if (!active() || !items.length) return false;
        if (show.provider !== anime.provider) {
          setSelectedAnime(show);
          void enrichAnime(show);
        }
        setEpisodes(items);
        return true;
      };
      let failure: unknown;
      if (anime.provider !== "Catalog") {
        try { if (await tryShow(anime)) return; }
        catch (err) { failure = err; }
      }
      if (!active()) return;
      for (const option of await alternativesFor(anime)) {
        if (!active()) return;
        if (option.status !== "available" || !option.anime) continue;
        try { if (await tryShow(option.anime)) return; }
        catch (err) { failure ??= err; }
      }
      if (failure) throw failure;
    } catch (err) {
      if (generation === detailGeneration.current) setError(toAppError(err, "episodes"));
    } finally {
      if (generation === detailGeneration.current) setLoadingEpisodes(false);
    }
  }

  async function openHistoryItem(item: WatchHistory) {
    await openAnime(historyToAnime(item, myList));
  }

  async function toggleMyList(anime: Anime) {
    const key = animeKey(anime.provider, anime.id);
    try {
      if (anime.isFavorite || myList.some((item) => item.animeId === key)) {
        await api.removeFromMyList(key);
        setMyList((items) => items.filter((item) => item.animeId !== key));
        markFavorite(key, false);
      } else {
        await api.addToMyList(anime);
        await refreshShelfData();
        markFavorite(key, true);
      }
    } catch (err) {
      setError(toAppError(err, "favorites"));
    }
  }

  async function removeFromMyList(anime: Anime) {
    const key = animeKey(anime.provider, anime.id);
    try {
      await api.removeFromMyList(key);
      setMyList((items) => items.filter((item) => item.animeId !== key));
      markFavorite(key, false);
    } catch (err) {
      setError(toAppError(err, "favorites"));
    }
  }

  async function removeHistoryItem(item: WatchHistory) {
    try {
      await api.removeContinueWatching(item.animeId);
      setContinueWatching((items) => items.filter((current) => current.animeId !== item.animeId));
    } catch (err) {
      setError(toAppError(err, "history"));
    }
  }

  function markFavorite(key: string, isFavorite: boolean) {
    setProviderResults((items) =>
      items.map((item) =>
        animeKey(item.provider, item.id) === key ? { ...item, isFavorite } : item,
      ),
    );
    setSearchSelection((anime) =>
      anime && animeKey(anime.provider, anime.id) === key ? { ...anime, isFavorite } : anime,
    );
    setSelectedAnime((anime) =>
      anime && animeKey(anime.provider, anime.id) === key ? { ...anime, isFavorite } : anime,
    );
  }

  function cancelPlayback() {
    playbackGeneration.current++;
    detailGeneration.current++;
    setPending(null);
  }

  async function alternativesFor(anime: Anime) {
    const provider = sources.find((item) => item.name === anime.provider);
    const group = provider && !supports(provider, languageGroup) ? provider.languageGroup : languageGroup;
    const key = `${anime.catalogId ?? anime.title}:${group}`;
    const cached = availabilityCacheRef.current.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.items;
    const items = await api.resolveAvailability(anime.catalogId ?? 0, anime.title, group);
    if (items.some((item) => item.anime)) {
      availabilityCacheRef.current.set(key, { items, expiresAt: Date.now() + 300_000 });
    }
    return items;
  }

  async function playEpisode(anime: Anime, episode: Episode, startTime = 0, switching = false) {
    const job = ++playbackGeneration.current;
    const active = () => job === playbackGeneration.current;
    if (!switching) attempted.current = new Set();
    setError(null);
    try {
      const resolved = await resolveEpisode(api, { anime, episodes: switching && player ? player.episodes : episodes },
        episode, startTime, () => alternativesFor(anime), attempted.current, active,
        (name) => setPending(`Opening ${name} · Episode ${episode.number}`));
      if (active()) setPlayer(resolved);
    } catch (err) {
      if (!active()) return;
      if (switching) throw err;
      setError(toAppError(err, "playback"));
    } finally {
      if (active()) setPending(null);
    }
  }

  async function downloadEpisode(anime: Anime, episode: Episode) {
    const key = episodeDownloadKey(anime, episode);
    const current = episodeDownloads[key];
    if (current?.status === "preparing" || current?.status === "downloading") return;
    const downloadId = crypto.randomUUID();
    const metadata = {
      downloadId,
      provider: anime.provider,
      animeId: anime.id,
      animeTitle: anime.title,
      coverUrl: anime.coverUrl,
      episodeId: episode.id,
      episodeNumber: episode.number,
      episodeTitle: episode.title,
    };

    setEpisodeDownloads((items) => ({
      ...items,
      [key]: { ...metadata, status: "preparing", progress: 0, message: "Preparing download..." },
    }));

    try {
      const result = await api.downloadEpisode(
        {
          id: downloadId,
          provider: anime.provider,
          animeId: anime.id,
          episodeId: episode.id,
          animeTitle: anime.title,
          coverUrl: anime.coverUrl,
          episodeNumber: episode.number,
          episodeTitle: episode.title,
        },
        (event) => {
          const segmentProgress = event.completedSegments && event.totalSegments
            ? `${event.completedSegments} / ${event.totalSegments} segments`
            : event.totalBytes
              ? `${formatBytes(event.downloadedBytes)} / ${formatBytes(event.totalBytes)}`
              : `${formatBytes(event.downloadedBytes)} downloaded`;
          setEpisodeDownloads((items) => ({
            ...items,
            [key]: {
              ...metadata,
              status: event.event === "started" ? "preparing" : "downloading",
              progress: Math.max(0, Math.min(100, event.progress || 0)),
              message: event.event === "started" ? `Saving ${event.fileName || `Episode ${episode.number}`}...` : segmentProgress,
              fileName: event.fileName ?? items[key]?.fileName,
            },
          }));
        },
      );
      setEpisodeDownloads((items) => ({
        ...items,
        [key]: {
          ...metadata,
          downloadId: result.id,
          status: "complete",
          progress: 100,
          message: `Saved to ${result.filePath}`,
          filePath: result.filePath,
          fileName: result.fileName,
        },
      }));
      await refreshDownloads();
    } catch (err) {
      const appError = toAppError(err, "download");
      setEpisodeDownloads((items) => ({
        ...items,
        [key]: { ...metadata, status: "error", progress: 0, message: appError.message },
      }));
      setError(appError);
    }
  }

  async function openLibraryVideo(video:Video,save:boolean){
    const anime: Anime = {provider:"Direct", id:crypto.randomUUID(),title:video.title,language:"Original",coverUrl:video.cover||"",isFavorite:false};
    const episode:Episode = {id:video.url,number:1};
    if(save){navigate("downloads"); await downloadEpisode(anime,episode);return}
    const job=++playbackGeneration.current;
    try{
      setPending("Opening video…");
      const playback:PlayerContext["playback"]=isTauriRuntime()
        ? await api.preparePlayback("Direct",video.url)
        : {playbackUrl:video.url,originalUrl:video.url,sessionId:crypto.randomUUID(),streamKind:"native",subtitles:[],qualities:[],canFallbackToMpv:false};
      if(job===playbackGeneration.current)setPlayer({anime,episode,episodes:[episode],startTime:0,playback});
    }catch(err){if(job===playbackGeneration.current)setError(toAppError(err,"playback"))}
    finally{if(job===playbackGeneration.current)setPending(null)}
  }

  async function openDownloadedFile(id: string) {
    try {
      const item = downloads.find(entry => entry.id === id);
      if (!item?.fileExists) throw new Error("Download not found");
      const playback = await invoke<PlayerContext["playback"]>("prepare_download", { id });
      const episode = { id: item.episodeId, number: item.episodeNumber, title: item.episodeTitle };
      const prior = continueWatching.find(row => row.animeId === animeKey(item.provider,item.animeId) && row.episodeNumber === item.episodeNumber);
      setPlayer({ playback, offline: true, downloadId: id, episode, episodes: [episode],
        startTime: item.provider === "Direct" ? savedPosition(id) : prior?.positionSeconds ?? 0,
        anime: { id: item.animeId, provider: item.provider, title: item.animeTitle, coverUrl: item.coverUrl, language: "Offline", isFavorite: false } });
    } catch (err) {
      setError(toAppError(err, "downloads"));
      await refreshDownloads().catch(() => undefined);
    }
  }

  async function revealDownloadedFile(id: string) {
    try {
      await api.revealDownload(id);
    } catch (err) {
      setError(toAppError(err, "downloads"));
      await refreshDownloads().catch(() => undefined);
    }
  }

  async function deleteDownloadedFile(id: string) {
    try {
      await api.deleteDownload(id);
      rememberPosition(id, 0);
      setDownloads((items) => items.filter((item) => item.id !== id));
      setEpisodeDownloads((items) =>
        Object.fromEntries(Object.entries(items).filter(([, item]) => item.downloadId !== id)),
      );
    } catch (err) {
      setError(toAppError(err, "downloads"));
    }
  }

  const savedAnime = useMemo(() => myList.map(favoriteToAnime), [myList]);
  const selectedAnimeIsFavorite = selectedAnime
    ? selectedAnime.isFavorite || myList.some((item) => item.animeId === animeKey(selectedAnime.provider, selectedAnime.id))
    : false;
  const resumeHistory = selectedAnime ? findHistoryForAnime(selectedAnime, continueWatching) : undefined;

  useEffect(() => {
    if (!isTauriRuntime() || !navigator.userAgent.includes("Mac")) return;
    const hidden = !!player || reading || !session || bootstrapping;
    void invoke("sync_toolbar", { index: toolbarRoutes.indexOf(route), hidden, downloads: downloads.length })
      .catch(() => document.documentElement.classList.remove("native-toolbar"));
  }, [route, !!player, !!session, bootstrapping, downloads.length, reading]);

  useEffect(() => {
    if (!session || player || bootstrapping) return;
    function openRoute(next: Route) {
      if (next === route) {
        if (route === "search") document.querySelector<HTMLInputElement>(".search-input-shell input")?.focus();
        else document.querySelector(".app-shell")?.scrollTo({top: 0});
        return;
      }
      navigate(next);
    }
    function handleNavigation(event: Event) {
      const next = toolbarRoutes[(event as CustomEvent<number>).detail];
      if (next) openRoute(next);
    }
    function handleKey(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      const next = key === "f" ? "search" : key === "," ? "settings" :
        /^[1-6]$/.test(key) ? toolbarRoutes[Number(key)-1] : undefined;
      if (!next || (session?.hosted && next === "downloads")) return;
      event.preventDefault();
      openRoute(next);
    }
    window.addEventListener("ani-navigate", handleNavigation);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("ani-navigate", handleNavigation);
      window.removeEventListener("keydown", handleKey);
    };
  }, [route, session, !!player, bootstrapping]);

  useEffect(() => {
    document.querySelector(".app-shell")?.scrollTo({top: 0});
  }, [route]);

  if (bootstrapping) {
    return <BootSplash />;
  }

  if (!session) {
    return <LoginScreen error={authError ?? error?.message ?? null} onLogin={signIn} />;
  }

  return (
    <div className={`app-shell route-${route} ${session.hosted ? "edition-web" : "edition-desktop"}`}>
      {!player && !reading && <AppNavigation
        route={route}
        hosted={session.hosted}
        downloadCount={downloads.length}
        onNavigate={navigate}
      />}

      <main>
        {error && (
          <ErrorNotice
            error={error}
            onDismiss={() => setError(null)}
            onRetry={error.retryable ? () => void bootstrap() : undefined}
          />
        )}

        {/* Native navigation must not wait for WebKit to finish an exit animation. */}
        {route === "home" && (
          <div key="home">
            <HomeDashboard
              onOpenSearch={openSearch}
              continueItems={continueWatching.slice(0, 8)}
              continueTotal={continueWatching.length}
              discovery={discovery}
              savedAnime={savedAnime.slice(0, 10)}
              onOpenCatalog={openCatalogSearch}
              onOpenAnime={(anime) => void openAnime(anime)}
              onShowCatalog={() => navigate("catalog")}
              onResumeHistory={(item) => void openHistoryItem(item)}
              onShowHistory={continueWatching.length ? () => navigate("continue") : undefined}
              onShowMyList={() => navigate("my-list")}
              session={session}
              onShowAdmin={session.hosted && session.role === "admin" ? () => navigate("admin") : undefined}
              onSignOut={session.hosted ? () => void signOut() : undefined}
              myList={myList}
              onToggleFavorite={toggleMyList}
              onRemoveHistory={(item) => void removeHistoryItem(item)}
            />
          </div>
        )}

        {route==="manga" && <MangaLibrary onReading={setReading} initialSource={mangaFeed} onSources={()=>navigate("sources")}/>}
        {route==="sources" && <SourceList sources={sources} onManga={feed=>navigate("manga",feed)}
          onVideo={(video,save)=>void openLibraryVideo(video,save)}
          onSearch={(source,group)=>{
            setLanguageGroup(group);
            setCatalogSelection(null);setQuery("");selectSource(source);setAllSources(false);navigate("search");
          }}/>}
        {route === "continue" && (
          <HistoryPage
            key="continue"
            items={continueWatching}
            onOpen={(item) => void openHistoryItem(item)}
            onRemove={(item) => void removeHistoryItem(item)}
            onBack={goBack}
            myList={myList}
            onToggleFavorite={(item) => toggleMyList(historyToAnime(item, myList))}
          />
        )}

        {route === "my-list" && (
          <MyListPage
            key="my-list"
            items={savedAnime}
            onOpen={(anime) => void openAnime(anime)}
            onRemove={(anime) => void removeFromMyList(anime)}
            onBack={goBack}
          />
        )}

        {route === "downloads" && (
          <DownloadsPage
            key="downloads"
            downloads={downloads}
            activeDownloads={episodeDownloads}
            onBack={goBack}
            onOpen={(id) => void openDownloadedFile(id)}
            onReveal={(id) => void revealDownloadedFile(id)}
            onDelete={(id) => void deleteDownloadedFile(id)}
            onRefresh={() => void refreshDownloads()}
          />
        )}

        {route === "admin" && session.hosted && session.role === "admin" && (
          <AdminPage key="admin" currentUser={session} onBack={goBack} />
        )}

        {route === "settings" && (
          <SettingsPage
            key="settings"
            theme={theme}
            appScale={appScale}
            appFont={appFont}
            onBack={goBack}
            onThemeChange={setTheme}
            onScaleChange={setAppScale}
            onFontChange={setAppFont}
          />
        )}

        {route === "catalog" && (
          <CatalogPage
            key="catalog"
            genres={discovery?.genres ?? []}
            onBack={goBack}
            onOpen={openCatalogSearch}
          />
        )}

        {route === "search" && (
          <SearchStage
            key="search"
            query={query}
            results={catalogResults}
            providerResults={providerResults}
            catalogError={catalogSearchError}
            loading={loading}
            sources={sources}
            languageGroup={languageGroup}
            availability={availability}
            selectedSource={selectedSource}
            selectedCatalog={catalogSelection}
            selectedAnime={searchSelection}
            allSources={allSources}
            onQueryChange={(value) => {
              setCatalogSelection(null);
              setQuery(value);
            }}
            onSearch={() => void searchCatalog()}
            onLanguageChange={selectSearchLanguage}
            onProviderSourceSelect={selectProviderSource}
            onOpenProviderAccess={(source) => void openProviderAccess(source)}
            onCompleteProviderVerification={(source) => void completeProviderVerification(source)}
            providerAccessPending={providerAccessPending}
            onSelectProviderResult={selectProviderResult}
            onSelectCatalog={selectCatalogResult}
            onOpenAnime={(anime) => void openAnime(anime)}
            onDownload={(anime) => void openAnime(anime)}
            onToggleMyList={(anime) => void toggleMyList(anime)}
            onBack={goBack}
            myList={myList}
          />
        )}

        {route === "detail" && selectedAnime && (
          <DetailPage
            key={animeKey(selectedAnime.provider, selectedAnime.id)}
            anime={selectedAnime}
            episodes={episodes}
            loading={loadingEpisodes}
            isFavorite={selectedAnimeIsFavorite}
            resumeHistory={resumeHistory}
            onBack={goBack}
            onToggleMyList={() => void toggleMyList(selectedAnime)}
            onPlay={(episode, startTime) => void playEpisode(selectedAnime, episode, startTime)}
            onDownload={(episode) => void downloadEpisode(selectedAnime, episode)}
            downloadStates={episodeDownloads}
          />
        )}
      </main>

      <AnimatePresence>
        {appUpdate.status !== "idle" && appUpdate.status !== "checking" && (
          <UpdatePrompt
            key="update-prompt"
            state={appUpdate}
            onInstall={() => void installUpdate()}
            onDismiss={() => setAppUpdate({ status: "idle" })}
          />
        )}
        {pending && !player && <button className="playback-status" onClick={cancelPlayback} aria-label="Cancel playback">
          <Loader2 size={18} className="spin" />{pending}<X size={16} />
        </button>}
        {player && (
          <VideoPlayer
            key={player.playback.sessionId}
            language={languageGroup}
            pending={pending}
            onSwitch={(position) => playEpisode(player.anime, player.episode, position, true)}
            context={player}
            onClose={() => {
              cancelPlayback();
              setPlayer(null);
              void refreshShelfData();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function AppNavigation({
  route,
  hosted,
  downloadCount,
  onNavigate,
}: {
  route: Route;
  hosted: boolean;
  downloadCount: number;
  onNavigate: (route: Route) => void;
}) {
  const items: Array<{ route: Route; label: string; icon: ReactNode; badge?: number }> = [
    { route: "home", label: "Home", icon: <House size={17} /> },
    { route: "catalog", label: "Browse", icon: <LayoutGrid size={17} /> },
    { route: "my-list", label: "My List", icon: <Bookmark size={17} /> },
    ...(!hosted ? [{ route: "downloads" as Route, label: "Downloads", icon: <Download size={17} />, badge: downloadCount }] : []),
    { route:"manga",label:"Manga",icon:<BookOpen size={17}/> },
    { route:"sources",label:"Sources",icon:<Layers size={17}/> },
    { route: "search", label: "Search", icon: <Search size={19} /> },
    { route: "settings", label: "Settings", icon: <Settings2 size={19} /> },
  ];
  return (
    <nav className="app-navigation" aria-label="Primary navigation" data-tauri-drag-region="">
      <button className="app-navigation-brand" onClick={() => onNavigate("home")} aria-label="ani-desk home">
        <Clapperboard size={24} strokeWidth={2.3} /><span>ani-desk</span>
      </button>
      <div className="app-navigation-items">
        {items.map((item) => (
          <button key={item.route} className={route === item.route ? "active" : ""}
            aria-label={item.label} title={item.label}
            aria-current={route === item.route ? "page" : undefined}
            onClick={() => onNavigate(item.route)}>
            {item.icon}<span>{item.label}</span>
            {item.badge ? <b>{item.badge}</b> : null}
          </button>
        ))}
      </div>
    </nav>
  );
}

function SettingsPage({
  theme,
  appScale,
  appFont,
  onBack,
  onThemeChange,
  onScaleChange,
  onFontChange,
}: {
  theme: AppTheme;
  appScale: AppScale;
  appFont: AppFont;
  onBack: () => void;
  onThemeChange: (theme: AppTheme) => void;
  onScaleChange: (scale: AppScale) => void;
  onFontChange: (font: AppFont) => void;
}) {
  const themes: Array<{ id: AppTheme; name: string; description: string }> = [
    { id: "obsidian", name: "Graphite", description: "Soft charcoal with cool highlights." },
    { id: "oled", name: "OLED Theatre", description: "Deeper surfaces for dark rooms and phones." },
    { id: "system", name: "Device Contrast", description: "Follows the device contrast preference." },
  ];
  const scales: Array<{ id: AppScale; name: string; description: string }> = [
    { id: "compact", name: "Compact", description: "More titles and controls on a 16-inch display." },
    { id: "comfortable", name: "Comfortable", description: "Balanced spacing for everyday viewing." },
    { id: "large", name: "Large", description: "Larger text and touch targets for shared screens." },
  ];
  const fonts: Array<{ id: AppFont; name: string; description: string }> = [
    { id: "manrope", name: "Manrope", description: "Modern interface face with Vietnamese support." },
    { id: "noto", name: "Noto Sans", description: "Highly legible Vietnamese and multilingual text." },
    { id: "system", name: "System", description: "Uses the native font on macOS, iPhone, or browser." },
  ];

  return (
    <section className="settings-page">
      <header className="settings-header">
        <IconButton label="Back" onClick={onBack}><ArrowLeft size={21} /></IconButton>
        <div>
          <p>Appearance</p>
          <h1>Settings</h1>
          <span>Customize how ani-desk looks on this device.</span>
        </div>
      </header>

      <div className="settings-edit-grid">
        <section className="settings-edit-card settings-theme-card">
          <div className="settings-section-heading">
            <div><h2>Theme</h2><p>Choose a background for your library.</p></div>
          </div>
          <div className="theme-options" role="radiogroup" aria-label="Application theme">
            {themes.map((option) => (
              <button key={option.id} role="radio" aria-checked={theme === option.id} aria-label={`${option.name}. ${option.description}`} title={option.description} className={theme === option.id ? "active" : ""} onClick={() => onThemeChange(option.id)}>
                <i className={`theme-swatch theme-swatch-${option.id}`} />
                <span><strong>{option.name}</strong><small>{option.description}</small></span>
                {theme === option.id ? <Check size={17} /> : null}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-edit-card">
          <div className="settings-section-heading">
            <div><h2>Interface size</h2><p>Balance information density with comfortable touch targets.</p></div>
          </div>
          <div className="appearance-options" role="radiogroup" aria-label="Interface size">
            {scales.map((option) => (
              <button key={option.id} role="radio" aria-checked={appScale === option.id} className={appScale === option.id ? "active" : ""} onClick={() => onScaleChange(option.id)}>
                <span><strong>{option.name}</strong><small>{option.description}</small></span>
                {appScale === option.id ? <Check size={17} /> : null}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-edit-card">
          <div className="settings-section-heading">
            <div><h2>Reading font</h2><p>All choices support Vietnamese titles and interface text.</p></div>
          </div>
          <div className="appearance-options" role="radiogroup" aria-label="Reading font">
            {fonts.map((option) => (
              <button key={option.id} role="radio" aria-checked={appFont === option.id} className={appFont === option.id ? "active" : ""} onClick={() => onFontChange(option.id)}>
                <span><strong>{option.name}</strong><small>{option.description}</small></span>
                {appFont === option.id ? <Check size={17} /> : null}
              </button>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}

function LoginScreen({
  error,
  onLogin,
}: {
  error: string | null;
  onLogin: (username: string, password: string) => Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  return (
    <main className="login-screen">
      <div className="login-ambient" />
      <section className="login-showcase" aria-label="ani-desk family theatre">
        <div className="login-showcase-brand">
          <img src={LOGO_SRC} alt="" />
          <span>ani-desk</span>
        </div>
        <div className="login-showcase-copy">
          <p>Private family theatre</p>
          <h1>Pick a source.<br />Keep your place.</h1>
          <span>One watchlist for your family, with provider-specific search and episode progress on every signed-in device.</span>
        </div>
        <dl className="login-showcase-facts">
          <div><dt>Catalogs</dt><dd>Provider-first</dd></div>
          <div><dt>Access</dt><dd>Family accounts</dd></div>
          <div><dt>Playback</dt><dd>Desktop + web</dd></div>
        </dl>
      </section>
      <motion.section
        className="login-card"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.22 }}
      >
        <div className="login-brand">
          <img src={LOGO_SRC} alt="ani-desk" />
          <div><span>ani-desk</span><small>Signed-in family access</small></div>
        </div>
        <div className="login-copy">
          <p className="eyebrow">Private watch space</p>
          <h2>Sign in</h2>
          <p>Use the account created by your family administrator.</p>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!username.trim() || !password || submitting) return;
            setSubmitting(true);
            void onLogin(username.trim(), password).finally(() => setSubmitting(false));
          }}
        >
          <label>
            <span>Username</span>
            <input autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(event) => setUsername(event.target.value)} autoFocus />
          </label>
          <label>
            <span>Password</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          {error && <p className="login-error"><AlertTriangle size={16} /> {error}</p>}
          <button className="primary" disabled={submitting || !username.trim() || !password}>
            {submitting ? <Loader2 className="spin" size={18} /> : <ChevronRight size={18} />}
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <small className="login-footnote">Accounts are created by your ani-desk administrator.</small>
      </motion.section>
    </main>
  );
}

function BootSplash() {
  return (
    <div className="boot-screen">
      <motion.div
        className="boot-brand"
        initial={{ opacity: 0, scale: 0.9, rotate: -2 }}
        animate={{ opacity: 1, scale: [0.9, 1.03, 1], rotate: 0 }}
        transition={{ duration: 1.1, ease: "easeOut" }}
      ><Clapperboard size={46} />ani-desk</motion.div>
      <motion.div
        className="boot-progress"
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ duration: 1.4, ease: "easeInOut", repeat: Infinity, repeatType: "reverse" }}
      />
    </div>
  );
}

function ErrorNotice({
  error,
  onDismiss,
  onRetry,
}: {
  error: AppError;
  onDismiss: () => void;
  onRetry?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <motion.aside
      className="error-notice"
      initial={{ opacity: 0, y: -12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      role="alert"
    >
      <AlertTriangle size={19} />
      <div className="error-notice-copy">
        <strong>{error.code}</strong>
        <span>{error.message}</span>
        {expanded && (
          <dl>
            <div><dt>Operation</dt><dd>{error.operation}</dd></div>
            {error.provider && <div><dt>Provider</dt><dd>{error.provider}</dd></div>}
            <div><dt>Correlation</dt><dd>{error.correlationId}</dd></div>
            {error.technical && <div><dt>Details</dt><dd>{error.technical}</dd></div>}
          </dl>
        )}
      </div>
      <div className="error-notice-actions">
        <button onClick={() => setExpanded((value) => !value)}>{expanded ? "Less" : "Details"}</button>
        <IconButton label="Copy error details" onClick={() => void navigator.clipboard?.writeText(JSON.stringify(error, null, 2))}>
          <Copy size={17} />
        </IconButton>
        {onRetry && <button className="primary" onClick={onRetry}>Retry</button>}
        <IconButton label="Dismiss error" onClick={onDismiss}><X size={17} /></IconButton>
      </div>
    </motion.aside>
  );
}

function UpdatePrompt({
  state,
  onInstall,
  onDismiss,
}: {
  state: AppUpdateState;
  onInstall: () => void;
  onDismiss: () => void;
}) {
  const installing = state.status === "downloading" || state.status === "ready";
  const isError = state.status === "error";

  return (
    <motion.aside
      className={`update-prompt update-prompt-${state.status}`}
      initial={{ opacity: 0, y: -18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -12, scale: 0.98 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      role="status"
      aria-live="polite"
    >
      <div className="update-prompt-icon">
        {state.status === "downloading" ? <Loader2 className="spin" size={20} /> : <Check size={20} />}
      </div>
      <div className="update-prompt-copy">
        <strong>{isError ? "Update could not finish" : state.status === "ready" ? "Update installed" : `ani-desk ${state.version} is available`}</strong>
        <span>
          {state.message ||
            (state.notes
              ? state.notes
              : state.currentVersion
                ? `You are running ${state.currentVersion}.`
                : "A signed update is ready to install.")}
        </span>
        {state.status === "downloading" && (
          <div className="update-progress" aria-label="Update download progress">
            <i style={{ width: `${state.progress ?? 8}%` }} />
          </div>
        )}
      </div>
      <div className="update-prompt-actions">
        {state.status === "available" && (
          <button className="primary" onClick={onInstall}>
            <ChevronRight size={17} />
            Update
          </button>
        )}
        <button onClick={onDismiss} disabled={installing}>
          {isError ? "Dismiss" : "Later"}
        </button>
      </div>
    </motion.aside>
  );
}

function HomeDashboard({
  onOpenSearch,
  continueItems,
  continueTotal,
  discovery,
  savedAnime,
  onOpenCatalog,
  onOpenAnime,
  onShowCatalog,
  onResumeHistory,
  onShowHistory,
  onShowMyList,
  session,
  onShowAdmin,
  onSignOut,
  myList,
  onToggleFavorite,
  onRemoveHistory,
}: {
  onOpenSearch: () => void;
  continueItems: WatchHistory[];
  continueTotal: number;
  discovery: DiscoveryCatalog | null;
  savedAnime: Anime[];
  onOpenCatalog: (anime: CatalogAnime) => void;
  onOpenAnime: (anime: Anime) => void;
  onShowCatalog: () => void;
  onResumeHistory: (item: WatchHistory) => void;
  onShowHistory?: () => void;
  onShowMyList: () => void;
  session: SessionUser;
  onShowAdmin?: () => void;
  onSignOut?: () => void;
  myList: Favorite[];
  onToggleFavorite: (anime: Anime) => void;
  onRemoveHistory: (item: WatchHistory) => void;
}) {
  const shouldReduceMotion = useReducedMotion();
  const [featureIndex, setFeatureIndex] = useState(0);
  const [featurePaused, setFeaturePaused] = useState(false);
  const [featureInteracting, setFeatureInteracting] = useState(false);
  const [documentVisible, setDocumentVisible] = useState(!document.hidden);
  const featureSlides = useMemo<HomeFeatureSlide[]>(() => {
    const trending = discovery?.trending ?? [];
    const banners = trending.filter(item => item.bannerUrl);
    return (banners.length ? banners : trending).slice(0, 6).map((item) => ({
      id: `trending:${item.catalogId}`,
      title: item.title,
      image: item.bannerUrl || item.coverUrl || LOGO_SRC,
      description: plainDescription(item.description).split(/\s*\(Source:/)[0],
      catalog: item,
    }));
  }, [discovery?.trending]);
  const featured = featureSlides[featureIndex] ?? featureSlides[0] ?? {
    id: "ani-desk",
    title: "ani-desk",
    image: "",
    description: "",
  };

  useEffect(() => {
    setFeatureIndex((current) => Math.min(current, Math.max(0, featureSlides.length - 1)));
  }, [featureSlides.length]);

  useEffect(() => {
    const handleVisibility = () => setDocumentVisible(!document.hidden);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  useEffect(() => {
    if (shouldReduceMotion || featurePaused || featureInteracting || !documentVisible || featureSlides.length < 2) return undefined;
    const interval = window.setInterval(() => {
      setFeatureIndex((current) => (current + 1) % featureSlides.length);
    }, 9500);
    return () => window.clearInterval(interval);
  }, [shouldReduceMotion, featurePaused, featureInteracting, documentVisible, featureSlides.length]);

  const current = featured.catalog;
  const saved = current ? myList.find((item) => item.catalogId === current.catalogId) : undefined;
  const metadata = [current?.seasonYear, current?.format?.replace("_", " "),
    current?.totalEpisodes && current.totalEpisodes > 1 ? `${current.totalEpisodes} episodes` : null,
    ...(current?.genres.slice(0, 2) ?? [])].filter(Boolean);
  function showPreviousFeature() {
    setFeatureIndex((current) => (current - 1 + featureSlides.length) % featureSlides.length);
  }

  function showNextFeature() {
    setFeatureIndex((current) => (current + 1) % featureSlides.length);
  }

  return (
    <section className="home-dashboard">
      <motion.div
        className="home-command-center"
        initial="hidden"
        animate="show"
        onMouseEnter={() => setFeatureInteracting(true)}
        onMouseLeave={() => setFeatureInteracting(false)}
        onFocusCapture={() => setFeatureInteracting(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFeatureInteracting(false);
        }}
        variants={{
          hidden: { opacity: 0 },
          show: {
            opacity: 1,
            transition: shouldReduceMotion
              ? { duration: 0.15 }
              : { duration: 0.3, ease: "easeOut", staggerChildren: 0.055 },
          },
        }}
      >
        <AnimatePresence initial={false}>
          <motion.div
            key={featured.id}
            className="home-feature-art"
            style={featured.image ? { backgroundImage: `url(${featured.image})` } : undefined}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldReduceMotion ? 0.15 : 0.42, ease: [0.16, 1, 0.3, 1] }}
            aria-hidden="true"
          />
        </AnimatePresence>
        <div className="home-feature-veil" aria-hidden="true" />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`copy:${featured.id}`}
            className="home-feature-copy"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldReduceMotion ? 0.15 : 0.28 }}
          >
            {current ? (
              <>
                <p className="home-feature-context"><span /> Featured</p>
                <h1 className={current.title.length > 34 ? "long-title" : undefined}>{current.title}</h1>
                <div className="feature-meta">
                  {metadata.map((value) => <span key={value}>{value}</span>)}
                </div>
                {featured.description && <p className="home-feature-description">{featured.description}</p>}
                <div className="home-feature-actions">
                  <button className="primary" onClick={() => onOpenCatalog(current)}>
                    <Play size={17} fill="currentColor" /> Watch options
                  </button>
                  <button className="glass-action" aria-pressed={!!saved}
                    title={saved ? "Remove from My List" : "Add to My List"}
                    aria-label={saved ? "Remove from My List" : "Add to My List"}
                    onClick={() => onToggleFavorite(saved ? favoriteToAnime(saved) : {
                      id: String(current.catalogId), catalogId: current.catalogId, provider: "Catalog",
                      title: current.title, coverUrl: current.coverUrl, bannerUrl: current.bannerUrl,
                      totalEpisodes: current.totalEpisodes, synopsis: current.description, language: "Catalog", isFavorite: false,
                    })}>
                    {saved ? <Check size={21} /> : <Plus size={21} />}
                  </button>
                </div>
              </>
            ) : (
              <><h1>ani-desk</h1><button className="primary" onClick={onOpenSearch}><Search size={18} /> Search</button></>
            )}
          </motion.div>
        </AnimatePresence>
        {session.hosted && (
          <div className="hosted-controls">
            {onShowAdmin && <button onClick={onShowAdmin}><ShieldCheck size={16} /> Users</button>}
            {onSignOut && <button onClick={onSignOut}><LogOut size={16} /> Sign out {session.username}</button>}
          </div>
        )}
        {featureSlides.length > 1 ? (
          <div className="home-feature-controls" aria-label="Featured title controls">
            <button onClick={showPreviousFeature} aria-label="Previous featured title"><ChevronLeft size={17} /></button>
            {!shouldReduceMotion && (
              <button onClick={() => setFeaturePaused((paused) => !paused)} aria-label={featurePaused ? "Play featured titles" : "Pause featured titles"}>
                {featurePaused ? <Play size={16} /> : <Pause size={16} />}
              </button>
            )}
            <button onClick={showNextFeature} aria-label="Next featured title"><ChevronRight size={17} /></button>
            <div className="home-feature-dots" role="group" aria-label="Choose featured title">
              {featureSlides.map((slide, index) => (
                <button
                  key={slide.id}
                  className={featureIndex === index ? "active" : ""}
                  onClick={() => setFeatureIndex(index)}
                  aria-label={`Show ${slide.title}`}
                  aria-current={featureIndex === index ? "true" : undefined}
                />
              ))}
            </div>
          </div>
        ) : null}
      </motion.div>

      <div className="dashboard-shelves">
        {continueItems.length > 0 && <ContinueWatchingRow
          items={continueItems}
          total={continueTotal}
          onOpen={onResumeHistory}
          onShowMore={onShowHistory}
          myList={myList}
          onToggleFavorite={(item) => onToggleFavorite(historyToAnime(item, myList))}
          onRemove={onRemoveHistory}
        />}
        <CatalogRow
          title="Trending Now"
          items={discovery?.trending ?? []}
          loading={!discovery}
          onOpen={onOpenCatalog}
          onShowMore={onShowCatalog}
        />
        {!!discovery?.popularThisSeason.length && <CatalogRow
          title="Popular This Season" items={discovery.popularThisSeason} onOpen={onOpenCatalog} />}
        {savedAnime.length > 0 && <AnimeRow
          title="My List"
          items={savedAnime}
          onOpen={onOpenAnime}
          onShowMore={onShowMyList}
          myList={myList}
          onToggleFavorite={onToggleFavorite}
          onRemove={onToggleFavorite}
          emptyTitle="Your list is empty"
          emptySubtitle="Search and add titles to keep them here."
        />}
      </div>
    </section>
  );
}

function CatalogRow({
  title,
  items,
  loading,
  onOpen,
  controls,
  onShowMore,
  emptyTitle,
  emptySubtitle,
}: {
  title: string;
  items: CatalogAnime[];
  loading?: boolean;
  onOpen: (anime: CatalogAnime) => void;
  controls?: ReactNode;
  onShowMore?: () => void;
  emptyTitle?: string;
  emptySubtitle?: string;
}) {
  return (
    <motion.section className="content-row catalog-row" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
      <div className="row-heading"><h2>{title}</h2>{controls}{onShowMore && <button onClick={onShowMore}>See All <ChevronRight size={14} /></button>}</div>
      <div className={items.length || loading ? "card-row" : "card-row empty-row"}>
        {loading
          ? Array.from({ length: 9 }).map((_, index) => <div className="catalog-card skeleton" key={index} />)
          : items.length ? items.map((anime, index) => (
            <motion.button
              className="catalog-card"
              key={anime.catalogId}
              onClick={() => onOpen(anime)}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(index * 0.025, 0.15) }}
            >
              <img src={anime.coverUrl || LOGO_SRC} alt="" onError={showLogoFallback} />
              <span>{anime.title}</span>
              <small>{[anime.genres[0], anime.seasonYear].filter(Boolean).join(" · ")}</small>
            </motion.button>
          )) : <ShelfEmptyCard title={emptyTitle || "Nothing here yet"} subtitle={emptySubtitle || "Try another catalog filter."} />}
      </div>
    </motion.section>
  );
}

function ProviderChips({
  sources,
  selected,
  onSelect,
}: {
  sources: Source[];
  selected: Source | null;
  onSelect: (source: Source) => void;
}) {
  if (!sources.length) return <p className="source-empty">No providers enabled.</p>;

  return (
    <div className="provider-strip" aria-label="Search providers">
      {sources.map((source) => (
        <button
          key={source.name}
          className={selected?.name === source.name ? "provider-chip active" : "provider-chip"}
          onClick={() => onSelect(source)}
        >
          <strong>{source.name}</strong>
          <span>{source.language}</span>
        </button>
      ))}
    </div>
  );
}

function ContinueWatchingRow({
  items,
  total,
  onOpen,
  onShowMore,
  myList,
  onToggleFavorite,
  onRemove,
}: {
  items: WatchHistory[];
  total: number;
  onOpen: (item: WatchHistory) => void;
  onShowMore?: () => void;
  myList: Favorite[];
  onToggleFavorite: (item: WatchHistory) => void;
  onRemove: (item: WatchHistory) => void;
}) {
  return (
    <motion.section className="content-row" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24 }}>
      <RowHeading title="Continue Watching" total={total} onShowMore={onShowMore} />
      <div className={items.length ? "card-row" : "card-row empty-row"}>
        {items.length ? (
          items.map((item) => (
            <HistoryCard
              item={item}
              key={item.animeId}
              onOpen={onOpen}
              isFavorite={myList.some((fav) => fav.animeId === item.animeId)}
              onToggleFavorite={onToggleFavorite}
              onRemove={onRemove}
            />
          ))
        ) : (
          <ShelfEmptyCard title="Nothing to resume" subtitle="Start an episode and it will appear here." />
        )}
      </div>
    </motion.section>
  );
}

function AnimeRow({
  title,
  items,
  total,
  loading,
  onOpen,
  onShowMore,
  myList,
  onToggleFavorite,
  onRemove,
  emptyTitle = "Nothing here yet",
  emptySubtitle = "Search anime and add a title.",
}: {
  title: string;
  items: Anime[];
  total?: number;
  loading?: boolean;
  onOpen: (anime: Anime) => void;
  onShowMore?: () => void;
  myList: Favorite[];
  onToggleFavorite: (anime: Anime) => void;
  onRemove?: (anime: Anime) => void;
  emptyTitle?: string;
  emptySubtitle?: string;
}) {
  return (
    <motion.section className="content-row" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, delay: 0.04 }}>
      <RowHeading title={title} total={total ?? items.length} onShowMore={onShowMore} />
      <div className={loading || items.length ? "card-row" : "card-row empty-row"}>
        {loading
          ? Array.from({ length: 8 }).map((_, index) => <div className="poster-card skeleton" key={index} />)
          : items.length
            ? items.map((anime) => (
              <AnimeCard
                anime={anime}
                key={`${anime.provider}:${anime.id}`}
                onOpen={onOpen}
                isFavorite={myList.some((fav) => fav.animeId === animeKey(anime.provider, anime.id))}
                onToggleFavorite={onToggleFavorite}
                onRemove={onRemove}
              />
            ))
            : <ShelfEmptyCard title={emptyTitle} subtitle={emptySubtitle} />}
      </div>
    </motion.section>
  );
}

function ShelfEmptyCard({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="shelf-empty-card">
      <img src={LOGO_SRC} alt="" />
      <div>
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </div>
    </div>
  );
}

function RowHeading({ title, total, onShowMore }: { title: string; total?: number; onShowMore?: () => void }) {
  return (
    <div className="row-heading">
      <h2>{title}</h2>
      {onShowMore && (
        <button onClick={onShowMore}>
          Show More{total ? ` (${total})` : ""}
          <ChevronRight size={17} />
        </button>
      )}
    </div>
  );
}

function CatalogPage({
  genres,
  onBack,
  onOpen,
}: {
  genres: string[];
  onBack: () => void;
  onOpen: (anime: CatalogAnime) => void;
}) {
  const [filters, setFilters] = useState<CatalogFilters>({});
  const [sort, setSort] = useState("personalMatch");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<CatalogAnime[]>([]);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const currentYear = new Date().getFullYear();
  const networkSort = sort === "personalMatch" ? "trending" : sort;
  const visibleItems = useMemo(() => {
    if (sort !== "personalMatch") return items;
    return [...items].sort((left, right) =>
      (right.personalMatch ?? right.score ?? 0) - (left.personalMatch ?? left.score ?? 0),
    );
  }, [items, sort]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api.getCatalog(filters, networkSort, page)
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setHasNextPage(result.hasNextPage);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [filters.genre, filters.season, filters.year, filters.format, filters.status, networkSort, page]);

  function updateFilter<K extends keyof CatalogFilters>(key: K, value: CatalogFilters[K]) {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: value || undefined }));
  }

  return (
    <section className="catalog-browser">
      <header className="catalog-browser-header">
        <IconButton label="Back" onClick={onBack}><ArrowLeft size={21} /></IconButton>
        <div><h1>Browse</h1></div>
      </header>
      <div className="catalog-filter-bar">
        <label className="catalog-sort-control"><span>Order</span><select value={sort} onChange={(event) => { setPage(1); setSort(event.target.value); }} aria-label="Sort catalog">
          <option value="personalMatch">Personal Match</option>
          <option value="trending">Trending</option>
          <option value="popularity">Popularity</option>
          <option value="score">AniList Score</option>
          <option value="newest">Newest</option>
          <option value="title">Title</option>
        </select></label>
        <label><span>Genre</span><select value={filters.genre || ""} onChange={(event) => updateFilter("genre", event.target.value)} aria-label="Genre">
          <option value="">All genres</option>
          {genres.map((genre) => <option value={genre} key={genre}>{genre}</option>)}
        </select></label>
        <label><span>Season</span><select value={filters.season || ""} onChange={(event) => updateFilter("season", event.target.value)} aria-label="Season">
          <option value="">All seasons</option><option value="WINTER">Winter</option><option value="SPRING">Spring</option><option value="SUMMER">Summer</option><option value="FALL">Fall</option>
        </select></label>
        <label><span>Year</span><select value={filters.year || ""} onChange={(event) => updateFilter("year", event.target.value ? Number(event.target.value) : null)} aria-label="Year">
          <option value="">All years</option>
          {Array.from({ length: 15 }, (_, index) => currentYear - index).map((year) => <option value={year} key={year}>{year}</option>)}
        </select></label>
        <label><span>Format</span><select value={filters.format || ""} onChange={(event) => updateFilter("format", event.target.value)} aria-label="Format">
          <option value="">All formats</option><option value="TV">TV</option><option value="MOVIE">Movie</option><option value="OVA">OVA</option><option value="ONA">ONA</option><option value="TV_SHORT">Short</option>
        </select></label>
        <label><span>Status</span><select value={filters.status || ""} onChange={(event) => updateFilter("status", event.target.value)} aria-label="Status">
          <option value="">All statuses</option><option value="RELEASING">Releasing</option><option value="FINISHED">Finished</option><option value="NOT_YET_RELEASED">Upcoming</option>
        </select></label>
      </div>
      <div className="catalog-grid" aria-busy={loading}>
        {loading
          ? Array.from({ length: 12 }, (_, index) => <div className="catalog-card skeleton" key={index} />)
          : visibleItems.map((anime) => (
            <button className="catalog-card" key={anime.catalogId} onClick={() => onOpen(anime)}>
              <img src={anime.coverUrl || LOGO_SRC} alt="" onError={showLogoFallback} />
              <span>{anime.title}</span>
              <small>{[anime.genres[0], anime.seasonYear].filter(Boolean).join(" · ")}</small>
            </button>
          ))}
      </div>
      <footer className="catalog-pagination">
        <button disabled={page === 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button>
        <span>Page {page}</span>
        <button disabled={!hasNextPage || loading} onClick={() => setPage((value) => value + 1)}>Next</button>
      </footer>
    </section>
  );
}

function HistoryPage({
  items,
  onOpen,
  onRemove,
  onBack,
  myList,
  onToggleFavorite,
}: {
  items: WatchHistory[];
  onOpen: (item: WatchHistory) => void;
  onRemove: (item: WatchHistory) => void;
  onBack: () => void;
  myList: Favorite[];
  onToggleFavorite: (item: WatchHistory) => void;
}) {
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<ShelfSort>("recent");
  const normalized = filter.trim().toLowerCase();
  const filtered = useMemo(() => {
    const next = items.filter((item) =>
      `${item.title} ${item.provider} ${item.episodeTitle ?? ""}`.toLowerCase().includes(normalized),
    );
    next.sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title);
      if (sort === "provider") return a.provider.localeCompare(b.provider) || a.title.localeCompare(b.title);
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });
    return next;
  }, [items, normalized, sort]);

  return (
    <ShelfPageShell
      title="Continue Watching"
      count={items.length}
      filter={filter}
      sort={sort}
      empty="Nothing to resume yet."
      onBack={onBack}
      onFilterChange={setFilter}
      onSortChange={setSort}
      className="history-page"
    >
      {filtered.map((item) => (
        <HistoryCard
          item={item}
          key={item.animeId}
          onOpen={onOpen}
          onRemove={onRemove}
          isFavorite={myList.some((fav) => fav.animeId === item.animeId)}
          onToggleFavorite={onToggleFavorite}
        />
      ))}
      {!filtered.length && <EmptyPanel title={items.length ? "No matches" : "ani-desk"} compact />}
    </ShelfPageShell>
  );
}

function MyListPage({
  items,
  onOpen,
  onRemove,
  onBack,
}: {
  items: Anime[];
  onOpen: (anime: Anime) => void;
  onRemove: (anime: Anime) => void;
  onBack: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<ShelfSort>("recent");
  const normalized = filter.trim().toLowerCase();
  const filtered = useMemo(() => {
    const next = items.filter((item) =>
      `${item.title} ${item.provider} ${item.language}`.toLowerCase().includes(normalized),
    );
    next.sort((a, b) => {
      if (sort === "provider") return a.provider.localeCompare(b.provider) || a.title.localeCompare(b.title);
      if (sort === "title") return a.title.localeCompare(b.title);
      return 0;
    });
    return next;
  }, [items, normalized, sort]);

  return (
    <ShelfPageShell
      title="My List"
      count={items.length}
      filter={filter}
      sort={sort}
      empty="Save a show to see it here."
      onBack={onBack}
      onFilterChange={setFilter}
      onSortChange={setSort}
    >
      {filtered.map((anime) => (
        <AnimeCard
          anime={anime}
          key={`${anime.provider}:${anime.id}`}
          onOpen={onOpen}
          onRemove={onRemove}
          isFavorite={true}
          onToggleFavorite={onRemove}
        />
      ))}
      {!filtered.length && <EmptyPanel title={items.length ? "No matches" : "ani-desk"} compact />}
    </ShelfPageShell>
  );
}

function DownloadsPage({
  downloads,
  activeDownloads,
  onBack,
  onOpen,
  onReveal,
  onDelete,
  onRefresh,
}: {
  downloads: DownloadRecord[];
  activeDownloads: Record<string, EpisodeDownloadState>;
  onBack: () => void;
  onOpen: (id: string) => void;
  onReveal: (id: string) => void;
  onDelete: (id: string) => void;
  onRefresh: () => void;
}) {
  const [deleteConfirmation, setDeleteConfirmation] = useState<string | null>(null);
  const active = Object.entries(activeDownloads)
    .filter(([, item]) => item.status !== "complete")
    .map(([key, item]) => ({ key, ...item }));
  const totalBytes = downloads.reduce((total, item) => total + item.bytesDownloaded, 0);
  const availableCount = downloads.filter((item) => item.fileExists).length;

  return (
    <section className="downloads-page">
      <header className="downloads-header">
        <IconButton label="Back" onClick={onBack}>
          <ArrowLeft size={21} />
        </IconButton>
        <div>
          <p className="eyebrow">Offline library</p>
          <h1>Downloads</h1>
          <p>Episodes saved on this device, ready without opening a provider again.</p>
        </div>
        <button className="downloads-refresh" onClick={onRefresh}>
          <HardDrive size={17} /> Refresh library
        </button>
      </header>

      <section className="download-overview">
        <dl className="download-overview-stats">
          <div><dt>Available</dt><dd>{availableCount}</dd></div>
          <div><dt>Storage</dt><dd>{formatBytes(totalBytes)}</dd></div>
          <div><dt>Transfers</dt><dd>{active.length || "Quiet"}</dd></div>
        </dl>
        {downloads.length !== availableCount ? <p className="download-missing-note">{downloads.length - availableCount} local file{downloads.length - availableCount === 1 ? " is" : "s are"} missing.</p> : null}
      </section>

      {active.length > 0 && (
        <section className="download-section">
          <div className="download-section-heading">
            <div><p className="eyebrow">Transfer center</p><h2>In progress</h2></div>
            <span>{active.length}</span>
          </div>
          <div className="download-active-list">
            {active.map((item) => (
              <article className={`download-active-card ${item.status}`} key={item.key}>
                <div className="download-cover">
                  <img src={item.coverUrl || LOGO_SRC} alt="" onError={showLogoFallback} />
                  {item.status === "error" ? <AlertTriangle size={20} /> : <Download size={20} />}
                </div>
                <div className="download-copy">
                  <span>{item.provider || "ani-desk"}</span>
                  <strong>{item.animeTitle || "Preparing episode"}</strong>
                  <small>{episodeLabel(item.episodeNumber ?? 0, item.episodeTitle)}</small>
                  <div className="download-progress-track"><i style={{ width: `${item.progress}%` }} /></div>
                  <p>{item.message || (item.status === "error" ? "Download needs attention" : "Downloading…")}</p>
                </div>
                <b>{Math.round(item.progress)}%</b>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="download-section completed-downloads">
        <div className="download-section-heading">
          <div><p className="eyebrow">Local episodes</p><h2>Completed</h2></div>
          <span>{downloads.length}</span>
        </div>
        {downloads.length ? (
          <div className="download-library-list">
            {downloads.map((item) => (
              <motion.article layout className={item.fileExists ? "download-library-row" : "download-library-row missing"} key={item.id}>
                <img src={item.coverUrl || LOGO_SRC} alt="" onError={showLogoFallback} />
                <div className="download-library-copy">
                  <span>{item.provider} · {formatDownloadDate(item.completedAt)}</span>
                  <strong>{item.animeTitle}</strong>
                  <small>{episodeLabel(item.episodeNumber, item.episodeTitle)} · {formatBytes(item.bytesDownloaded)}</small>
                  {!item.fileExists && <em>File moved or removed outside ani-desk</em>}
                </div>
                <div className="download-library-actions">
                  <button className="primary" disabled={!item.fileExists} onClick={() => onOpen(item.id)}>
                    <Play size={16} fill="currentColor" /> Play
                  </button>
                  <button disabled={!item.fileExists} onClick={() => void api.openDownload(item.id).catch(() => onRefresh())} title="Open in your default video player">External</button>
                  <button disabled={!item.fileExists} onClick={() => onReveal(item.id)} title="Show in Finder or Explorer">
                    <FolderOpen size={17} /> <span>Show</span>
                  </button>
                  <button
                    className={deleteConfirmation === item.id ? "danger confirm" : "danger"}
                    onClick={() => {
                      if (deleteConfirmation === item.id) {
                        onDelete(item.id);
                        setDeleteConfirmation(null);
                      } else {
                        setDeleteConfirmation(item.id);
                      }
                    }}
                    title="Delete local file"
                  >
                    <Trash2 size={17} /> <span>{deleteConfirmation === item.id ? "Delete?" : "Delete"}</span>
                  </button>
                </div>
              </motion.article>
            ))}
          </div>
        ) : (
          <div className="downloads-empty">
            <div><Download size={28} /></div>
            <h3>No offline episodes yet</h3>
            <p>Open an anime and use its download button. Finished episodes will collect here automatically.</p>
          </div>
        )}
      </section>
    </section>
  );
}

function AdminPage({ currentUser, onBack }: { currentUser: SessionUser; onBack: () => void }) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("user");
  const [creating, setCreating] = useState(false);

  async function loadUsers() {
    setLoading(true);
    try {
      setUsers(await api.listUsers());
      setMessage(null);
    } catch (err) {
      setMessage(toAppError(err, "admin-users").message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadUsers(); }, []);

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setMessage(null);
    try {
      await api.createUser({ username: username.trim(), password, role });
      setUsername("");
      setPassword("");
      setRole("user");
      await loadUsers();
    } catch (err) {
      setMessage(toAppError(err, "admin-users").message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="admin-page">
      <header className="admin-header">
        <IconButton label="Back" onClick={onBack}><ArrowLeft size={21} /></IconButton>
        <div><p className="eyebrow">Administrator</p><h1>People & access</h1><p>Create accounts and control who can use this ani-desk web space.</p></div>
        <div className="admin-current-user"><ShieldCheck size={17} /><span>{currentUser.username}</span><small>Administrator</small></div>
      </header>

      <div className="admin-layout">
        <form className="admin-create-card" onSubmit={(event) => void createAccount(event)}>
          <div className="admin-card-heading"><div><p className="eyebrow">New account</p><h2>Invite a viewer</h2></div><UserPlus size={22} /></div>
          <label><span>Username</span><input value={username} onChange={(event) => setUsername(event.target.value)} minLength={3} maxLength={40} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
          <label><span>Temporary password</span><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={10} autoComplete="new-password" /></label>
          <label><span>Access level</span><select value={role} onChange={(event) => setRole(event.target.value)}><option value="user">Viewer</option><option value="admin">Administrator</option></select></label>
          <button className="primary" disabled={creating || username.trim().length < 3 || password.length < 10}>{creating ? <Loader2 className="spin" size={17} /> : <UserPlus size={17} />}{creating ? "Creating…" : "Create account"}</button>
          <small>Passwords are hashed before storage. The password cannot be viewed again after creation.</small>
        </form>

        <section className="admin-users-card">
          <div className="admin-card-heading"><div><p className="eyebrow">Directory</p><h2>{users.length} account{users.length === 1 ? "" : "s"}</h2></div><Users size={22} /></div>
          {message && <p className="admin-message"><AlertTriangle size={16} />{message}</p>}
          {loading ? <div className="admin-loading"><Loader2 className="spin" /> Loading accounts…</div> : (
            <div className="admin-user-list">
              {users.map((user) => <AdminUserRow key={user.id} user={user} isCurrent={user.id === currentUser.id} onSaved={loadUsers} onError={setMessage} />)}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function AdminUserRow({
  user,
  isCurrent,
  onSaved,
  onError,
}: {
  user: ManagedUser;
  isCurrent: boolean;
  onSaved: () => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [username, setUsername] = useState(user.username);
  const [role, setRole] = useState(user.role);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dirty = username.trim() !== user.username || role !== user.role || password.length > 0;

  return (
    <article className={`admin-user-row${user.enabled ? "" : " disabled"}${user.protected ? " protected" : ""}`}>
      <div className="admin-user-avatar">{user.username.slice(0, 2).toUpperCase()}</div>
      <label className="admin-user-name">
        <span className="sr-only">Username</span>
        <input className="admin-username" value={username} disabled={user.protected} minLength={3} maxLength={40} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(event) => setUsername(event.target.value)} aria-label={`Username for ${user.username}`} />
        <small>{user.protected ? "Protected administrator account" : isCurrent ? "Current session" : `Created ${formatDownloadDate(user.createdAt)}`}</small>
      </label>
      <select value={role} disabled={user.protected || isCurrent} onChange={(event) => setRole(event.target.value as "admin" | "user")} aria-label={`Role for ${user.username}`}><option value="user">Viewer</option><option value="admin">Admin</option></select>
      <button
        type="button"
        className="admin-delete"
        disabled={user.protected || isCurrent || deleting || saving}
        onClick={() => {
          setDeleting(true);
          onError(null);
          void api.deleteUser(user.id)
            .then(onSaved)
            .catch((err) => onError(toAppError(err, "admin-users").message))
            .finally(() => setDeleting(false));
        }}
      >
        {deleting ? <Loader2 className="spin" size={16} /> : user.protected || isCurrent ? <ShieldCheck size={16} /> : <Trash2 size={16} />}
        {deleting ? "Deleting…" : user.protected ? "Protected" : isCurrent ? "Current" : "Delete"}
      </button>
      <input className="admin-reset-password" type="password" value={password} disabled={user.protected} onChange={(event) => setPassword(event.target.value)} placeholder={user.protected ? "Managed by server configuration" : "New password (optional)"} minLength={10} autoComplete="new-password" aria-label={`New password for ${user.username}`} />
      <button
        className="admin-save"
        disabled={user.protected || !dirty || saving || username.trim().length < 3 || (password.length > 0 && password.length < 10)}
        onClick={() => {
          setSaving(true);
          onError(null);
          void api.updateUser(user.id, { username: username.trim(), enabled: user.enabled, role, password: password || undefined })
            .then(() => { setPassword(""); return onSaved(); })
            .catch((err) => onError(toAppError(err, "admin-users").message))
            .finally(() => setSaving(false));
        }}
      >
        {saving ? <Loader2 className="spin" size={16} /> : <Check size={16} />} Save
      </button>
    </article>
  );
}

function ShelfPageShell({
  title,
  count,
  filter,
  sort,
  empty,
  onBack,
  onFilterChange,
  onSortChange,
  className,
  children,
}: {
  title: string;
  count: number;
  filter: string;
  sort: ShelfSort;
  empty: string;
  onBack: () => void;
  onFilterChange: (filter: string) => void;
  onSortChange: (sort: ShelfSort) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`grid-page ${className || ""}`}>
      <div className="page-title-row">
        <IconButton label="Back" onClick={onBack}>
          <ArrowLeft size={21} />
        </IconButton>
        <div>
          <p className="eyebrow">{count} saved</p>
          <h1>{title}</h1>
        </div>
      </div>

      {count > 0 && <div className="shelf-toolbar">
        <label>
          <Search size={18} />
          <input value={filter} placeholder="Filter titles..." onChange={(event) => onFilterChange(event.target.value)} />
        </label>
        <select value={sort} onChange={(event) => onSortChange(event.target.value as ShelfSort)} aria-label="Sort shelf">
          <option value="recent">Recent</option>
          <option value="title">Title</option>
          <option value="provider">Provider</option>
        </select>
      </div>}

      {count ? <div className="poster-grid">{children}</div> : (
        <div className="shelf-empty">
          {className === "history-page" ? <Clock size={44} /> : <Bookmark size={44} />}
          <h2>{empty}</h2>
          <button onClick={onBack}><ArrowLeft size={16} /> Go back</button>
        </div>
      )}
    </section>
  );
}

function AnimeCard({
  anime,
  onOpen,
  onRemove,
  isFavorite,
  onToggleFavorite,
}: {
  anime: Anime;
  onOpen: (anime: Anime) => void;
  onRemove?: (anime: Anime) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (anime: Anime) => void;
}) {
  return (
    <motion.article whileHover={{ scale: 1.04, y: -8 }} className="poster-card">
      <button className="poster-click" onClick={() => onOpen(anime)}>
        <img src={anime.coverUrl || LOGO_SRC} alt="" loading="lazy" onError={showLogoFallback} />
        <span>{anime.title}</span>
        <small>{anime.provider} / {anime.language}</small>
      </button>
      {onToggleFavorite && (
        <button
          className="card-favorite"
          onClick={(event) => {
            event.stopPropagation();
            onToggleFavorite(anime);
          }}
          aria-label={isFavorite ? `Remove ${anime.title} from favorites` : `Add ${anime.title} to favorites`}
        >
          {isFavorite ? (
            <Star size={16} fill="var(--red)" style={{ color: "var(--red)" }} />
          ) : (
            <Star size={16} style={{ color: "var(--red)" }} />
          )}
        </button>
      )}
      {onRemove && (
        <button
          className="card-remove"
          onClick={(event) => {
            event.stopPropagation();
            onRemove(anime);
          }}
          aria-label={`Remove ${anime.title}`}
        >
          <Trash2 size={16} />
        </button>
      )}
    </motion.article>
  );
}

function HistoryCard({
  item,
  onOpen,
  onRemove,
  isFavorite,
  onToggleFavorite,
}: {
  item: WatchHistory;
  onOpen: (item: WatchHistory) => void;
  onRemove?: (item: WatchHistory) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (item: WatchHistory) => void;
}) {
  const progress = item.totalSeconds > 0 ? Math.min(100, (item.positionSeconds / item.totalSeconds) * 100) : 0;
  return (
    <motion.article whileHover={{ scale: 1.035, y: -7 }} className="poster-card history">
      <button className="poster-click" onClick={() => onOpen(item)}>
        <div className="poster-image-wrapper">
          <img src={item.coverUrl || LOGO_SRC} alt="" loading="lazy" onError={showLogoFallback} />
          <div className="play-overlay">
            <Film size={28} />
          </div>
          <div className="progress watch-progress"><i style={{ width: `${progress}%` }} /></div>
        </div>
        <span>{item.title}</span>
        <small>{episodeLabel(item.episodeNumber, item.episodeTitle, " / ")}</small>
      </button>
      {onToggleFavorite && (
        <button
          className="card-favorite"
          onClick={(event) => {
            event.stopPropagation();
            onToggleFavorite(item);
          }}
          aria-label={isFavorite ? `Remove ${item.title} from favorites` : `Add ${item.title} to favorites`}
        >
          {isFavorite ? (
            <Star size={16} fill="var(--red)" style={{ color: "var(--red)" }} />
          ) : (
            <Star size={16} style={{ color: "var(--red)" }} />
          )}
        </button>
      )}
      {onRemove && (
        <button
          className="card-remove"
          onClick={(event) => {
            event.stopPropagation();
            onRemove(item);
          }}
          aria-label={`Remove ${item.title}`}
        >
          <Trash2 size={16} />
        </button>
      )}
    </motion.article>
  );
}

function chunkEpisodes(episodes: Episode[]) {
  const chunks: Episode[][] = [];
  for (let index = 0; index < episodes.length; index += EPISODE_RANGE_SIZE) {
    chunks.push(episodes.slice(index, index + EPISODE_RANGE_SIZE));
  }
  return chunks;
}

function DetailPage({
  anime,
  episodes,
  loading,
  isFavorite,
  resumeHistory,
  onBack,
  onToggleMyList,
  onPlay,
  onDownload,
  downloadStates,
}: {
  anime: Anime;
  episodes: Episode[];
  loading: boolean;
  isFavorite: boolean;
  resumeHistory?: WatchHistory;
  onBack: () => void;
  onToggleMyList: () => void;
  onPlay: (episode: Episode, startTime?: number) => void;
  onDownload: (episode: Episode) => void;
  downloadStates: Record<string, EpisodeDownloadState>;
}) {
  const [episodeQuery, setEpisodeQuery] = useState("");
  const [latestFirst, setLatestFirst] = useState(false);
  const [rangeIndex, setRangeIndex] = useState(0);
  const [highlightEpisodeNumber, setHighlightEpisodeNumber] = useState<number | null>(null);
  const episodeListRef = useRef<HTMLDivElement | null>(null);

  const sortedEpisodes = useMemo(() => {
    return [...episodes].sort((a, b) => a.number - b.number);
  }, [episodes]);

  const baseRanges = useMemo(() => chunkEpisodes(sortedEpisodes), [sortedEpisodes]);
  const safeRangeIndex = Math.min(rangeIndex, Math.max(0, baseRanges.length - 1));
  const activeRangeEpisodes = baseRanges[safeRangeIndex] ?? [];
  const visibleEpisodes = useMemo(() => {
    const normalized = episodeQuery.trim().toLowerCase();
    const source = normalized
      ? activeRangeEpisodes.filter((episode) =>
          `${episode.number} ${episode.title ?? ""}`.toLowerCase().includes(normalized),
        )
      : activeRangeEpisodes;
    return latestFirst ? [...source].reverse() : source;
  }, [activeRangeEpisodes, episodeQuery, latestFirst]);

  useEffect(() => {
    if (!baseRanges.length) {
      setRangeIndex(0);
      setHighlightEpisodeNumber(null);
      return;
    }

    const resumeNumber = resumeHistory?.episodeNumber;
    const resumeRangeIndex = resumeNumber
      ? baseRanges.findIndex((range) => range.some((episode) => episode.number === resumeNumber))
      : -1;

    setEpisodeQuery("");
    setRangeIndex(resumeRangeIndex >= 0 ? resumeRangeIndex : 0);
    setHighlightEpisodeNumber(resumeNumber ?? null);
  }, [anime.provider, anime.id, baseRanges.length, resumeHistory?.episodeNumber]);

  useEffect(() => {
    setRangeIndex((current) => Math.min(current, Math.max(0, baseRanges.length - 1)));
  }, [baseRanges.length]);

  useEffect(() => {
    if (!highlightEpisodeNumber) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const node = episodeListRef.current?.querySelector<HTMLElement>(
        `[data-episode-number="${highlightEpisodeNumber}"]`,
      );
      node?.scrollIntoView({ block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [highlightEpisodeNumber, safeRangeIndex, latestFirst, episodeQuery]);

  const firstEpisode = sortedEpisodes[0];
  const latestEpisode = sortedEpisodes[sortedEpisodes.length - 1];
  const resumeEpisode = resumeHistory
    ? episodes.find((episode) => episode.number === resumeHistory.episodeNumber)
    : undefined;
  const activeRangeLabel = activeRangeEpisodes.length
    ? `${activeRangeEpisodes[0].number}-${activeRangeEpisodes[activeRangeEpisodes.length - 1].number}`
    : "0";
  const bannerDownloadEpisode = resumeEpisode ?? firstEpisode;
  const bannerDownloadState = bannerDownloadEpisode
    ? downloadStates[episodeDownloadKey(anime, bannerDownloadEpisode)]
    : undefined;

  function focusEpisode(episode: Episode) {
    const nextRange = baseRanges.findIndex((range) =>
      range.some((candidate) => candidate.number === episode.number),
    );
    if (nextRange >= 0) {
      setEpisodeQuery("");
      setRangeIndex(nextRange);
      setHighlightEpisodeNumber(episode.number);
    }
  }

  return (
    <section className="detail-page">
      <div className="detail-page-shell">
        <div className="detail-chooser-grid" style={{ "--detail-bg": `url(${anime.bannerUrl || anime.coverUrl || LOGO_SRC})` } as React.CSSProperties}>
          <aside className="episode-range-panel">
            <div className="episode-range-top">
              <IconButton label="Back" className="detail-back-button" onClick={onBack}>
                <ArrowLeft size={21} />
              </IconButton>
              <div className="episode-range-heading">
                <p className="eyebrow">{anime.provider}</p>
                <h3>Ranges</h3>
                <span>{episodes.length} total</span>
              </div>
            </div>
            {resumeEpisode && (
              <button className="episode-resume-jump" onClick={() => focusEpisode(resumeEpisode)}>
                <Clock size={15} />
                E{resumeEpisode.number} at {formatTime(resumeHistory?.positionSeconds ?? 0)}
              </button>
            )}
            <nav className="episode-range-rail" aria-label="Episode ranges">
              {baseRanges.map((range, index) => {
                const first = range[0]?.number;
                const last = range[range.length - 1]?.number;
                const rangeHasResume = resumeEpisode
                  ? range.some((episode) => episode.number === resumeEpisode.number)
                  : false;
                return (
                  <button
                    key={`${first}-${last}`}
                    className={`episode-range-button${safeRangeIndex === index ? " active" : ""}${rangeHasResume ? " resume-range" : ""}`}
                    onClick={() => {
                      setRangeIndex(index);
                      setHighlightEpisodeNumber(null);
                    }}
                  >
                    <span>{first}-{last}</span>
                    <small>{rangeHasResume ? "Resume" : range.length}</small>
                  </button>
                );
              })}
            </nav>
          </aside>

          <section className="episode-panel episode-list-panel">
            <div className="episode-heading">
              <div>
                <h3>Episodes</h3>
                <span>Range {activeRangeLabel} / {episodes.length} total</span>
              </div>
              <div className="episode-heading-actions">
                <strong>{visibleEpisodes.length} shown</strong>
              </div>
            </div>
            <div className="mobile-episode-range">
              <label>
                <span>Episode range</span>
                <select
                  value={safeRangeIndex}
                  onChange={(event) => {
                    setRangeIndex(Number(event.target.value));
                    setHighlightEpisodeNumber(null);
                  }}
                  aria-label="Episode range"
                >
                  {baseRanges.map((range, index) => {
                    const first = range[0]?.number;
                    const last = range[range.length - 1]?.number;
                    return <option key={`${first}-${last}`} value={index}>{first}-{last} · {range.length} episodes</option>;
                  })}
                </select>
              </label>
              {resumeEpisode && (
                <button className="mobile-episode-resume" onClick={() => focusEpisode(resumeEpisode)}>
                  <Clock size={15} />
                  Resume E{resumeEpisode.number}
                </button>
              )}
            </div>
            <div className="episode-toolbar">
              <label>
                <Search size={17} />
                <input
                  value={episodeQuery}
                  aria-label="Find episode by number or title"
                  placeholder="Find episode"
                  onChange={(event) => setEpisodeQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || !/^\d+$/.test(episodeQuery.trim())) return;
                    const exactEpisode = sortedEpisodes.find((episode) => episode.number === Number(episodeQuery.trim()));
                    if (!exactEpisode) return;
                    event.preventDefault();
                    focusEpisode(exactEpisode);
                  }}
                />
              </label>
              <div className="episode-sort">
                <button className={!latestFirst ? "active" : ""} onClick={() => setLatestFirst(false)}>First</button>
                <button className={latestFirst ? "active" : ""} onClick={() => setLatestFirst(true)}>Latest</button>
              </div>
            </div>
            <div className="episode-list-shell">
              {loading ? <p className="empty-state">Loading episodes...</p> : null}
              {!loading && !episodes.length ? (
                <p className="empty-state">No playable episodes are currently available from {anime.provider}.</p>
              ) : null}
              {!loading && episodes.length > 0 && !visibleEpisodes.length ? (
                <p className="empty-state">No episodes match your filter.</p>
              ) : null}
              <AnimatePresence mode="popLayout">
                <motion.div
                  ref={episodeListRef}
                  className="episode-list"
                  key={`${safeRangeIndex}-${latestFirst}-${episodeQuery}`}
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
                >
                  {visibleEpisodes.map((episode) => {
                    const isResume = resumeEpisode?.number === episode.number;
                    const highlighted = highlightEpisodeNumber === episode.number;
                    const downloadState = downloadStates[episodeDownloadKey(anime, episode)];
                    const downloadBusy = downloadState?.status === "preparing" || downloadState?.status === "downloading";
                    return (
                      <motion.div
                        className={`episode-list-row${episode.thumbnail ? " has-thumbnail" : ""}${isResume ? " watched" : ""}${highlighted ? " highlighted" : ""}`}
                        key={episode.id}
                        data-episode-number={episode.number}
                        role="button"
                        tabIndex={0}
                        onClick={() => onPlay(episode, isResume ? resumeHistory?.positionSeconds ?? 0 : 0)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            if (event.target !== event.currentTarget) return;
                            event.preventDefault();
                            onPlay(episode, isResume ? resumeHistory?.positionSeconds ?? 0 : 0);
                          }
                        }}
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.995 }}
                      >
                        <span className="episode-thumb">
                          {episode.thumbnail ? <img src={episode.thumbnail} alt="" loading="lazy" onError={showLogoFallback} /> : <Play size={18} />}
                        </span>
                        <span className="episode-row-copy">
                          <strong>Episode {episode.number}</strong>
                          <small>{episodeTitleDetail(episode.title, episode.number) || "Ready to play"}</small>
                        </span>
                        {isResume && <span className="episode-resume-pill">Resume</span>}
                        <button
                          className={`episode-download-button ${downloadState?.status || "idle"}`}
                          disabled={downloadBusy}
                          aria-label={`Download Episode ${episode.number}`}
                          title={downloadState?.message || `Download Episode ${episode.number}`}
                          style={{ "--download-progress": `${downloadState?.progress ?? 0}%` } as React.CSSProperties}
                          onClick={(event) => {
                            event.stopPropagation();
                            onDownload(episode);
                          }}
                        >
                          {downloadBusy ? <Loader2 className="spin" size={17} /> : downloadState?.status === "complete" ? <Check size={17} /> : <Download size={17} />}
                        </button>
                        <Play className="episode-play-icon" size={18} fill="currentColor" />
                      </motion.div>
                    );
                  })}
                </motion.div>
              </AnimatePresence>
            </div>
          </section>

          <aside className="detail-info-panel">
            <div className="detail-poster-stage">
              <div className="detail-poster-glow" style={{ backgroundImage: `url(${anime.bannerUrl || anime.coverUrl || LOGO_SRC})` }} />
              <img src={anime.coverUrl || LOGO_SRC} alt="" onError={showLogoFallback} />
            </div>
            <div className="detail-info-copy">
              <p className="eyebrow">{anime.provider} / {anime.language}</p>
              <h2>{anime.title}</h2>
              <p>{anime.synopsis || "Episodes are loaded directly from the selected source."}</p>
              <div className="preview-meta">
                <span><Film size={16} /> {loading ? `${anime.totalEpisodes || 0} expected` : `${episodes.length} playable`}</span>
                <span><SlidersHorizontal size={16} /> {activeRangeLabel}</span>
              </div>
              <div className="detail-actions">
                {resumeEpisode && (
                  <button className="primary" onClick={() => onPlay(resumeEpisode, resumeHistory?.positionSeconds ?? 0)}>
                    <Play size={18} />
                    Resume E{resumeEpisode.number}
                  </button>
                )}
                <button className={!resumeEpisode && firstEpisode ? "primary" : ""} disabled={!firstEpisode} onClick={() => firstEpisode && onPlay(firstEpisode)}>
                  <Play size={18} />
                  {firstEpisode ? `Episode ${firstEpisode.number}` : "Unavailable"}
                </button>
                <button disabled={!latestEpisode} onClick={() => latestEpisode && onPlay(latestEpisode)}>
                  <Clock size={18} />
                  Latest
                </button>
                <button
                  className={bannerDownloadState?.status === "complete" ? "download-complete" : ""}
                  disabled={!bannerDownloadEpisode || bannerDownloadState?.status === "preparing" || bannerDownloadState?.status === "downloading"}
                  title={bannerDownloadState?.message || "Save this episode to Downloads/ani-desk"}
                  onClick={() => bannerDownloadEpisode && onDownload(bannerDownloadEpisode)}
                >
                  {bannerDownloadState?.status === "preparing" || bannerDownloadState?.status === "downloading"
                    ? <Loader2 className="spin" size={18} />
                    : bannerDownloadState?.status === "complete"
                      ? <Check size={18} />
                      : <Download size={18} />}
                  {bannerDownloadState?.status === "complete"
                    ? "Downloaded"
                    : `Download E${bannerDownloadEpisode?.number ?? ""}`}
                </button>
                <button onClick={onToggleMyList}>
                  {isFavorite ? (
                    <Star size={18} fill="var(--red)" style={{ color: "var(--red)" }} />
                  ) : (
                    <Star size={18} style={{ color: "var(--red)" }} />
                  )}
                  {isFavorite ? "In My List" : "My List"}
                </button>
              </div>
              {bannerDownloadState?.message && (
                <p className={`download-status-line ${bannerDownloadState.status}`} title={bannerDownloadState.message}>
                  {bannerDownloadState.status === "complete"
                    ? bannerDownloadState.message
                    : `${Math.round(bannerDownloadState.progress)}% · ${bannerDownloadState.message}`}
                </p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

function historyToAnime(item: WatchHistory, myList: Favorite[]): Anime {
  return {
    id: item.animeId.includes(":") ? item.animeId.split(":").slice(1).join(":") : item.animeId,
    provider: item.provider,
    catalogId: item.catalogId ?? null,
    title: item.title,
    coverUrl: item.coverUrl,
    bannerUrl: null,
    language: "History",
    totalEpisodes: null,
    synopsis: null,
    isFavorite: myList.some((favorite) => favorite.animeId === item.animeId),
  };
}

function catalogToAnime(catalog: CatalogAnime, providerAnime: Anime): Anime {
  return {
    ...providerAnime,
    catalogId: catalog.catalogId,
    title: catalog.title || providerAnime.title,
    coverUrl: catalog.coverUrl || providerAnime.coverUrl,
    bannerUrl: catalog.bannerUrl || providerAnime.bannerUrl,
    totalEpisodes: providerAnime.totalEpisodes ?? catalog.totalEpisodes,
    synopsis: catalog.description || providerAnime.synopsis,
  };
}

function firstSearchableSource(sources: Source[], group: "english" | "vietnamese") {
  const ordered = sourcesForGroup(sources, group);
  return ordered.find((source) => source.status !== "unavailable" && source.capabilities.search) ?? ordered[0] ?? null;
}

function episodeDownloadKey(anime: Anime, episode: Episode) {
  return `${animeKey(anime.provider, anime.id)}:${episode.id}`;
}

function detailPatch(details: AnimeDetails): Partial<Anime> {
  const patch: Partial<Anime> = {};
  if (nonEmpty(details.coverUrl)) patch.coverUrl = details.coverUrl!.trim();
  if (nonEmpty(details.bannerUrl)) patch.bannerUrl = details.bannerUrl!.trim();
  if (typeof details.totalEpisodes === "number" && details.totalEpisodes > 0) {
    patch.totalEpisodes = details.totalEpisodes;
  }
  if (nonEmpty(details.synopsis)) patch.synopsis = details.synopsis!.trim();
  return patch;
}

function mergeAnimeDetails(anime: Anime, patch: Partial<Anime>): Anime {
  return {
    ...anime,
    coverUrl: nonEmpty(patch.coverUrl) ? patch.coverUrl! : anime.coverUrl,
    bannerUrl: nonEmpty(patch.bannerUrl) ? patch.bannerUrl : anime.bannerUrl,
    totalEpisodes: patch.totalEpisodes ?? anime.totalEpisodes,
    synopsis: nonEmpty(patch.synopsis) ? patch.synopsis : anime.synopsis,
  };
}

function nonEmpty(value?: string | null) {
  return typeof value === "string" && value.trim().length > 0;
}

function findHistoryForAnime(anime: Anime, history: WatchHistory[]) {
  const key = animeKey(anime.provider, anime.id);
  return history.find((item) => item.animeId === key);
}

function loadSavedSourceName() {
  try {
    return localStorage.getItem(SOURCE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveSourceName(sourceName: string) {
  try {
    localStorage.setItem(SOURCE_STORAGE_KEY, sourceName);
  } catch {
    // localStorage can be unavailable in restricted WebView contexts.
  }
}

function loadSavedTheme(): AppTheme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "obsidian" || saved === "oled" || saved === "system") return saved;
  } catch {
    // localStorage can be unavailable in restricted WebView contexts.
  }
  return "obsidian";
}

function saveTheme(theme: AppTheme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // localStorage can be unavailable in restricted WebView contexts.
  }
}

function loadSavedScale(): AppScale {
  try {
    const saved = localStorage.getItem(APP_SCALE_STORAGE_KEY);
    if (saved === "compact" || saved === "comfortable" || saved === "large") return saved;
  } catch {
    // localStorage can be unavailable in restricted WebView contexts.
  }
  return "comfortable";
}

function saveScale(scale: AppScale) {
  try {
    localStorage.setItem(APP_SCALE_STORAGE_KEY, scale);
  } catch {
    // localStorage can be unavailable in restricted WebView contexts.
  }
}

function loadSavedFont(): AppFont {
  try {
    const saved = localStorage.getItem(APP_FONT_STORAGE_KEY);
    if (saved === "manrope" || saved === "noto" || saved === "system") return saved;
  } catch {
    // localStorage can be unavailable in restricted WebView contexts.
  }
  return "system";
}

function saveFont(font: AppFont) {
  try {
    localStorage.setItem(APP_FONT_STORAGE_KEY, font);
  } catch {
    // localStorage can be unavailable in restricted WebView contexts.
  }
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

function formatDownloadDate(value: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "Saved locally";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: new Date(timestamp).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  }).format(timestamp);
}

function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function toAppError(error: unknown, operation: string): AppError {
  if (error && typeof error === "object") {
    const value = error as Partial<AppError>;
    if (typeof value.code === "string" && typeof value.message === "string") {
      return {
        code: value.code,
        message: value.message,
        provider: value.provider ?? null,
        operation: value.operation || operation,
        retryable: Boolean(value.retryable),
        correlationId: value.correlationId || crypto.randomUUID(),
        technical: value.technical ?? null,
      };
    }
  }
  return {
    code: "UNEXPECTED_ERROR",
    message: errorMessage(error),
    operation,
    retryable: true,
    correlationId: crypto.randomUUID(),
  };
}

export default App;
