import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFeed, sortedPages, httpsUrl } from "../web/src/feeds.ts";
const base = "https://example.org/library/index.json";
test("Manga and video manifests resolve relative resources", () => {
  const f = parseFeed(
    JSON.stringify({
      books: [{ title: "Title", chapters: [{ pages: ["1.png", "2.png"] }] }],
      videos: [{ url: "/film.mp4" }],
    }),
    base,
  );
  assert.equal(f.books[0].cover, "https://example.org/library/1.png");
  assert.equal(f.videos[0].url, "https://example.org/film.mp4");
  assert.throws(() => httpsUrl("file:///private"));
});
test("M3U lists keep names and skip unsupported protocols, HLS stays a single stream", () => {
  assert.deepEqual(
    parseFeed("#EXTM3U\n#EXTINF:-1,Demo\nclip.webm\nfile:///home/file", base)
      .videos,
    [
      {
        title: "Demo",
        url: "https://example.org/library/clip.webm",
        cover: "",
      },
    ],
  );
  assert.equal(
    parseFeed("#EXTM3U\n#EXT-X-TARGETDURATION:2\na.ts\nb.ts", base).videos[0]
      .url,
    base,
  );
});
test("CBZ pages use numeric order and hide metadata", () => {
  assert.deepEqual(
    sortedPages(["10.jpg", "2.jpg", "__MACOSX/a.jpg", ".meta.png", "foo.xml"]),
    ["2.jpg", "10.jpg"],
  );
});
