#!/usr/bin/env bash
# One-line Ghost installer for macOS:
#   curl -fsSL https://raw.githubusercontent.com/d2tsoul/botdeck/main/scripts/install-mac.sh | bash
# Downloads the latest Ghost .dmg from GitHub Releases, copies Ghost.app into
# Applications, clears the Gatekeeper quarantine flag and opens Ghost.
set -euo pipefail

REPO="d2tsoul/botdeck"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
fail() {
  printf '\033[31mError:\033[0m %s\n' "$*" >&2
  exit 1
}

if [ "$(uname -s)" != "Darwin" ]; then
  fail "Ghost's installer only works on macOS."
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ghost-install.XXXXXX")"
MOUNT_POINT=""

cleanup() {
  if [ -n "$MOUNT_POINT" ] && [ -d "$MOUNT_POINT" ]; then
    hdiutil detach "$MOUNT_POINT" -quiet >/dev/null 2>&1 || hdiutil detach "$MOUNT_POINT" -force -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR" 2>/dev/null || true
}
trap cleanup EXIT

say "Looking up the latest Ghost release…"
RELEASE_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL")" ||
  fail "Couldn't reach GitHub. Check your internet connection and try again."

DMG_URLS="$(printf '%s\n' "$RELEASE_JSON" |
  grep -o '"browser_download_url": *"[^"]*\.dmg"' |
  sed -E 's/.*"(https:[^"]*)"$/\1/' || true)"
DMG_URL="$(printf '%s\n' "$DMG_URLS" | grep -E '/Ghost-[^/]*-arm64\.dmg$' | head -n 1 || true)"
if [ -z "$DMG_URL" ]; then
  DMG_URL="$(printf '%s\n' "$DMG_URLS" | head -n 1)"
fi
[ -n "$DMG_URL" ] || fail "The latest release doesn't include a .dmg download."

DMG_PATH="$TMP_DIR/$(basename "$DMG_URL")"
say "Downloading $(basename "$DMG_URL")…"
curl -fL --progress-bar -o "$DMG_PATH" "$DMG_URL" || fail "The download didn't finish. Please try again."

say "Opening the disk image…"
MOUNT_POINT="$TMP_DIR/mount"
mkdir -p "$MOUNT_POINT"
hdiutil attach "$DMG_PATH" -nobrowse -readonly -quiet -mountpoint "$MOUNT_POINT" ||
  fail "macOS couldn't open the downloaded disk image."

SOURCE_APP="$MOUNT_POINT/Ghost.app"
[ -d "$SOURCE_APP" ] || fail "Ghost.app wasn't found inside the disk image."

if [ -w "/Applications" ]; then
  APPS_DIR="/Applications"
else
  APPS_DIR="$HOME/Applications"
  mkdir -p "$APPS_DIR"
fi
TARGET_APP="$APPS_DIR/Ghost.app"

say "Installing Ghost into $APPS_DIR…"
if [ -d "$TARGET_APP" ]; then
  osascript -e 'tell application "Ghost" to quit' >/dev/null 2>&1 || true
  rm -rf "$TARGET_APP"
fi
ditto "$SOURCE_APP" "$TARGET_APP"

say "Allowing Ghost to open (clearing the macOS download warning)…"
xattr -cr "$TARGET_APP"

say "Launching Ghost…"
open -a "$TARGET_APP"

say "Done! Ghost is installed in $APPS_DIR."
