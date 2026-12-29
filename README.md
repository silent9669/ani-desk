<div align="center">
  <img src="logo_curved.png" width="112" alt="">
  <h1>ani-desk</h1>
  <p>Watch films and anime with captions in your language, and read manga, on Mac, Windows, Linux and the web.</p>
  <p>
    <a href="https://github.com/silent9669/ani-desk/releases/latest"><b>Download</b></a> ·
    <a href="https://ani.dangphuc.me">Web app</a> ·
    <a href="docs/PLAYBACK.md">Guide</a> ·
    <a href="docs/HOMELAB_OPERATIONS.md">Self-hosting</a>
  </p>
  <p><a href="https://github.com/silent9669/ani-desk/actions/workflows/ci.yml"><img src="https://github.com/silent9669/ani-desk/actions/workflows/ci.yml/badge.svg" alt="CI status"></a> <a href="https://github.com/silent9669/ani-desk/actions/workflows/desktop.yml"><img src="https://github.com/silent9669/ani-desk/actions/workflows/desktop.yml/badge.svg" alt="Desktop build status"></a></p>
</div>

![Home on macOS with a featured show, a trending row and the navigation dock at the bottom](docs/screenshots/home.jpg)

## Install

| System | How |
| --- | --- |
| macOS 15 or later, Apple Silicon | `brew install --cask silent9669/ani-desk/ani-desk`, or the [DMG](https://github.com/silent9669/ani-desk/releases/latest) |
| Windows | `.exe` or `.msi` from [Releases](https://github.com/silent9669/ani-desk/releases/latest) |
| Linux | AppImage, `.deb` or `.rpm` from [Releases](https://github.com/silent9669/ani-desk/releases/latest) |
| Browser | [ani.dangphuc.me](https://ani.dangphuc.me), with an account from the server administrator |

Releases can be older than this page. For the newest build, open a passing [Desktop run](https://github.com/silent9669/ani-desk/actions/workflows/desktop.yml) and download it from **Artifacts**. CI builds are not notarized or code signed.

If macOS says the app is damaged, run `xattr -cr /Applications/ani-desk.app`.

The first launch asks for your language, caption style and theme. Run it again from **Settings → Run setup**.

## Watch

![Player showing an English caption with its Vietnamese translation, next to the subtitle settings](docs/screenshots/captions.jpg)

- **Search every source at once**, or pick one. If a source fails, ani-desk looks for the same episode on another.
- **Translate captions while you watch.** Open the caption menu and set **Auto-translate** once. ani-desk uses an existing track in your language when there is one.
- **Place captions where you can read them.** Change the size and background, or move them to the top when the picture already has subtitles at the bottom.
- **Next episode** is in the player, or press N.
- **Download** episodes on desktop and watch them offline.

On a Mac, translation runs on the device when Apple's language packs are installed. Otherwise caption text goes to Google, then MyMemory. You can choose a different engine, including your own LibreTranslate server. Text from downloaded videos and imported books stays on your computer. The [guide](docs/PLAYBACK.md#downloads-and-captions) lists where each engine sends text.

## Read

![Manga reader with two speech bubbles translated into Vietnamese](docs/screenshots/reader.jpg)

- Browse **MangaDex**, import **CBZ** or ZIP files, or add your own collection.
- Pick up at the last page you read, left to right or right to left.
- On macOS 26 or later, **translate pages** into Vietnamese or English. Text is found on the device. Hand-drawn lettering can be missed.

## Sources

| | |
| --- | --- |
| Films and documentaries | Internet Archive, NASA, Blender, PeerTube, Wikimedia Commons, MovieBox |
| Anime, English | Miruro, AniZone, AllAnime, AnimeGG |
| Vietnamese | AnimeHay, VSMov, KKPhim, OPhim (off by default) |
| Your own | M3U playlists, JSON feeds and direct video links |

Internet Archive results are limited to curated film collections with a public domain or Creative Commons license. ani-desk hosts no media. Third-party sources change without notice, and you are responsible for having the right to watch what you open.

## Looks at home on each system

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Navigation | AppKit Liquid Glass (macOS 26) | Fluent style | Adwaita style |
| Icons | SF Symbols | Segoe Fluent Icons | Your icon theme |
| Type | SF Pro | Segoe UI | Adwaita Sans or your system font |
| Window | Native title bar | Mica (Windows 11) | GTK |

The three share one interface and one Rust core. Windows and Linux use web controls styled to match, not WinUI or GTK widgets.

## Shortcuts

Use ⌘ on a Mac and Ctrl elsewhere.

| | |
| --- | --- |
| ⌘1 to ⌘6 | Home, Browse, My List, Downloads, Manga, Sources |
| ⌘F, ⌘, | Search, Settings |
| Space, ←, →, N | Play or pause, back 10 s, forward 10 s, next episode |
| M, F, Esc | Mute, full screen, close |
| ←, →, H | Turn the page, hide the reader controls |

## Build

You need Node.js 24 and stable Rust. A Mac also needs Xcode with the macOS 26 SDK. Linux needs the [Tauri packages](https://tauri.app/start/prerequisites/#linux).

```sh
npm ci
npm run tauri -- dev
```

```sh
node --test tests/*.test.mjs
cargo test --workspace --locked
pip install -r tests/e2e/requirements.txt && playwright install chromium
pytest tests/e2e/test_app.py
```

On a Mac, `scripts/macos-ci.sh` runs the full release check. For offline HLS and DASH, install `ffmpeg`, `yt-dlp` and `mpv`.

## Credits

Catalog data comes from [AniList](https://anilist.co/). Some source code is adapted from [ani-tui](https://github.com/silent9669/ani-tui) under its [MIT notice](docs/ani-tui-LICENSE).

Screenshots show *Sintel* © Blender Foundation and *Pepper&Carrot* by David Revoy, both CC BY, and AniList artwork that belongs to its owners.

[MIT license](LICENSE)
