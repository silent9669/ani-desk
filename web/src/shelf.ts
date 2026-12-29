import { invoke } from "@tauri-apps/api/core";
import { isNativeRuntime } from "./api";
import type { Bubble } from "./page-tools";
import { defaultEngine, translateLines } from "./translate";
import {
  httpsUrl,
  parseFeed,
  sortedPages,
  type Book,
  type Chapter,
} from "./feeds";

export function readSetting<T>(key: string, fallback: T): T {
  try {
    return (
      JSON.parse(localStorage.getItem("shelf:" + key) || "null") ?? fallback
    );
  } catch {
    return fallback;
  }
}
export function saveSetting(key: string, value: unknown) {
  localStorage.setItem("shelf:" + key, JSON.stringify(value));
}
export async function getText(url: string) {
  if (isNativeRuntime())
    return invoke<string>("read_feed", { url: httpsUrl(url) });
  const response = await fetch(httpsUrl(url), {
    credentials: "omit",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const text = await response.text();
  if (text.length > 8 * 1024 * 1024) throw new Error("Feed is too large.");
  return text;
}
export async function getFeed(url: string) {
  return parseFeed(await getText(url), url);
}
const dex = async (path: string) =>
  JSON.parse(await getText("https://api.mangadex.org/" + path));
type MangaEntry = {
  id: string;
  attributes: { title: Record<string, string> };
  relationships: { type: string; attributes?: { fileName: string } }[];
};
export async function searchDex(q: string, lang: string): Promise<Book[]> {
  const params = new URLSearchParams({
    limit: "24",
    "includes[]": "cover_art",
    "contentRating[]": "safe",
    "availableTranslatedLanguage[]": lang,
  });
  if (q.trim()) {
    params.set("title", q.trim());
    params.set("order[relevance]", "desc");
  } else params.set("order[followedCount]", "desc");
  const response = await dex("manga?" + params);
  return response.data.map((item: MangaEntry) => {
    const image = item.relationships.find((r) => r.type === "cover_art")
      ?.attributes?.fileName;
    const titles = item.attributes.title;
    return {
      id: "dex:" + item.id,
      dex: item.id,
      title: titles[lang] || titles.en || Object.values(titles)[0],
      source: "MangaDex",
      cover: image
        ? "https://uploads.mangadex.org/covers/" +
          item.id +
          "/" +
          image +
          ".256.jpg"
        : "",
    };
  });
}
export async function getChapters(id: string, lang: string, offset: number) {
  const response = await dex(
    "manga/" +
      id +
      "/feed?translatedLanguage[]=" +
      lang +
      "&order[volume]=asc&order[chapter]=asc&limit=100&offset=" +
      offset,
  );
  const chapters: Chapter[] = [];
  for (const item of response.data) {
    const c = item.attributes;
    if (!c.pages || c.externalUrl) continue;
    chapters.push({
      offset,
      dex: item.id,
      title:
        [
          c.volume ? "Vol. " + c.volume : "",
          c.chapter ? "Ch. " + c.chapter : "",
          c.title,
        ]
          .filter(Boolean)
          .join(" · ") || "Chapter",
    });
  }
  return { chapters, more: response.total > offset + response.limit };
}
export async function getPages(c: Chapter): Promise<string[]> {
  if (c.pages) return c.pages;
  const { baseUrl, chapter } = await dex("at-home/server/" + c.dex);
  return chapter.data.map((file: string) =>
    httpsUrl("/data/" + chapter.hash + "/" + encodeURIComponent(file), baseUrl),
  );
}

export type LocalBook = { id: string; title: string; images: Blob[] };
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("ani-desk.reader", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("books", { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}
export async function storeBook(value: LocalBook | string) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("books", "readwrite");
      const store = tx.objectStore("books");
      if (typeof value === "string") store.delete(value);
      else store.put(value);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function localBooks(): Promise<LocalBook[]> {
  const db = await database();
  try {
    return await new Promise<LocalBook[]>((resolve, reject) => {
      const request = db.transaction("books").objectStore("books").getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  } finally {
    db.close();
  }
}
export async function importArchive(file: File) {
  if (file.size > 256 * 1024 * 1024)
    throw new Error("Choose a CBZ under 256 MB.");
  const { unzip } = await import("fflate");
  const input = new Uint8Array(await file.arrayBuffer());
  let bytes = 0,
    count = 0;
  const files = await new Promise<Record<string, Uint8Array>>(
    (resolve, reject) => {
      unzip(
        input,
        {
          filter: (f) => {
            if (!sortedPages([f.name]).length) return false;
            bytes += f.originalSize;
            count++;
            return bytes <= 384 * 1024 * 1024 && count <= 1200;
          },
        },
        (err, data) => (err ? reject(err) : resolve(data)),
      );
    },
  );
  if (bytes > 384 * 1024 * 1024 || count > 1200)
    throw new Error("This archive is too large to unpack.");
  const images = sortedPages(Object.keys(files)).map(
    (name) =>
      new Blob([new Uint8Array(files[name])], {
        type:
          "image/" +
          name.split(".").pop()!.toLowerCase().replace(/^jpg$/, "jpeg"),
      }),
  );
  if (!images.length) throw new Error("This CBZ contains no image pages.");
  await storeBook({
    id: crypto.randomUUID(),
    title: file.name.replace(/\.(cbz|zip)$/i, ""),
    images,
  });
}

export async function translatePage(page: string, to: string) {
  // Imported pages are blobs. Send their bytes, but let Rust fetch remote pages.
  const imported = page.startsWith("blob:");
  if (imported) {
    const blob = await (await fetch(page)).blob();
    page = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  const { bubbles, source } = await invoke<{
    bubbles: Bubble[];
    source: string;
  }>("read_page", { page });
  if (!bubbles.length || source.slice(0, 2) === to) return [];
  const engine = defaultEngine(readSetting("captionEngine", ""));
  const lines = await translateLines(
    engine,
    { from: source, to, lines: bubbles.map((b) => b.text) },
    readSetting("captionEndpoint", ""),
    imported,
  );
  return bubbles.map((bubble, i) => ({ ...bubble, text: lines[i] }));
}
