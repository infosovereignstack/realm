#!/usr/bin/env bash
# Build Realm as an installable .dmg on an Apple Silicon Mac.
#
#   ./scripts/build-mac.sh
#
# Needs: macOS on Apple Silicon, Node 22 or newer (brew install node),
# and an internet connection (npm registry, and GitHub for Electron).
# No Xcode or compiler is needed: the SQLite modules ship prebuilt.
#
# The app is ad-hoc signed, not notarized. Built on your own Mac it opens
# normally; copied to another Mac, right-click > Open the first time.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" || "$(uname -m)" != "arm64" ]]; then
  echo "This script builds the Apple Silicon (arm64) dmg and must run on that Mac." >&2
  exit 1
fi
if ! command -v node >/dev/null; then
  echo "Node is missing. Install it with: brew install node" >&2
  exit 1
fi
if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)'; then
  echo "Node 22 or newer is required (found $(node -v)). brew upgrade node" >&2
  exit 1
fi
if ! command -v yarn >/dev/null; then
  echo "Installing Yarn 1..."
  npm install -g yarn
fi

export SENTRYCLI_SKIP_DOWNLOAD=1

echo "==> Installing dependencies (no install scripts)"
yarn install --ignore-scripts --network-timeout 600000

echo "==> Linking the monorepo's internal packages"
# Each workspace's postinstall normally does this; scripts were skipped above.
npx preconstruct dev

echo "==> Fetching the Electron binary"
node node_modules/electron/install.js

echo "==> Installing the packaged app's own modules"
(cd app/release/app && yarn install --ignore-scripts --network-timeout 600000)

echo "==> Building and packaging"
cd app
# Optional: INSTALL_MOON=~sampel-palnet:realm makes onboarding install the
# %realm desk from that ship when it isn't on yours yet.
yarn package:mac:local

DMG=$(ls -t release/build/*.dmg 2>/dev/null | head -1 || true)
if [[ -n "$DMG" ]]; then
  echo
  echo "Done: app/$DMG"
  open -R "$DMG"
else
  echo "No dmg was produced; see the output above." >&2
  exit 1
fi
