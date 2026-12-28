export type Chapter = {
  title: string;
  offset?: number;
  pages?: string[];
  dex?: string;
};
export type Book = {
  title: string;
  id: string;
  cover: string;
  chapters?: Chapter[];
  dex?: string;
  source: string;
};
export type Video = { title: string; url: string; cover?: string };
export type Feed = { books: Book[]; videos: Video[] };
export function httpsUrl(value: unknown, base?: string) {
  if (typeof value !== "string" || !value.trim())
    throw new Error("Missing URL.");
  const url = new URL(value.trim(), base);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Use HTTPS URLs without embedded credentials.");
  return url.href;
}
export function parsePlaylist(text: string, base: string): Video[] {
  if (/^#EXT-X-/m.test(text))
    return [{ title: "HLS stream", url: httpsUrl(base) }];
  let title = "",
    cover = "";
  const videos: Video[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#EXTINF:")) {
      title = line.slice(line.indexOf(",") + 1);
      cover = line.match(/tvg-logo="(https:\/\/[^"]+)"/)?.[1] || "";
    } else if (line && !line.startsWith("#")) {
      try {
        const url = httpsUrl(line, base);
        videos.push({ title: title || new URL(url).hostname, url, cover });
      } catch {
        /* ignore non-HTTPS entries */
      }
      title = "";
      cover = "";
    }
    if (videos.length === 2000) break;
  }
  return videos;
}
export function parseFeed(text: string, base: string): Feed {
  if (text.trimStart().startsWith("#EXTM3U"))
    return { books: [], videos: parsePlaylist(text, base) };
  const data = JSON.parse(text);
  const books: Book[] = [];
  const videos: Video[] = [];
  if (Array.isArray(data.books))
    for (const b of data.books.slice(0, 500)) {
      if (!b?.title || !Array.isArray(b.chapters)) continue;
      const chapters: Chapter[] = [];
      for (const c of b.chapters) {
        if (!Array.isArray(c?.pages) || !c.pages.length) continue;
        chapters.push({
          title: String(c.title || "Chapter " + (chapters.length + 1)),
          pages: c.pages.map((v: unknown) => httpsUrl(v, base)),
        });
      }
      if (chapters.length)
        books.push({
          title: String(b.title),
          id: base + "#" + String(b.id || b.title),
          source: new URL(base).hostname,
          cover: b.cover ? httpsUrl(b.cover, base) : chapters[0].pages![0],
          chapters,
        });
    }
  if (Array.isArray(data.videos))
    for (const v of data.videos.slice(0, 2000)) {
      videos.push({
        title: String(v.title || "Video"),
        url: httpsUrl(v.url, base),
        cover: v.cover ? httpsUrl(v.cover, base) : "",
      });
    }
  if (!books.length && !videos.length)
    throw new Error("No readable titles in this feed.");
  return { books, videos };
}
export function sortedPages(names: string[]) {
  return names
    .filter(
      (n) =>
        !n.includes("__MACOSX") &&
        !n.split("/").some((p) => p.startsWith(".")) &&
        /\.(png|jpe?g|webp|avif|gif)$/i.test(n),
    )
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}
