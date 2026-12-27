# Source search and playback

This local macOS build uses [ani-desk 7c1afef](https://github.com/silent9669/ani-desk/tree/7c1afefe3f9e99c9bf97c9ee4b020d36b1eee5bf) and adapts the source parsers, HTTP helpers and subtitle conversion from [ani-tui 5.4.0](https://github.com/silent9669/ani-tui/tree/1f4435e5ccb997494ebc962a7c6dd0782e9dac3a). See [the MIT notice](ani-tui-LICENSE). The build keeps the upstream version number and update channel. Installing an upstream update may replace local changes.

## Watching

1. Select **Search**, then **English** or **Vietnamese**. **All sources** searches the selected language in parallel. Choose a provider to see only its results. The AniList section can also match a show by catalog ID, alternate names and exact normalized titles.
2. Select **Open** and an episode. If a source fails during resolution, the app looks for the same numbered episode through another source. A manually selected source goes first. The app skips ambiguous episode numbers.
3. After a playback error, choose **Retry** for the current session or **Switch source** to look for another stream at the same playback position. The desktop **mpv** button opens the active local session in a separate window. Leave ani-desk running while mpv is using the session. Progress after the handoff is not synchronized back from mpv.
4. The desktop bundle uses an existing mpv executable. It checks PATH and common Homebrew and macOS app locations. Set ANI_DESK_PLAYER to override detection. The browser edition uses its own built-in player and the HLS and DASH libraries.

## Providers

| Source | Language | Details |
| --- | --- | --- |
| Miruro | English, some Vietnamese | Soft subtitle and embedded subtitle HLS candidates |
| AniZone | English | Player JSON or media element and external subtitles |
| AnimeHay | Vietnamese | Site discovery, episode pages and HLS |
| VSMov | Vietnamese | API metadata, external captions and MPEG-TS segment normalization |

AllAnime, AnimeGG, MovieBox, KKPhim and OPhim remain configurable. HiAnime's old stub is excluded from the registry. No NguonC or MegaPlay integration is included. Provider status is a point-in-time check. Titles, tracks and host availability vary. The local checks encountered an OPhim search HTTP 404 and a failed AllAnime health probe. The sample config lists switches under `[sources]`. Disabling a source there takes effect on restart.

## Implementation

- `src/availability.rs` contains the shared wire types, provider matching, alias selection, language ordering and health checks. Tauri and the hosted API both call this module.
- `src/media.rs` maps HLS resources and DASH bases relative to the final URL after redirects. The two proxies keep separate session registries. The hosted server retains its account checks. Desktop resource URLs are random session-local identifiers. ASS and SRT captions become WebVTT text. ASS fonts, drawings and positioning are not reproduced.
- `web/src/sources.ts` handles grouping and episode resolution. `SearchStage.tsx` and `VideoPlayer.tsx` own the search and playback views.

## Reproduce the checks

Run from the repository root with Rust, Node 24 and npm. The synthetic test uses ffmpeg with libx264 and mpv. The live test requests provider metadata and playlists. It depends on the external sites and does not decode their episodes.

```sh
npm ci
npm run build
node --test tests/sources.test.mjs
cargo test --workspace --locked
cargo test --workspace --locked decodes_synthetic_hls_frames -- --ignored
cargo test --workspace --locked --test providers_live added_sources -- --ignored --nocapture
npm run tauri -- build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

The local Apple Silicon build is ad-hoc signed and has not been notarized by Apple. The hosted server was tested locally. No deployment is included.
