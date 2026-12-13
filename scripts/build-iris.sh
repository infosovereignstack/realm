#!/usr/bin/env bash
# Builds the Iris Wallet extension (NockBox, MIT) into app/assets/iris,
# which Realm loads as its wallet. Pinned to a known upstream commit; to
# update, change IRIS_REF, run this, and test the wallet tray.
set -euo pipefail
IRIS_REF="${IRIS_REF:-968905f}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/app/assets/iris"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git clone --quiet https://github.com/nockbox/iris.git "$WORK/iris"
git -C "$WORK/iris" checkout --quiet "$IRIS_REF"
(cd "$WORK/iris" && npm ci --ignore-scripts && npx vite build)
rm -rf "$OUT"
mkdir -p "$OUT"
cp -R "$WORK/iris/dist/." "$OUT/"
cp "$WORK/iris/LICENSE" "$OUT/LICENSE"
echo "nockbox/iris $(git -C "$WORK/iris" rev-parse HEAD)" > "$OUT/SOURCE"
# Realm's additions (see app/assets/iris-realm/realm-shim.js): the shim runs
# in the worker before Iris, and the bridge page relays to the main process.
cp "$ROOT/app/assets/iris-realm/"{realm-shim.js,realm-bridge.html,realm-bridge.js} "$OUT/"
# A fixed key gives Iris the same extension id wherever Realm is installed
# (otherwise Electron derives it from the folder, and moving Realm would
# hide the wallet). The id is pcigmbigaaeelbcekfkphaalnmcmgjef.
node -e '
  const fs = require("fs");
  const [manifest, key] = process.argv.slice(1);
  const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
  m.key = fs.readFileSync(key, "utf8").trim();
  fs.writeFileSync(manifest, JSON.stringify(m, null, 2) + "\n");
' "$OUT/manifest.json" "$ROOT/app/assets/iris-realm/manifest-key.txt"
{ echo "import './realm-shim.js';"; cat "$OUT/service-worker-loader.js"; } > "$WORK/loader.js"
mv "$WORK/loader.js" "$OUT/service-worker-loader.js"
echo "Iris built into $OUT"
