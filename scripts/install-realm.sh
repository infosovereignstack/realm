#!/usr/bin/env bash
# Installs Realm on Linux, for the person running it (no sudo).
#
#   curl -fsSL https://github.com/infosovereignstack/realm-releases/releases/latest/download/install-realm.sh | bash
#
# It downloads the AppImage for this machine (x86_64 or aarch64), checks it
# against the release's checksum, puts it in ~/.local/share/realm, and adds
# Realm to the app launcher with its icon and as the handler for realm://
# links. On Hyprland (Omarchy or plain) it can also open Realm at login and
# with Super+Shift+R. Realm keeps updating itself, as it does everywhere.
#
# Run it again to repair an install. Options:
#   --autostart / --no-autostart   open Realm when you log in to Hyprland
#   --shortcut "SUPER SHIFT, R"    the key to open Realm (Hyprland)
#   --no-shortcut                  no key
#   --yes                          take the defaults without asking
#   --uninstall                    remove Realm (your settings and accounts stay)
set -euo pipefail

FEED="${REALM_FEED:-https://github.com/infosovereignstack/realm-releases/releases/latest/download}"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
DIR="$DATA_HOME/realm"
APPIMAGE="$DIR/Realm.AppImage"   # no version in the name, so updates replace it in place
LAUNCHER="$HOME/.local/bin/realm"
DESKTOP="$DATA_HOME/applications/realm.desktop"
ICONS="$DATA_HOME/icons/hicolor"
HYPR="$CONFIG_HOME/hypr"
BEGIN="# >>> Realm (install-realm.sh) >>>"
END="# <<< Realm (install-realm.sh) <<<"

autostart="" shortcut="" assume_yes=0 uninstall=0
while [ $# -gt 0 ]; do
  case "$1" in
    --autostart) autostart=yes ;;
    --no-autostart) autostart=no ;;
    --shortcut) shortcut="${2:?--shortcut needs keys, like \"SUPER SHIFT, R\"}"; shift ;;
    --no-shortcut) shortcut=none ;;
    --yes|-y) assume_yes=1 ;;
    --uninstall) uninstall=1 ;;
    -h|--help) sed -n '2,17p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '%s\n' "$*"; }
fail() { printf 'Realm install: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# Questions go to the terminal even when this script is piped into bash.
ask() { # ask "Question?" default(y|n)
  local reply hint="[y/N]"
  [ "$2" = y ] && hint="[Y/n]"
  if [ "$assume_yes" = 1 ] || ! { : </dev/tty; } 2>/dev/null; then
    [ "$2" = y ]; return
  fi
  printf '%s %s ' "$1" "$hint" >/dev/tty
  read -r reply </dev/tty || reply=""
  case "${reply:-$2}" in [Yy]*) return 0 ;; *) return 1 ;; esac
}

# --- Hyprland ---------------------------------------------------------------
# Omarchy 4 configures Hyprland in Lua (~/.config/hypr/hyprland.lua, with
# bindings.lua and autostart.lua); older Omarchy and plain Hyprland use
# hyprland.conf. Realm's lines sit between the BEGIN and END markers.

hypr_style() {
  if [ -f "$HYPR/hyprland.lua" ]; then echo lua
  elif [ -f "$HYPR/hyprland.conf" ]; then echo conf
  else echo none; fi
}

strip_block() { # strip_block file comment-prefix
  local file="$1" begin="$2${BEGIN#\#}" end="$2${END#\#}"
  [ -f "$file" ] || return 0
  grep -qxF -- "$begin" "$file" || return 0
  # Drops the block and the one blank line written before it.
  awk -v b="$begin" -v e="$end" '
    $0 == b { skip = 1; pend = 0; next }
    skip    { if ($0 == e) skip = 0; next }
            { if (pend) print ""; pend = 0
              if ($0 == "") { pend = 1; next }
              print }
    END     { if (pend) print "" }' "$file" >"$file.realm-tmp"
  cat "$file.realm-tmp" >"$file" && rm -f "$file.realm-tmp"
}

remove_hyprland() {
  strip_block "$HYPR/bindings.lua" "--"
  strip_block "$HYPR/autostart.lua" "--"
  strip_block "$HYPR/hyprland.conf" "#"
  rm -f "$HYPR/realm.conf"
}

# "SUPER SHIFT, R" or "SUPER + SHIFT + R" -> mods "SUPER SHIFT", key "R"
split_keys() {
  local k="${1//+/ }"; k="${k//,/ }"
  set -- $k
  KEY="${*: -1}"
  MODS="${*:1:$#-1}"
}

