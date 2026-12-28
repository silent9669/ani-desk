<div align="center">
  <img src="logo_curved.png" width="88" alt="">
  <h1>ani-desk</h1>
  <p>Find an episode, watch with English or Vietnamese captions, and pick up a manga where you left off.</p>
  <p>
    <a href="https://github.com/silent9669/ani-desk/actions/workflows/ci.yml"><img src="https://github.com/silent9669/ani-desk/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
    <a href="https://github.com/silent9669/ani-desk/releases/latest">Downloads</a> ·
    <a href="https://ani.dangphuc.me">Web app</a> ·
    <a href="docs/PLAYBACK.md">Playback guide</a> ·
    <a href="docs/HOMELAB_OPERATIONS.md">Self-hosting</a>
  </p>
</div>

![Home with a featured film, watch options and a row of trending titles](docs/screenshots/home.jpg)

## Get started

| Platform | Installation |
| --- | --- |
| macOS | Download the [DMG](https://github.com/silent9669/ani-desk/releases/latest) or run `brew install --cask silent9669/ani-desk/ani-desk`. |
| Windows | Open the `.msi` or `.exe` from [Releases](https://github.com/silent9669/ani-desk/releases/latest). |
| Linux | Choose an AppImage, Debian or RPM package from [Releases](https://github.com/silent9669/ani-desk/releases/latest). |
| Browser | Sign in to [ani.dangphuc.me](https://ani.dangphuc.me) with an account from the server administrator. |

Published packages can lag behind this branch. To try the latest Apple Silicon build, open a successful [CI run](https://github.com/silent9669/ani-desk/actions/workflows/ci.yml) and download **ani-desk-macOS-arm64** under **Artifacts**. Extract the artifact, verify the inner ZIP with `shasum -a 256 -c ani-desk-macOS-arm64.zip.sha256`, then open that ZIP. CI builds are ad-hoc signed and have no Apple notarization.

## Watch with subtitles

1. Choose **Watch options** on a title or open **Sources**. Filter by **Engsub** or **Vietsub**. **CC tracks** narrows the list to providers that can supply separate subtitles. Track availability varies by episode.
2. Open an episode and select **CC**. Pick a track or import an SRT or WebVTT file. On macOS 26 or later, choose **Auto-translate → Tiếng Việt** or **English**. The player uses matching dialogue first and translates another recognized track when needed.
3. Leave **Keep original text** enabled for two lines. To change providers after a playback error, choose **Switch source**. The player looks for the same episode number and keeps your position.

| Filter providers | Read both languages |
| --- | --- |
| ![Sources filtered to Vietsub providers with separate caption support](docs/screenshots/providers.png) | ![Player with an English cue, Vietnamese translation and CC controls](docs/screenshots/captions.png) |

Apple Translation runs on the Mac. Download both languages in **System Settings → General → Language & Region → Translation Languages** before going offline. Choosing LibreTranslate and starting a manual translation sends caption text to the server you enter. Offline files allow only on-device or localhost translation. Speech and subtitles embedded in the picture cannot be translated.

**Offline video** · On desktop, download an episode and open **Downloads** to play it. Keep the files in `~/Downloads/ani-desk` together with their caption sidecars. For HLS remuxing, DASH downloads and optional external playback on macOS, install `brew install ffmpeg yt-dlp mpv`. Browser downloads use the browser’s download manager.

## Read manga

![Manga library with seven local CBZ books and a shortcut to resume on page five](docs/screenshots/library.png)

In **Manga**, choose **MangaDex** and a chapter language, import a CBZ or ZIP for offline reading, or add a [custom collection](docs/PLAYBACK.md#manga-and-custom-sources) in **Sources**. Saving an online title bookmarks it. Its pages still need a connection.

Use **Continue reading** to reopen your last chapter and page. Click the left or right side to turn the page. Click the middle or press **H** to hide the controls. The reader remembers fit and reading direction. Imported books are stored in the app or browser profile, so keep your original archives before clearing that data.

<sub>Screenshots show the shared UI in Chromium with a test profile, sample provider states, AniList catalog artwork, an illustrative caption response and original CBZ covers. On macOS 26 and later, builds made with the macOS 26 SDK or newer use native AppKit Liquid Glass navigation and system SF Symbols.</sub>

## Keyboard shortcuts

| Action | macOS |
| --- | --- |
| Home, Browse, My List, Downloads, Manga, Sources | ⌘1 through ⌘6 |
| Search or Settings | ⌘F or ⌘, |
| Play or pause, seek ten seconds | Space, ← or → |
| Mute or toggle fullscreen | M or F |
| Turn a page, hide reader controls | ← or →, H |
| Close the active panel, player or reader | Esc |

## Build and test

Use Node.js 24, npm and stable Rust. The native Apple Silicon check also needs Xcode with the macOS 26 SDK or newer, rustfmt, Clippy and the media tools above.

```sh
npm ci
npm run build
node --test tests/*.test.mjs
cargo test --locked -p ani-desk-core -p ani-desk-server
```

For a local Mac debug build, run `./script/build_and_run.sh --verify`. It stops an existing ani-desk process, builds a debug app and checks that it stays open. For the CI build, run `scripts/macos-ci.sh`. The bundle is written to `target/release/bundle/macos/ani-desk.app` unless you set `CARGO_TARGET_DIR`.

| CI job | What it checks |
| --- | --- |
| macOS | Build, ARM64 architecture, signature, startup, translation bridge, media decoding, offline playback and the extracted ZIP. |
| Quality and hosted API | Metadata, screenshot links, frontend tests, Rust formatting, Clippy, server tests and authenticated library operations. |
| Browser | Desktop and mobile flows in Chromium. Failed tests retain screenshots and traces for five days. |
| Container | Deployment scripts, Compose configuration and the packaged web client and server. |
| Dependencies | npm and Rust dependency advisories. |

To rerun individual Mac phases, use `scripts/macos-ci.sh verify launch` after a build. To run browser tests in a Python virtual environment, install the test dependencies and Chromium first.

```sh
python -m pip install -r tests/e2e/requirements.txt
python -m playwright install chromium
pytest tests/e2e/test_app.py -q
```

[CI](.github/workflows/ci.yml) runs for pull requests and pushes to `master`, and can be started manually. Live provider probes are [separate checks](docs/PLAYBACK.md#reproduce-the-checks) because availability changes. The [release workflow](.github/workflows/release.yml) handles publishing.

## Credits and license

ani-desk uses [AniList](https://anilist.co/) catalog data and adapts provider code from [ani-tui](https://github.com/silent9669/ani-tui). See the [ani-tui notice](docs/ani-tui-LICENSE) and [MIT license](LICENSE). Artwork belongs to its respective owners.
