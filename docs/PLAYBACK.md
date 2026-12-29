# Source search and playback

This local macOS build uses [ani-desk 7c1afef](https://github.com/silent9669/ani-desk/tree/7c1afefe3f9e99c9bf97c9ee4b020d36b1eee5bf) and adapts the source parsers, HTTP helpers and subtitle conversion from [ani-tui 5.4.0](https://github.com/silent9669/ani-tui/tree/1f4435e5ccb997494ebc962a7c6dd0782e9dac3a). See [the MIT notice](ani-tui-LICENSE). The build keeps the upstream version number and update channel. Installing an upstream update may replace local changes.

## Watching

1. Select **Search**, then **English** or **Vietnamese**. **All sources** searches the selected language in parallel. Choose a provider to see only its results. The AniList section can also match a show by catalog ID, alternate names and exact normalized titles.
2. Select **Open** and an episode. If a source fails during resolution, the app looks for the same numbered episode through another source. A manually selected source goes first. The app skips ambiguous episode numbers.
3. After a playback error, choose **Retry** for the current session or **Switch source** to look for another stream at the same playback position. The desktop **mpv** button opens the active local session in a separate window. Press **Next episode** or N to continue the series. Leave ani-desk running while mpv is using the session. Progress after the handoff is not synchronized back from mpv.
4. The desktop bundle uses an existing mpv executable. It checks PATH and common Homebrew and macOS app locations. Set ANI_DESK_PLAYER to override detection. The browser edition uses its own built-in player and the HLS and DASH libraries.

## Providers

| Source | Language | Details |
| --- | --- | --- |
| Miruro | English, some Vietnamese | Soft subtitle and embedded subtitle HLS candidates |
| AniZone | English, Vietnamese when available | Player JSON or media element and external subtitles |
| AnimeHay | Vietnamese | Site discovery, episode pages and HLS |
| VSMov | Vietnamese, English when available | API metadata, external captions and MPEG-TS segment normalization |
| Wikimedia Commons | English, Vietnamese | Search captioned files, with a file title fallback if full-text search is busy |
| PeerTube | Multilingual | Public videos, playlists, progressive files and available caption tracks on peertube.tv |
| Blender | Multilingual | Public videos on video.blender.org |
| Internet Archive | English | Films from curated collections that carry a public domain or Creative Commons license, with SRT or WebVTT files |
| NASA | English | Documentaries and mission films, with captions when NASA supplies them |

AllAnime, AnimeGG, MovieBox, KKPhim and OPhim remain configurable. OPhim is off by default. HiAnime's old stub is excluded from the registry. No NguonC or MegaPlay integration is included. Provider status is a point-in-time check. Titles, tracks and host availability vary. The local checks encountered an OPhim search HTTP 404 and a failed AllAnime health probe. The sample config lists switches under `[sources]`. Disabling a source there takes effect on restart.

## Downloads and captions

On a Mac, install the optional media tools with `brew install ffmpeg yt-dlp mpv`. Use the episode download button, wait for completion, then select the item in **Downloads** to play it locally. Keep the saved files and their caption sidecars together in Downloads/ani-desk. FFmpeg remuxes compatible HLS into MP4. DASH downloads also require yt-dlp. Direct files retain their codecs. Live, encrypted or DRM-protected media and some codec combinations cannot be saved or played. Try mpv if the system player lacks a decoder.

Use **Sources → Engsub / Vietsub** to narrow the provider list. **CC tracks** selects providers capable of returning separate subtitles. A provider may offer only burned-in subtitles or a different language on a particular episode.

Choose **CC → Auto-translate → Tiếng Việt** or **English** once. This preference persists across episodes, including downloads. The player prefers matching dialogue, then translates another recognized language. A later matching track replaces translation. Selecting a track or stopping translation manually overrides automation for the current video.

Auto-translate uses the engine selected below it.

| Engine | Where text goes |
| --- | --- |
| Apple, then Google (Mac default) | Stays on the Mac when Apple Translation has both languages. Otherwise it goes to the online services below. |
| Apple · On device | Stays on the Mac. |
| Google, then MyMemory (default elsewhere) | Google's public web endpoints, then MyMemory if Google refuses. No account or key. |
| LibreTranslate | The server you enter. |

The Google endpoints are undocumented, so Google can limit or change them. Text from downloaded videos and imported books stays on this computer: only Apple Translation or a LibreTranslate server on localhost can translate it.

**Size**, **Position** and **Background** apply to every source and are remembered. Move captions to the top when a source has subtitles burned into the bottom of the picture. Signs that a subtitle file places at the top stay there. Picture in Picture uses the system caption style.

In the built-in player select **CC**, choose a timed text track or import SRT/WebVTT, set the source and target languages and click **Translate captions**. Translation follows playback and seeks. Disable **Keep original text** for translated lines only. Stop translation to restore the original cues. This works on text captions, including saved sidecars. Audio, burned-in subtitles and external mpv windows are outside this feature.

Apple Translation uses installed language packs on macOS 26 or newer. Download the languages in System Settings → General → Language & Region before going offline. A LibreTranslate endpoint must accept an array of strings in `q`.

## Manga and custom sources

In **Manga** select MangaDex and a language, then search or browse. Only chapters readable through the API are listed. Save a book to keep a shortcut. Remote pages still need internet access. For offline reading import a CBZ or ZIP containing page images. The app stores imported books in IndexedDB and remembers the last page of each chapter. Clearing app or browser site data deletes these copies. Arrow keys follow the selected reading direction. Click either side to turn a page. Click the center or press H to hide and restore the reader controls.

On macOS 26 or later, use the translate menu in the reader to replace a page's text with Vietnamese or English. Vision reads Japanese, Korean, Chinese, English and Vietnamese on the Mac, then the caption engine translates each speech bubble. Stylized lettering and sound effects can be missed.

 Escape closes the reader. **Continue reading** reopens the last chapter and page for MangaDex, a saved custom book or an imported CBZ. The reader remembers the fit and direction settings.

In **Sources**, add a public HTTPS address for an extended M3U playlist or a JSON feed. You can also play a direct video URL. The desktop reader accepts up to 8 MiB of feed data. Browser builds require CORS from the source. Use trusted sources, since viewing a title requests its artwork and content directly. URLs are stored locally. Avoid including secrets in them.

Example JSON with paths relative to the feed URL

```json
{
  "videos": [{"title": "Demo", "url": "video/demo.mp4"}],
  "books": [{
    "id": "sample",
    "title": "Sample comic",
    "cover": "cover.jpg",
    "chapters": [{"title": "Chapter 1", "pages": ["01.jpg", "02.jpg"]}]
  }]
}
```

## Implementation

- `src/availability.rs` contains the shared wire types, provider matching, alias selection, language ordering and health checks. Tauri and the hosted API both call this module.
- `src/media.rs` maps HLS resources and DASH bases relative to the final URL after redirects. The two proxies keep separate session registries. The hosted server retains its account checks. Desktop resource URLs are random session-local identifiers. ASS and SRT captions become WebVTT text. ASS fonts, drawings and positioning are not reproduced.
- `web/src/sources.ts` handles grouping and episode resolution. `SearchStage.tsx` and `VideoPlayer.tsx` own the search and playback views.

## Reproduce the checks

Run from the repository root with Rust, Node 24 and npm. The synthetic test uses ffmpeg with libx264 and mpv. The live test requests provider metadata and playlists. It depends on the external sites and does not decode their episodes.

```sh
npm ci
npm run build
node --test tests/*.test.mjs
cargo test --workspace --locked
cargo test --workspace --locked decodes_synthetic_hls_frames -- --ignored
cargo test --workspace --locked --test providers_live added_sources -- --ignored --nocapture
npm run tauri -- build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

For the Apple Silicon CI job, install Xcode with the macOS 26 SDK, Node 24, Rust with Clippy and rustfmt, and the media tools above. Run `npm ci` and `scripts/macos-ci.sh`. The script builds the bundle and checks the signature, metadata, tests, synthetic media and startup. Run `target/translation-probe` separately to check the English to Vietnamese bridge on a Mac with both languages installed.

The local Apple Silicon build is ad-hoc signed and has not been notarized by Apple. The hosted server was tested locally. No deployment is included.
