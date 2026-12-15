#!/bin/sh
# Build and publish a Ghost release in one command.
#
#   sh scripts/release.sh            build dist/Ghost-<next>-arm64.dmg and publish it as v<next>
#   sh scripts/release.sh --dry-run  print the next version and the commands, change nothing
#
# <next> is one patch above the higher of package.json's version and the latest
# d2tsoul/botdeck release tag. The version bump only exists for the build: an
# EXIT trap restores package.json, package-lock.json and tsconfig.json on
# success, failure and interrupt, so the tree is clean afterwards.
# $GHOST_MILESTONE, when set, opens the release notes before GitHub's generated notes.

set -u

REPO="d2tsoul/botdeck"
RESTORE_FILES="package.json package-lock.json tsconfig.json"

die() {
  echo "release: $*" >&2
  exit 1
}

# step <name> <command...>: run a command, naming the step if it fails.
step() {
  name=$1
  shift
  echo "release: $name"
  "$@" || die "step '$name' failed"
}

DRY_RUN=0
case "${1:-}" in
  "") ;;
  --dry-run) DRY_RUN=1 ;;
  *) die "unknown argument '$1' (usage: sh scripts/release.sh [--dry-run])" ;;
esac

cd "$(dirname "$0")/.." || die "cannot cd to the repository root"

# --- Preconditions: nothing is built or touched unless these pass. -----------
branch=$(git rev-parse --abbrev-ref HEAD) || die "not a git repository"
[ "$branch" = "main" ] || die "refusing to release from branch '$branch'; check out main first"
dirty=$(git status --porcelain) || die "git status failed"
if [ -n "$dirty" ]; then
  echo "$dirty" >&2
  die "refusing to release with uncommitted changes; commit or discard them first"
fi

# --- Work out the version. ----------------------------------------------------
pkg_version=$(node -p 'require("./package.json").version') || die "cannot read package.json version"
if ! latest_tag=$(gh release view -R "$REPO" --json tagName -q .tagName 2>.release-gh-err); then
  if grep -qi "release not found" .release-gh-err; then
    latest_tag=""
  else
    cat .release-gh-err >&2
    rm -f .release-gh-err
    die "step 'read latest release tag' failed"
  fi
fi
rm -f .release-gh-err
next=$(node scripts/next-version.mjs "$pkg_version" "$latest_tag") || die "step 'compute next version' failed"

sha=$(git rev-parse HEAD) || die "cannot resolve HEAD"
[ ${#sha} -eq 40 ] || die "expected a full 40-character SHA for --target, got '$sha'"
tag="v$next"
dmg="dist/Ghost-$next-arm64.dmg"

# gh release create arguments; --notes only when there is a milestone, so an
# empty $GHOST_MILESTONE leaves no blank heading above the generated notes.
set -- "$tag" "$dmg" -R "$REPO" --target "$sha" --title "Ghost $next"
if [ -n "${GHOST_MILESTONE:-}" ]; then
  set -- "$@" --notes "$GHOST_MILESTONE"
fi
set -- "$@" --generate-notes

echo "release: next version $next (package.json $pkg_version, latest release ${latest_tag:-none})"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "release: dry run, would run:"
  echo "  npm version $next --no-git-tag-version"
  echo "  npm run dist:mac"
  echo "  test -f $dmg"
  printf '  gh release create'
  for arg in "$@"; do
    case "$arg" in
      *[!A-Za-z0-9._/:=-]*) printf " '%s'" "$(printf '%s' "$arg" | sed "s/'/'\\\\''/g")" ;;
      *) printf ' %s' "$arg" ;;
    esac
  done
  printf '\n'
  exit 0
fi

# --- Real run. From here on the EXIT trap owns cleanup. -----------------------
publishing=0
on_exit() {
  status=$?
  trap - EXIT INT TERM
  if [ "$status" -ne 0 ] && [ "$publishing" -eq 1 ]; then
    if gh release view "$tag" -R "$REPO" >/dev/null 2>&1; then
      echo "release: removing half-made release $tag" >&2
      gh release delete "$tag" -R "$REPO" --cleanup-tag -y >&2 ||
        echo "release: could not delete $tag; remove it by hand" >&2
    elif gh api "repos/$REPO/git/ref/tags/$tag" >/dev/null 2>&1; then
      echo "release: removing orphan tag $tag" >&2
      gh api -X DELETE "repos/$REPO/git/refs/tags/$tag" >&2 ||
        echo "release: could not delete tag $tag; remove it by hand" >&2
    fi
  fi
  # shellcheck disable=SC2086
  git checkout -- $RESTORE_FILES || echo "release: could not restore $RESTORE_FILES" >&2
  exit "$status"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

step "npm version $next" npm version "$next" --no-git-tag-version
step "npm run dist:mac" npm run dist:mac
[ -f "$dmg" ] || die "step 'check $dmg' failed: the build did not produce it"
publishing=1
step "gh release create $tag" gh release create "$@"
publishing=0

echo "release: published $tag ($dmg) at $sha"
