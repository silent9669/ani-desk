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
  type LocalBook,
} from "./shelf";
import {
  httpsUrl,
  type Book,
  type Chapter,
  type Feed,
  type Video,
} from "./feeds";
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
  onSearch: (source: Source) => void;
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
        <div>
          <p>Library</p>
          <h1>Sources</h1>
        </div>
        <button onClick={() => onManga()}>
          <BookOpen /> Manga
        </button>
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
            <p>
              {kind === "feed"
                ? "Add a manga or video collection from a JSON or M3U feed. Saved URLs stay on this device."
                : "Paste a direct HTTPS video or playlist link. Use only media you can access and save."}
            </p>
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
          <h2>My feeds</h2>
          {!links.length && <p>Added collections will appear here.</p>}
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
              <h2>Video providers</h2>
              <div className="provider-list">
                {sources.map((s) => (
                  <button key={s.name} onClick={() => onSearch(s)}>
                    <span>
                      <strong>{s.name}</strong>
                      <small>
                        {s.language} · {s.status}
                      </small>
                    </span>
                    <Search />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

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
}: {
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
  const [rtl, setRtl] = useState(() => readSetting("rtl", false));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");
  const [refresh, setRefresh] = useState(0);
  const requests = useRef(0);
  const views = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(true);
  const [failed, setFailed] = useState(false);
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
    saveSetting("page:" + reading.key, reading.at);
    setFailed(false);
    views.current?.scrollTo(0, 0);
    function key(e: KeyboardEvent) {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key === "Escape") setReading(undefined);
      if (e.key === "ArrowRight") turn(rtl ? -1 : 1);
      if (e.key === "ArrowLeft") turn(rtl ? 1 : -1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [reading, rtl]);
  if (reading)
    return (
      <section className="reader">
        <header>
          <button
            aria-label="Close reader"
            onClick={() => setReading(undefined)}
          >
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
          <button onClick={() => setFit(!fit)}>
            {fit ? "Fit width" : "Fit page"}
          </button>
        </header>
        <div
          className="reader-canvas"
          ref={views}
          onClick={(e) =>
            turn((e.clientX < window.innerWidth / 2 ? -1 : 1) * (rtl ? -1 : 1))
          }
        >
          {failed ? (
            <p role="alert">
              Page unavailable. Reopen this chapter to refresh the link.
            </p>
          ) : (
            <img
              key={reading.at}
              alt={"Page " + (reading.at + 1)}
              referrerPolicy="no-referrer"
              className={fit ? "fit" : ""}
              src={reading.pages[reading.at]}
              onError={() => setFailed(true)}
            />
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
            chapters[chapters.indexOf(reading.chapter) + 1] && (
              <button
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
  const favorite = pinned.some((v) => v.id === book?.id);
  return (
    <section className="library-page">
      <header className="library-title">
        <div>
          <p>Library</p>
          <h1>Manga</h1>
        </div>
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
          {!busy && !error && !shelf.length && (
            <div className="shelf-empty">
              <BookOpen size={46} />
              <h2>
                {source === "saved" && !query
                  ? "Your manga library"
                  : "No titles found"}
              </h2>
              <p>
                Import a CBZ to read offline, or browse chapters by language.
              </p>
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
