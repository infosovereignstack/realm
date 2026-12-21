#!/usr/bin/env bash
# Publishes a finished Realm release to the public downloads repo,
# infosovereignstack/realm-releases, where Realm's updater looks for new
# versions (app/src/main/AppUpdater.ts). Run it after the private release
# has all its files: the Mac ones from your build, and the Windows and
# Linux ones from the release workflow.
#
#   scripts/publish-release.sh v0.0.12
set -euo pipefail
shopt -s nullglob
TAG="${1:?usage: scripts/publish-release.sh vX.Y.Z}"
PRIVATE=infosovereignstack/realm
PUBLIC=infosovereignstack/realm-releases
VERSION="${TAG#v}"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
gh release download "$TAG" --repo "$PRIVATE" --dir "$WORK"

# Every platform's installer and update file must be there.
for f in "Realm-$VERSION-arm64.dmg" "Realm-$VERSION-arm64-mac.zip" latest-mac.yml \
         "Realm-Setup-$VERSION.exe" latest.yml \
         "Realm-$VERSION.AppImage" latest-linux.yml \
         "Realm-$VERSION-arm64.AppImage" latest-linux-arm64.yml; do
  [ -f "$WORK/$f" ] || { echo "missing $f in the $TAG release" >&2; exit 1; }
done

# The Linux install script, as it is at the tag. Every release carries it, so
# releases/latest/download/install-realm.sh is always the current one.
gh api "repos/$PRIVATE/contents/scripts/install-realm.sh?ref=$TAG" --jq .content \
  | base64 -d > "$WORK/install-realm.sh"
grep -q '^#!/usr/bin/env bash' "$WORK/install-realm.sh" || { echo "couldn't get install-realm.sh at $TAG" >&2; exit 1; }

gh release view "$TAG" --repo "$PRIVATE" --json body --jq .body > "$WORK/notes.md"
gh release create "$TAG" "$WORK"/*.{dmg,zip,exe,AppImage,yml,blockmap} "$WORK/install-realm.sh" \
  --repo "$PUBLIC" --title "Realm $VERSION" --notes-file "$WORK/notes.md"
echo "Published $TAG to https://github.com/$PUBLIC/releases/tag/$TAG"
