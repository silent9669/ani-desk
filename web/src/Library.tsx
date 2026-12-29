import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Heart,
  Languages,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  getChapters,
  getFeed,
  getPages,
  importArchive,
  localBooks,
  readSetting,
  saveSetting,
  searchDex,
  storeBook,
  translatePage,
  type LocalBook,
} from "./shelf";
import {
  httpsUrl,
  type Book,
  type Chapter,
  type Feed,
  type Video,
} from "./feeds";
import { bubbleBox, type Bubble } from "./page-tools";
import { supports, type Group } from "./sources";
import type { Source } from "./types";
import { isNativeRuntime } from "./api";

function message(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}
function Cover({ src }: { src?: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  return src && !broken ? (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
    />
  ) : (
    <i>
      <BookOpen size={34} />
    </i>
  );
}

type SourceListProps = {
  sources: Source[];
  onVideo: (v: Video, save: boolean) => void;
  onManga: (feed?: string) => void;
  onSearch: (source: Source, group: Group) => void;
};
export function SourceList({
  sources,
  onVideo,
  onManga,
  onSearch,
}: SourceListProps) {
  const [links, setLinks] = useState(() => readSetting<string[]>("feeds", []));
  const [active, setActive] = useState("");
  const [url, setUrl] = useState("");
  const [feed, setFeed] = useState<Feed>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState("feed");
  const [query, setQuery] = useState("");
  const native = isNativeRuntime();
  const [group, setGroup] = useState<Group | "all">("all");
  const [ccOnly, setCcOnly] = useState(false);
  const filtered = sources.filter(
    (s) =>
      (group === "all" || supports(s, group)) &&
      (!ccOnly || s.capabilities.subtitles),
  );
  const save = (next: string[]) => {
    saveSetting("feeds", next);
    setLinks(next);
  };
  async function load(raw: string) {
    setStatus("");
    setFeed(undefined);
    setBusy(true);
    try {
      const link = httpsUrl(raw);
      const next = await getFeed(link);
      if (!next.videos.length && !next.books.length)
        throw new Error("This feed has no supported entries.");
      save([...new Set([link, ...links])]);
      setFeed(next);
      setUrl("");
      setActive(link);
      setQuery("");
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
    }
  }
  function direct(download: boolean) {
    try {
      const link = httpsUrl(url);
      onVideo(
        {
          title:
            new URL(link).pathname.split("/").pop() || new URL(link).hostname,
          url: link,
        },
        download,
      );
    } catch (e) {
      setStatus(message(e));
    }
  }
  return (
    <section className="library-page">
      <header className="library-title">
        <h1>Sources</h1>
      </header>
      <div className="source-split">
        <div>
          <div className="library-panel">
            <div className="lib-segments">
              {["feed", "video"].map((id) => (
                <button
                  key={id}
                  aria-pressed={kind === id}
                  onClick={() => {
                    setKind(id);
                    setStatus("");
                  }}
                >
                  {id === "feed" ? "Add a feed" : "Open a video"}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (kind === "feed") void load(url);
                else direct(false);
              }}
            >
              <input
                type="url"
                aria-label="Source URL"
                placeholder="https://…"
                value={url}
                required
                onChange={(e) => setUrl(e.target.value)}
              />
              <button className="lib-primary" disabled={busy}>
                {kind === "feed" ? "Add" : "Play"}
              </button>
              {native && kind === "video" && (
                <button
                  type="button"
                  aria-label="Download video"
                  onClick={() => direct(true)}
                >
                  <Download />
                </button>
              )}
            </form>
            {kind === "feed" && (
              <details>
                <summary>JSON format</summary>
                <pre>
                  {JSON.stringify(
                    {
                      books: [
                        {
                          title: "Title",
                          chapters: [
                            { title: "Chapter 1", pages: ["1.jpg", "2.jpg"] },
                          ],
                        },
                      ],
                      videos: [{ title: "Episode 1", url: "episode.mp4" }],
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            )}
            {status && <p role="alert">{status}</p>}
          </div>
          {!!links.length && <h2>My feeds</h2>}
          {links.map((link) => (
            <div className="library-line" key={link}>
              <button disabled={busy} onClick={() => void load(link)}>
                {new URL(link).hostname} · {new URL(link).pathname}
              </button>
              <button
                disabled={busy}
                aria-label="Remove feed"
                onClick={() => {
                  save(links.filter((l) => l !== link));
                  if (link === active) setFeed(undefined);
                }}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </div>
        <div>
          {feed ? (
            <>
              <header>
                <h2>{new URL(active).hostname}</h2>
                <button
                  aria-label="Close feed"
                  onClick={() => setFeed(undefined)}
                >
                  <X />
                </button>
              </header>
              {!!feed.books.length && (
                <button onClick={() => onManga(active)}>
                  <BookOpen />
                  {feed.books.length}{" "}
                  {feed.books.length === 1 ? "title" : "titles"} in Manga
                </button>
              )}
              {!!feed.videos.length && (
                <input
                  aria-label="Filter videos"
                  placeholder="Filter videos"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              {feed.videos
                .filter((v) =>
                  v.title.toLowerCase().includes(query.toLowerCase()),
                )
                .map((v, i) => (
                  <div key={i} className="library-line">
                    <button onClick={() => onVideo(v, false)}>
                      <Film />
                      {v.title}
                    </button>
                    {native && (
                      <button
                        aria-label={"Download " + v.title}
                        onClick={() => onVideo(v, true)}
                      >
                        <Download />
                      </button>
                    )}
                  </div>
                ))}
            </>
          ) : (
            <>
              <header className="provider-heading">
                <h2>Video providers</h2>
                <small>
                  {filtered.length} of {sources.length}
                </small>
              </header>
              <div className="provider-filters">
                <div className="lib-segments" aria-label="Provider language">
                  {(["all", "english", "vietnamese"] as const).map((lang) => (
                    <button
                      key={lang}
                      aria-pressed={group === lang}
                      onClick={() => setGroup(lang)}
                    >
                      {lang === "all"
                        ? "All"
                        : lang === "english"
                          ? "Engsub"
                          : "Vietsub"}
                    </button>
                  ))}
                </div>
                <button
                  aria-pressed={ccOnly}
                  onClick={() => setCcOnly(!ccOnly)}
                >
                  CC tracks
                </button>
              </div>
              <div className="provider-list">
                {filtered.map((s) => (
                  <button
                    key={s.name}
                    onClick={() =>
                      onSearch(
                        s,
                        group === "all"
                          ? s.languageGroup === "vietnamese"
                            ? "vietnamese"
                            : "english"
                          : group,
                      )
                    }
                  >
                    <span>
                      <strong>{s.name}</strong>
                      <small>
                        {[
                          supports(s, "english") && "EN",
                          supports(s, "vietnamese") && "VI",
                          s.capabilities.subtitles && "CC",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <span className="provider-state">
                      <i className={`health-dot ${s.status}`} />
                      {s.status}
                    </span>
                    <ChevronRight />
                  </button>
                ))}
              </div>
              {!filtered.length && (
                <p role="status">No providers match these filters.</p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

type Bookmark = {
  id: string;
  chapter: string;
  page: number;
  count: number;
  // MangaDex page URLs expire. Save the stable IDs and refresh on resume.
  dexBook?: Book;
  dexChapter?: Chapter;
  language: string;
  offset: number;
};
type Reading = {
  book: Book;
  chapter: Chapter;
  pages: string[];
  at: number;
  key: string;
};
export function MangaLibrary({
  onSources,
  initialSource,
  onReading,
}: {
  onReading: (active: boolean) => void;
  onSources: () => void;
  initialSource?: string;
}) {
  const links = readSetting<string[]>("feeds", []);
  const [source, setSource] = useState("saved");
  const [lang, setLang] = useState(() => readSetting("lang", "en"));
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState(() => readSetting<Book[]>("pinned", []));
  const [imports, setImports] = useState<Book[]>([]);
  const [results, setResults] = useState<Book[]>([]);
  const [book, setBook] = useState<Book>();
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [more, setMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [reading, setReading] = useState<Reading>();
  const [recent, setRecent] = useState(() =>
    readSetting<Bookmark | null>("recent", null),
  );
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    onReading(!!reading);
    return () => onReading(false);
  }, [!!reading, onReading]);
  const [rtl, setRtl] = useState(() => readSetting("rtl", false));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");
  const [refresh, setRefresh] = useState(0);
  const requests = useRef(0);
  const views = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(() => readSetting("fitPage", true));
  const [failed, setFailed] = useState(false);
  const canTranslate =
    isNativeRuntime() && navigator.userAgent.includes("Mac");
  const [pageLanguage, setPageLanguage] = useState(() =>
    readSetting("pageTranslate", ""),
  );
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [translating, setTranslating] = useState(false);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  const page = reading?.pages[reading.at];
  useEffect(() => {
    setBubbles([]);
    setTranslating(false);
    if (!page || !pageLanguage || !canTranslate) return;
    let active = true;
    setTranslating(true);
    setError("");
    translatePage(page, pageLanguage)
      .then((found) => active && setBubbles(found))
      .catch((e) => active && setError(message(e)))
      .finally(() => active && setTranslating(false));
    return () => {
      active = false;
    };
  }, [page, pageLanguage, canTranslate]);
  useEffect(() => {
    let active = true;
    const urls: string[] = [];
    localBooks()
      .then((items) => {
        if (!active) return;
        setImports(
          items.map((v: LocalBook) => {
            const pages = v.images.map((image) => {
              const url = URL.createObjectURL(image);
              urls.push(url);
              return url;
            });
            return {
              title: v.title,
              source: "On this device",
              cover: pages[0],
              id: "local:" + v.id,
              chapters: [{ title: "Read now", pages }],
            };
          }),
        );
      })
      .catch((e) => setError(message(e)));
    return () => {
      active = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [refresh]);
  function reset() {
    requests.current++;
    setBusy(false);
    setError("");
    setBook(undefined);
    setReading(undefined);
    setConfirm("");
    setChapters([]);
    setMore(false);
  }
  async function task<T>(
    request: () => Promise<T>,
    apply: (result: T) => void,
  ) {
    const job = ++requests.current;
    setError("");
    setBusy(true);
    try {
      const value = await request();
      if (job === requests.current) apply(value);
    } catch (e) {
      if (job === requests.current) setError(message(e));
    } finally {
      if (job === requests.current) setBusy(false);
    }
  }
  function search(next = source, q = query, language = lang) {
    reset();
    setResults([]);
    setSource(next);
    if (next === "dex") void task(() => searchDex(q, language), setResults);
    else if (next !== "saved")
      void task(
        () => getFeed(next),
        (feed) => setResults(feed.books),
      );
  }
  useEffect(() => {
    if (initialSource) search(initialSource, "");
  }, [initialSource]);
  function list(item: Book, page = 0) {
    if (!page) {
      reset();
      setBook(item);
      setOffset(0);
    }
    if (item.dex)
      void task(
        () => getChapters(item.dex!, lang, page),
        (response) => {
          setChapters((old) =>
            page ? [...old, ...response.chapters] : response.chapters,
          );
          setOffset(page + 100);
          setMore(response.more);
        },
      );
    else setChapters(item.chapters || []);
  }
  function closeReader() {
    requests.current++;
    setBusy(false);
    setError("");
    setQuiet(false);
    setReading(undefined);
  }
  function start(item: Book, c: Chapter) {
    void task(
      () => getPages(c),
      (pages) => {
        if (!pages.length) throw new Error("No pages available.");
        const key = item.id + ":" + (c.dex || c.title);
        const at = Math.min(
          pages.length - 1,
          readSetting<number>("page:" + key, 0),
        );
        setBook(item);
        setReading({ book: item, chapter: c, pages, at, key });
        setFailed(false);
      },
    );
  }
  function turn(delta: number) {
    setReading((r) =>
      r
        ? { ...r, at: Math.max(0, Math.min(r.pages.length - 1, r.at + delta)) }
        : r,
    );
  }
  useEffect(() => {
    if (!reading) return;
    const mark: Bookmark = {
      id: reading.book.id,
      chapter: reading.chapter.dex || reading.chapter.title,
      page: reading.at + 1,
      count: reading.pages.length,
      language: lang,
      offset: reading.chapter.offset ?? 0,
      ...(reading.book.dex
        ? { dexBook: reading.book, dexChapter: reading.chapter }
        : {}),
    };
    setRecent(mark);
    try {
      saveSetting("page:" + reading.key, reading.at);
      saveSetting("recent", mark);
    } catch {
      setError("Storage full. Reading position could not be saved.");
    }
    setFailed(false);
    views.current?.scrollTo(0, 0);
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        closeReader();
        return;
      }
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key.toLowerCase() === "h" && !e.metaKey && !e.ctrlKey)
        setQuiet((v) => !v);
      if (e.key === "ArrowRight") turn(rtl ? -1 : 1);
      if (e.key === "ArrowLeft") turn(rtl ? 1 : -1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [reading, rtl]);
  if (reading)
    return (
      <section className={quiet ? "reader is-quiet" : "reader"}>
        <header>
          <button aria-label="Close reader" onClick={closeReader}>
            <ArrowLeft />
          </button>
          <strong>
            {reading.book.title} · {reading.chapter.title}
          </strong>
          <button
            onClick={() => {
              saveSetting("rtl", !rtl);
              setRtl(!rtl);
            }}
            title="Reading direction"
          >
            {rtl ? "RTL" : "LTR"}
          </button>
          <button
            onClick={() => {
              saveSetting("fitPage", !fit);
              setFit(!fit);
            }}
          >
            {fit ? "Fit width" : "Fit page"}
          </button>
          {canTranslate && (
            <label className="reader-translate" aria-busy={translating}>
              {translating ? <Loader2 className="spin" /> : <Languages />}
              <select
                aria-label="Translate pages"
                value={pageLanguage}
                onChange={(e) => {
                  saveSetting("pageTranslate", e.target.value);
                  setPageLanguage(e.target.value);
                }}
              >
                <option value="">Original</option>
                <option value="vi">Tiếng Việt</option>
                <option value="en">English</option>
              </select>
            </label>
          )}
        </header>
        <div
          className="reader-canvas"
          ref={views}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const x = (e.clientX - box.left) / box.width;
            if (x > 0.32 && x < 0.68) setQuiet((v) => !v);
            else turn((x < 0.5 ? -1 : 1) * (rtl ? -1 : 1));
          }}
        >
          {failed ? (
            <p role="alert">
              Page unavailable.{" "}
              <button
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  start(reading.book, reading.chapter);
                }}
              >
                Retry page
              </button>
            </p>
          ) : (
            <div className={fit ? "reader-page fit" : "reader-page"}>
              <img
                key={reading.at}
                alt={"Page " + (reading.at + 1)}
                referrerPolicy="no-referrer"
                src={page}
                onLoad={(e) =>
                  setSize([
                    e.currentTarget.naturalWidth,
                    e.currentTarget.naturalHeight,
                  ])
                }
                onError={() => setFailed(true)}
              />
              {!!bubbles.length && !!size[0] && (
                <svg viewBox={`0 0 ${size[0]} ${size[1]}`}>
                  {bubbles.map((b, i) => {
                    const box = bubbleBox(b, size);
                    return (
                      <foreignObject key={i} {...box.frame}>
                        <p style={{ fontSize: box.font }}>{b.text}</p>
                      </foreignObject>
                    );
                  })}
                </svg>
              )}
            </div>
          )}
        </div>
        <footer dir={rtl ? "rtl" : "ltr"}>
          <button
            aria-label="Previous page"
            disabled={!reading.at}
            onClick={() => turn(-1)}
          >
            {rtl ? <ChevronRight /> : <ChevronLeft />}
          </button>
          <input
            type="range"
            aria-label="Page"
            min={1}
            max={reading.pages.length}
            value={reading.at + 1}
            onChange={(e) => turn(Number(e.target.value) - 1 - reading.at)}
          />
          <span dir="ltr">
            {reading.at + 1} / {reading.pages.length}
          </span>
          <button
            aria-label="Next page"
            disabled={reading.at === reading.pages.length - 1}
            onClick={() => turn(1)}
          >
            {rtl ? <ChevronLeft /> : <ChevronRight />}
          </button>
          {reading.at === reading.pages.length - 1 &&
            chapters.includes(reading.chapter) &&
            chapters[chapters.indexOf(reading.chapter) + 1] && (
              <button
                disabled={busy}
                onClick={() =>
                  start(
                    reading.book,
                    chapters[chapters.indexOf(reading.chapter) + 1],
                  )
                }
              >
                Next chapter
              </button>
            )}
        </footer>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  const shelf = (source === "saved" ? [...imports, ...pinned] : results).filter(
    (v) =>
      source === "dex" ||
      v.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const lastBook =
    [...imports, ...pinned].find((item) => item.id === recent?.id) ??
    recent?.dexBook;
  const lastChapter =
    lastBook?.chapters?.find((c) => c.title === recent?.chapter) ??
    recent?.dexChapter;
  function resume(item: Book, chapter: Chapter, mark: Bookmark) {
    if (!item.dex) {
      setChapters(item.chapters || []);
      start(item, chapter);
      return;
    }
    setLang(mark.language);
    saveSetting("lang", mark.language);
    void task(
      () => getChapters(item.dex!, mark.language, mark.offset),
      (page) => {
        setChapters(page.chapters);
        setMore(page.more);
        setOffset(mark.offset + 100);
        start(
          item,
          page.chapters.find((c) => c.dex === chapter.dex) ?? chapter,
        );
      },
    );
  }
  const favorite = pinned.some((v) => v.id === book?.id);
  return (
    <section className="library-page">
      <header className="library-title">
        <h1>Manga</h1>
        <label className="import-file">
          <FolderOpen /> Import CBZ
          <input
            aria-label="Import CBZ"
            type="file"
            accept=".cbz,.zip"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f)
                void task(
                  () => importArchive(f),
                  () => {
                    search("saved");
                    setQuery("");
                    setRefresh((v) => v + 1);
                  },
                );
            }}
          />
        </label>
        <button onClick={onSources}>
          <Plus /> Add source
        </button>
      </header>
      {book ? (
        <div className="book-detail">
          <div>
            <button onClick={reset}>
              <ArrowLeft /> Library
            </button>
            <Cover src={book.cover} />
          </div>
          <div>
            <p>{book.source}</p>
            <h2>{book.title}</h2>
            {book.id.startsWith("local:") ? (
              <button
                onClick={() => {
                  if (confirm !== book.id) {
                    setConfirm(book.id);
                    return;
                  }
                  void task(
                    () => storeBook(book.id.slice(6)),
                    () => {
                      if (recent?.id === book.id) {
                        setRecent(null);
                        localStorage.removeItem("shelf:recent");
                      }
                      localStorage.removeItem(
                        "shelf:page:" + book.id + ":Read now",
                      );
                      reset();
                      setRefresh((v) => v + 1);
                    },
                  );
                }}
              >
                <Trash2 />
                {confirm === book.id ? "Delete this copy?" : "Remove CBZ"}
              </button>
            ) : (
              <button
                onClick={() => {
                  const next = favorite
                    ? pinned.filter((b) => b.id !== book.id)
                    : [book, ...pinned];
                  try {
                    saveSetting("pinned", next);
                    setPinned(next);
                  } catch {
                    setError("Device storage is full.");
                  }
                }}
              >
                {favorite ? <Check /> : <Heart />}
                {favorite ? "Saved" : "Save to library"}
              </button>
            )}
            <h3>Chapters</h3>
            {!busy && !chapters.length && (
              <p>
                No readable chapters for this language. Try another language.
              </p>
            )}
            {chapters.map((c, i) => (
              <div className="library-line" key={i}>
                <button disabled={busy} onClick={() => start(book, c)}>
                  <BookOpen />
                  {c.title}
                  <ChevronRight />
                </button>
              </div>
            ))}
            {more && (
              <button disabled={busy} onClick={() => list(book, offset)}>
                More chapters
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <form
            className="lib-filter"
            onSubmit={(e) => {
              e.preventDefault();
              search();
            }}
          >
            <select
              aria-label="Manga source"
              value={source}
              onChange={(e) => {
                setQuery("");
                search(e.target.value, "");
              }}
            >
              <option value="saved">My books</option>
              <option value="dex">MangaDex</option>
              {links.map((link) => (
                <option key={link} value={link}>
                  {new URL(link).hostname + new URL(link).pathname}
                </option>
              ))}
            </select>
            <select
              aria-label="Chapter language"
              value={lang}
              onChange={(e) => {
                setLang(e.target.value);
                saveSetting("lang", e.target.value);
                search(source, query, e.target.value);
              }}
            >
              <option value="en">English</option>
              <option value="vi">Tiếng Việt</option>
              <option value="ja">日本語</option>
              <option value="es">Español</option>
              <option value="fr">Français</option>
            </select>
            <input
              placeholder="Find manga"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" aria-label="Search manga">
              <Search />
            </button>
          </form>
          {source === "saved" &&
            !query &&
            recent &&
            lastBook &&
            lastChapter && (
              <button
                className="resume-book"
                disabled={busy}
                onClick={() => resume(lastBook, lastChapter, recent)}
              >
                <Cover src={lastBook.cover} />
                <span>
                  <small>Continue reading</small>
                  <strong>{lastBook.title}</strong>
                  <span>
                    {lastChapter.title === "Read now"
                      ? "CBZ"
                      : lastChapter.title}{" "}
                    · Page {recent.page} of {recent.count}
                  </span>
                  <progress max={recent.count} value={recent.page} />
                </span>
                <ChevronRight />
              </button>
            )}
          {!busy &&
            !error &&
            !shelf.length &&
            !(
              source === "saved" &&
              !query &&
              recent &&
              lastBook &&
              lastChapter
            ) && (
              <div className="shelf-empty">
                <BookOpen size={46} />
                <h2>
                  {source === "saved" && !query
                    ? "Your manga library"
                    : "No titles found"}
                </h2>
                <button
                  className="lib-primary"
                  onClick={() => {
                    setQuery("");
                    search("dex", "");
                  }}
                >
                  Browse MangaDex <ExternalLink />
                </button>
              </div>
            )}
          {!!shelf.length && (
            <h2 className="shelf-count">
              {source === "saved" ? "My books" : "Results"}{" "}
              <small>{shelf.length}</small>
            </h2>
          )}
          <div className="catalog-grid">
            {shelf.map((item) => (
              <button
                className="catalog-card"
                key={item.id}
                onClick={() => list(item)}
              >
                <Cover src={item.cover} />
                <span>{item.title}</span>
                <small>{item.source}</small>
              </button>
            ))}
          </div>
        </>
      )}
      {busy && <p role="status">Loading…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
