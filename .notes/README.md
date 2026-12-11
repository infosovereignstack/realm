# Context imported from the claude.ai conversation "Realm as a Linux distro"

Source: https://claude.ai/share/4128c406-f068-4244-a2b6-0d61c61441de (imported 2026-12-10)

## Goal
Turn holium/realm (abandoned Apr 2024) into an Omarchy-style Linux distro that keeps Realm's Urbit properties.

## Plan
- Phase 0: get Realm working on current Urbit, with no Holium services. **Done** (this repo).
- Phase 1: archiso "Realm session" ISO. greetd launches Realm fullscreen; vere runs as a systemd user service; native apps go in a separate Hyprland workspace.
- Phase 2: Omarchy machinery. A signed pacman repo (vere, client, desks), a `realm update` command (snapshot, packages, migrations, OTA and desk updates), and one shared theme system.
- Phase 3: drop Electron. Rebuild the UI on Hyprland and Quickshell. Spaces become workspaces; dock and switcher widgets read %bazaar and %spaces; each Urbit app gets its own Wayland window; desktop state lives on the ship. Multiplayer cursors are the hard part (overlay or Hyprland plugin).

## Decisions made in Phase 0
- Voice backend: %trunk from ~ricsul-bilwyt (%zuse 408). Group rooms are a P2P mesh with presence tracked by the host's %trunk, so no Galène server is needed. The Galène client was not built.
- Target: Urbit 408k-2. The %realm desk was ported from 412 to 408; all 14 agents compile.
- Testing: on the user's planet directly; the dmg is built on the user's Mac (Apple Silicon) via ./scripts/build-mac.sh.
- Removed: Sentry and Amplitude telemetry, Holium login/hosting/update feed/desk server, link previews, node-ipc protestware. Electron 23 → 45.

## Gotchas
- Never roll back a pier: keep it on its own btrfs subvolume, outside Snapper snapshots.
- A laptop ship goes offline when it sleeps, so support remote ships (VPS or moon) too.
- Ongoing maintenance: Hoon re-ports for each kernel drop, and Tlon keeps changing %groups.

## Known gaps
Wallet (Holium API), space invite links, Unsplash wallpapers (Holium key). Multiplayer cursors and Notes collaboration untested.
Watch the first launch on the Mac for the microphone permission prompt.

See PHASE0.md for install and build steps.