key_in_use() { # is MODS+KEY already bound (Hyprland running, or in the config)?
  local mods_lua="${MODS// / + }" want
  if have hyprctl && hyprctl version >/dev/null 2>&1; then
    want=$(printf '%s' "$KEY" | tr '[:upper:]' '[:lower:]')
    local mask=0 m
    for m in $MODS; do
      case "$m" in
        SHIFT) mask=$((mask|1)) ;; CTRL|CONTROL) mask=$((mask|4)) ;;
        ALT) mask=$((mask|8)) ;; SUPER|WIN|LOGO|MOD4) mask=$((mask|64)) ;;
      esac
    done
    hyprctl binds -j 2>/dev/null | tr -d ' \n' | tr '}' '\n' \
      | grep -i "\"modmask\":$mask," | grep -iq "\"key\":\"$want\"" && return 0
  fi
  # Omarchy's own bindings live outside ~/.config/hypr (4.x: /usr/share/omarchy).
  grep -rqsiE "^[^#-]*(\"${mods_lua//+/\\+} \\+ $KEY\"|$MODS, *$KEY,)" "$HYPR" \
    "${OMARCHY_PATH:-/usr/share/omarchy}/default/hypr" "$DATA_HOME/omarchy/default/hypr" 2>/dev/null
}

install_hyprland() {
  local style; style=$(hypr_style)
  [ "$style" = none ] && return 0
  # A repair run keeps the earlier answer as its default.
  local had_autostart=n
  if grep -qs -e 'launch_on_start(".*/realm")' -e '^exec-once = .*/realm$' \
       "$HYPR/autostart.lua" "$HYPR/realm.conf"; then had_autostart=y; fi
  remove_hyprland

  local want_autostart=0 want_key=0
  case "$autostart" in
    yes) want_autostart=1 ;; no) ;;
    *) ask "Open Realm when you log in to Hyprland?" $had_autostart && want_autostart=1 ;;
  esac
  local keys="${shortcut:-SUPER SHIFT, R}"
  if [ "$shortcut" != none ]; then
    split_keys "$keys"
    if key_in_use; then
      say "• ${MODS// /+}+$KEY already does something in Hyprland, so Realm gets no key."
      say "  Pick another with: install-realm.sh --shortcut \"SUPER SHIFT, <key>\""
    elif [ -n "$shortcut" ] || ask "Open Realm with ${MODS// /+}+$KEY?" y; then
      want_key=1
    fi
  fi
  [ $want_autostart = 0 ] && [ $want_key = 0 ] && return 0

  if [ "$style" = lua ]; then
    # o.launch runs it through uwsm-app; launch-or-focus brings an open Realm forward.
    if [ $want_key = 1 ]; then
      printf '\n%s\n%s\n%s\n' "--${BEGIN#\#}" \
        "o.bind(\"${MODS// / + } + $KEY\", \"Realm\", { launch = \"$LAUNCHER\", focus = \"^realm\$\" })" \
        "--${END#\#}" >>"$HYPR/bindings.lua"
      say "• ${MODS// /+}+$KEY opens Realm ($HYPR/bindings.lua)"
    fi
    if [ $want_autostart = 1 ]; then
      printf '\n%s\n%s\n%s\n' "--${BEGIN#\#}" "o.launch_on_start(\"$LAUNCHER\")" "--${END#\#}" >>"$HYPR/autostart.lua"
      say "• Realm opens at login ($HYPR/autostart.lua)"
    fi
  else
    local run="$LAUNCHER"
    have uwsm && run="uwsm app -- $LAUNCHER"
    {
      echo "# Realm, added by install-realm.sh (install-realm.sh --uninstall removes it)"
      [ $want_autostart = 1 ] && echo "exec-once = $run"
      [ $want_key = 1 ] && echo "bindd = $MODS, $KEY, Realm, exec, $run"
    } >"$HYPR/realm.conf"
    printf '\n%s\n%s\n%s\n' "$BEGIN" "source = $HYPR/realm.conf" "$END" >>"$HYPR/hyprland.conf"
    say "• Hyprland settings in $HYPR/realm.conf"
  fi
  if have hyprctl && hyprctl version >/dev/null 2>&1; then hyprctl reload >/dev/null 2>&1 || true; fi
}

# --- Uninstall --------------------------------------------------------------

if [ "$uninstall" = 1 ]; then
  rm -f "$APPIMAGE" "$LAUNCHER" "$DESKTOP"
  rmdir "$DIR" 2>/dev/null || true
  find "$ICONS" -path '*/apps/realm.png' -delete 2>/dev/null || true
  remove_hyprland
  have update-desktop-database && update-desktop-database -q "$DATA_HOME/applications" 2>/dev/null || true
  if have hyprctl && hyprctl version >/dev/null 2>&1; then hyprctl reload >/dev/null 2>&1 || true; fi
  say "Realm is uninstalled. Your Realm settings are still in $CONFIG_HOME/@holium/realm."
  exit 0
