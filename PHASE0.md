# Realm, Phase 0

Realm brought back to life on current Urbit, with no Holium services.
Voice and video run over [%trunk](https://github.com/gwbtc/trunk).

## What changed

**The %realm desk** (`desks/realm`, formerly a submodule pointing at Holium's archived repo)

- Ported from `%zuse 412` to `%zuse 408` (Urbit 408k-2): all 14 agents compile and install.
  - `rut` was removed from the map core; it's now `run`.
  - Remote-scry `%keen` takes an encryption argument.
  - Three marks' `grab` arms are now molds.
  - `%bazaar` reads kiln's sync state loosely, since kiln has added fields.
- `%profile` is renamed `%realm-profile`. Current `%groups` ships its own `%profile`, and Clay won't run one agent name from two desks.
- `%spaces` talks to current Tlon `%groups`:
  - Member changes go out as `group-action-4` seat actions.
  - It watches `/v1/groups` and filters `group-response-1` facts by flag.
  - Group lists and members are read through `%groups`' own JSON scry, not by casting its nouns to vendored types.
- Fixed a Holium-era bug: new space members were never added to the space chat, because a `%realm-chat` poke was missing a field.
- The docket no longer fetches a glob from Holium's CDN.

**The desktop app** (`app/`)

- Rooms run on %trunk (`os/services/ship/trunk`, `renderer/apps/Rooms/store`):
  - **DM calls** use %trunk's 1:1 protocol (ring → one offer → accept/reject → hangup), so they work with any %trunk client.
  - **Space rooms, group-chat rooms and Notes rooms** are %trunk lines hosted by whoever opened them. The host's %trunk tracks presence (the app heartbeats every 30 s) and the media is a peer-to-peer mesh, as in the original Realm.
  - ICE servers come from your ship (`/~/scry/trunk/ice.json`). If it advertises none, the app falls back to Google's public STUN server.
- Onboarding needs no Holium account. You create a local account (the email is only a label; the password unlocks local data), then connect your ship by URL and `+code`. The installer accepts a `%realm` desk that's already on your ship.
- Removed:
  - Sentry and Amplitude telemetry keys from builds.
  - The Holium update feed, hosting API, join API and Stripe key.
  - Link previews, which sent every link you posted to `api.holium.live`.
  - `node-ipc` 11, which pulls in the `peacenotwar` protestware package.
- Electron 23 → 45. 45 includes the macOS 26 WindowServer slowdown fix, and has a much newer Chromium for WebRTC. Along with it:
  - `better-sqlite3` 8 → 13, which ships prebuilt Node-API binaries: nothing compiles on your Mac.
  - `File.path` → `webUtils.getPathForFile`.
  - The ad blocker moved to `@ghostery/adblocker-electron`.

## Put it on your planet

1. Install %trunk. In the dojo:
   ```
   |install ~ricsul-bilwyt %trunk
   ```
2. Check whether there's an old `%realm` desk from Holium. In the dojo:
   ```
   +vats %realm
   ```
   If it shows a desk syncing from `~hostyv`, your 2023–24 Realm state is still on the ship, and the new agents would try to migrate it. For a clean test, run `|nuke %realm, =desk &` first. That deletes the old Realm agents' state (old spaces, Realm chats and notes). Your Tlon groups are not affected.
3. Put the `%realm` desk on your ship. In the dojo:
   ```
   |mount %base
   |new-desk %realm
   |mount %realm
   ```
   Then, in this repo:
   ```
   ./desks/install-realm.sh /path/to/your/pier
   ```
   Then, in the dojo:
   ```
   |commit %realm
   |install our %realm
   ```
   This needs access to your pier's folder. A hosted ship that only gives you a web dojo can't do step 2 this way.

## Build the dmg (Apple Silicon)

```
./scripts/build-mac.sh
```

You need Node 22 or newer (`brew install node`). The dmg ends up in `app/release/build/`. It's ad-hoc signed, not notarized. If you built it on this Mac it opens normally; on another Mac, right-click → Open the first time. macOS asks for microphone access the first time you join a call.

## Try it

1. Open Realm, create the local account, add your ship (its URL, `+code`), then Install (it should report Installed immediately), then Passport.
2. **1:1 call.** Open a DM with someone who also has %trunk and click the room button in the chat header. Their app rings. Talon users can answer too.
3. **Room.** In a space, Rooms → Create. Members of that space see the room and can join.

## Known gaps

- Group rooms are a full mesh, so they're best for a handful of people. Large rooms would need %trunk party lines on a Galène server (the `sidecar/` in the trunk repo); the app doesn't use those yet.
- The wallet still calls Holium's API server, so it won't work.
- Space invite links (the join API) are gone.
- Unsplash wallpapers use Holium's API key, which may stop working.
- Multiplayer cursors and Notes collaboration ride on room data channels. They should work, since they use the same mesh, but they weren't tested in this pass.

## Tests

`app/test/trunk-mesh/` is a two-ship harness: `serve.py` proxies each fake ship, and `run.py` drives headless Chrome. It runs the app's own `trunkProtocol` code with simple-peer. Two scenarios both passed against fake `~zod` and `~bus` on 408k-2:

- A room mesh: audio plus a data channel, in both directions.
- A 1:1 call.

Separately, the packaged app ran end to end under Xvfb:

- Onboarding.
- Creating a room from the UI.
- A second ship joining it, with audio connected.
