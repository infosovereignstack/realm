#!/usr/bin/env bash
# Copy the %realm desk into a mounted desk on your ship's pier.
#
#   1. In your ship's dojo:
#        |new-desk %realm
#        |mount %realm
#   2. Here:
#        ./desks/install-realm.sh /path/to/your/pier
#   3. Back in the dojo:
#        |commit %realm
#        |install our %realm
#
# The desk is self-contained: its base libraries and marks come from
# Urbit 408k-2. Its kelvin is taken from your ship's %base, so a ship
# on another kelvin will tell you at commit time rather than here.
set -euo pipefail

PIER="${1:-}"
if [[ -z "$PIER" || ! -d "$PIER" ]]; then
  echo "usage: $0 /path/to/your/pier" >&2
  exit 1
fi
SRC="$(cd "$(dirname "$0")/realm" && pwd)"
DEST="$PIER/realm"

if [[ ! -d "$DEST" ]]; then
  echo "No $DEST. In the dojo first run:  |new-desk %realm  then  |mount %realm" >&2
  exit 1
fi
if [[ ! -f "$PIER/base/sys.kelvin" ]]; then
  echo "No $PIER/base/sys.kelvin. In the dojo run:  |mount %base" >&2
  exit 1
fi

echo "Replacing the contents of $DEST with the %realm desk..."
find "$DEST" -mindepth 1 -delete
cp -R "$SRC"/. "$DEST"/
cp "$PIER/base/sys.kelvin" "$DEST/sys.kelvin"

echo "Your ship's kelvin: $(cat "$DEST/sys.kelvin")"
echo
echo "Now in the dojo:"
echo "  |commit %realm"
echo "  |install our %realm"
