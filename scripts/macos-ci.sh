#!/usr/bin/env bash
# Without arguments run the same phases as the macOS Actions job.
set -euo pipefail
cd "$(dirname "$0")/.."
target="${CARGO_TARGET_DIR:-target}"
app="$target/release/bundle/macos/ani-desk.app"
binary="$app/Contents/MacOS/ani-desk"

preflight() {
  [[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || {
    echo 'This check builds the Apple Silicon bundle.' >&2
    return 1
  }
  local sdk
  sdk=$(xcrun --sdk macosx --show-sdk-version)
  [[ ${sdk%%.*} -ge 26 ]] || { echo 'macOS 26 SDK or newer required' >&2; return 1; }
  for tool in ffmpeg yt-dlp mpv; do
    command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; return 1; }
  done
  cargo fmt --all -- --check
  npm run check:icons
  npm run check:release-version -- "v$(node -p "require('./package.json').version")"
}

build_bundle() {
  CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_STRIP=symbols \
    npm run tauri -- build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}' -- --locked
}

verify_bundle() {
  test -x "$binary"
  lipo "$binary" -verify_arch arm64
  codesign --verify --deep --strict --verbose=2 "$app"
  plutil -lint "$app/Contents/Info.plist"
}

check_code() {
  cargo clippy --workspace --all-targets --locked -- -D warnings
  cargo test --workspace --locked
  node --test tests/*.test.mjs
  # Language downloads are interactive, so CI only compiles the bridge probe.
  swiftc src-tauri/src/Captions.swift tests/translation/main.swift -o "$target/translation-probe"
}

check_media() {
  cargo test -p ani-desk --locked offline_round_trip -- --ignored
  cargo test -p ani-desk --locked decodes_synthetic_hls_frames -- --ignored
}

# Isolate both the profile and the cleanup trap from the caller.
check_launch() (
  smoke=$(mktemp -d)
  HOME="$smoke" CFFIXED_USER_HOME="$smoke" "$binary" >"$smoke/launch.log" 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; rm -rf "$smoke"' EXIT
  for _ in {1..20}; do
    kill -0 "$pid" 2>/dev/null || { tail -30 "$smoke/launch.log"; exit 1; }
    if lsof -nP -a -p "$pid" -iTCP -sTCP:LISTEN | grep -q '127.0.0.1:'; then
      sleep 2
      kill -0 "$pid"
      echo 'Native startup and loopback media server passed'
      exit 0
    fi
    sleep 1
  done
  tail -30 "$smoke/launch.log"
  echo 'No playback listener after 20 seconds' >&2
  exit 1
)

if [[ $# -eq 0 ]]; then
  set -- preflight build verify launch test media
fi
for phase in "$@"; do
  echo "== macOS / $phase =="
  case "$phase" in
    preflight) preflight ;;
    build) build_bundle ;;
    verify) verify_bundle ;;
    launch) check_launch ;;
    test) check_code ;;
    media) check_media ;;
    *) echo "Unknown macOS CI phase: $phase" >&2; exit 2 ;;
  esac
done