fi

# --- Download ---------------------------------------------------------------

case "$(uname -m)" in
  x86_64|amd64) FEED_FILE=latest-linux.yml ;;
  aarch64|arm64) FEED_FILE=latest-linux-arm64.yml ;;
  *) fail "Realm is built for x86_64 and aarch64 Linux; this machine is $(uname -m)." ;;
esac
[ "$(uname -s)" = Linux ] || fail "this script is for Linux."
for tool in curl sha512sum base64 od; do have "$tool" || fail "it needs $tool."; done

mkdir -p "$DIR" "$(dirname "$LAUNCHER")" "$(dirname "$DESKTOP")"
TMP="$(mktemp -d "$DIR/.install.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

curl -fsSL "$FEED/$FEED_FILE" -o "$TMP/feed.yml" || fail "couldn't reach $FEED."
VERSION=$(sed -n 's/^version: *//p' "$TMP/feed.yml" | tr -d "'\" ")
FILE=$(sed -n 's/^path: *//p' "$TMP/feed.yml" | tr -d "'\" ")
SHA=$(sed -n 's/^sha512: *//p' "$TMP/feed.yml" | tr -d "'\" ")
[ -n "$FILE" ] && [ -n "$SHA" ] || fail "the release's $FEED_FILE doesn't name an AppImage."
case "$FILE" in */*|*..*) fail "unexpected file name in $FEED_FILE: $FILE" ;; esac

say "Downloading Realm $VERSION…"
progress=-s; [ -t 2 ] && progress=--progress-bar
curl -fL $progress "$FEED/$FILE" -o "$TMP/Realm.AppImage" || fail "the download failed."
want=$(printf '%s' "$SHA" | base64 -d | od -An -v -tx1 | tr -d ' \n')
got=$(sha512sum "$TMP/Realm.AppImage" | cut -d' ' -f1)
[ "$want" = "$got" ] || fail "the download doesn't match the release's checksum; nothing was installed."
chmod 755 "$TMP/Realm.AppImage"

# --- Icon (unpacked from the AppImage; no FUSE needed) -----------------------

( cd "$TMP" && ./Realm.AppImage --appimage-extract 'usr/share/icons/*' >/dev/null 2>&1 ) || true
if [ -d "$TMP/squashfs-root/usr/share/icons/hicolor" ]; then
  for png in "$TMP"/squashfs-root/usr/share/icons/hicolor/*/apps/*.png; do
    size=$(basename "$(dirname "$(dirname "$png")")")
    mkdir -p "$ICONS/$size/apps"
    cp -f "$png" "$ICONS/$size/apps/realm.png"
  done
else
  say "• (couldn't unpack Realm's icon; the launcher will show a generic one)"
fi

mv -f "$TMP/Realm.AppImage" "$APPIMAGE"

# --- Launcher command, app entry, realm:// links -----------------------------

cat >"$LAUNCHER" <<EOF
#!/bin/sh
# Starts Realm (installed by install-realm.sh).
# Without FUSE (fusermount3) the AppImage can't mount itself, so it unpacks
# to a temporary folder and runs from there instead; slower, but it works.
if [ -w /dev/fuse ] && { command -v fusermount3 || command -v fusermount; } >/dev/null 2>&1; then :
else export APPIMAGE_EXTRACT_AND_RUN=1
fi
exec "$APPIMAGE" "\$@"
EOF
chmod 755 "$LAUNCHER"

# Quoted only when it must be: xdg-open's own parser keeps the quotes.
exec_path="$LAUNCHER"
case "$exec_path" in *" "*) exec_path="\"$exec_path\"" ;; esac
cat >"$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Realm
GenericName=Urbit desktop
Comment=A desktop environment for Urbit
Exec=$exec_path %U
TryExec=$LAUNCHER
Icon=realm
Terminal=false
Categories=Network;Chat;InstantMessaging;
Keywords=urbit;chat;calls;
MimeType=x-scheme-handler/realm;
StartupWMClass=realm
StartupNotify=true
EOF

have update-desktop-database && update-desktop-database -q "$DATA_HOME/applications" 2>/dev/null || true
have xdg-mime && xdg-mime default realm.desktop x-scheme-handler/realm 2>/dev/null || true

say "• Realm $VERSION installed in $DIR"
say "• Added to your app launcher, and realm:// links open in Realm"

install_hyprland

case ":$PATH:" in
  *":$HOME/.local/bin:"*) say "Start it from your launcher, or type: realm" ;;
  *) say "Start it from your launcher, or run: $LAUNCHER" ;;
esac
