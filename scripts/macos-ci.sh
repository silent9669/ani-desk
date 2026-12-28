#!/usr/bin/env bash
# Run the same release build and post-build checks on a Mac or on Actions.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -s) == Darwin ]]
sdk=$(xcrun --sdk macosx --show-sdk-version)
[[ ${sdk%%.*} -ge 26 ]] || { echo 'macOS 26 SDK or newer required to test Liquid Glass'; exit 1; }
export CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_STRIP=symbols
cargo fmt --all -- --check
npm run check:icons
npm run check:release-version -- "v$(node -p "require('./package.json').version")"
npm run tauri -- build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}' -- --locked
app="${CARGO_TARGET_DIR:-target}/release/bundle/macos/ani-desk.app"
test -x "$app/Contents/MacOS/ani-desk"
lipo -verify_arch arm64 "$app/Contents/MacOS/ani-desk"
codesign --verify --deep --strict --verbose=2 "$app"
plutil -lint "$app/Contents/Info.plist"
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
# Interactive language packs are user-managed. Compile the standalone probe on CI.
swiftc src-tauri/src/Captions.swift tests/translation/main.swift -o "${CARGO_TARGET_DIR:-target}/translation-probe"
node --test tests/*.test.mjs
cargo test -p ani-desk --locked offline_round_trip -- --ignored
cargo test -p ani-desk --locked decodes_synthetic_hls_frames -- --ignored
smoke=$(mktemp -d)
HOME="$smoke" CFFIXED_USER_HOME="$smoke" "$app/Contents/MacOS/ani-desk" >"$smoke/launch.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; rm -rf "$smoke"' EXIT
for _ in {1..20}; do
  kill -0 "$pid" 2>/dev/null || { tail -30 "$smoke/launch.log"; exit 1; }
  if lsof -nP -a -p "$pid" -iTCP -sTCP:LISTEN | grep -q '127.0.0.1:'; then
    sleep 2
    kill -0 "$pid"
    echo "Native startup and loopback media server passed"
    exit 0
  fi
  sleep 1
done
echo 'No playback listener after 20 seconds'
exit 1
