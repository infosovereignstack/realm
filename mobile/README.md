# Realm for Android

Realm's chat (the messages window from the desktop task bar) as an Android app.
It talks to your ship directly: Tlon DMs, group DMs, and groups → channels → chat
as on the desktop, with notifications from the ship's own %activity agent. There
is no push server.

- Attachments upload to the S3 storage set up in Tlon (%storage on the ship),
  as the desktop's do (`S3Upload.java`).
- Calls from a DM go over %trunk, with the desktop's 1:1 protocol (ring, one
  whole offer, accept or reject, hangup), so phone and desktop can call each
  other (`src/calls.ts`). `Calls.java` rings while Realm is closed.
  `CallService.java` hands each call to Android as a self-managed call, so a
  car or Bluetooth headset carries its audio and can answer and hang up.
  Video works the desktop's way: a camera stream added mid-call, announced
  with data packet kind 6.
- Updates: `Updater.java` looks at the public releases (tags `android-vX.Y.Z`
  on infosovereignstack/realm-releases) every 6 hours, checks the APK's SHA-256
  and signer, and installs it: quietly once Realm has installed one update
  itself (Android 12+), else with one tap.
- Appearance: System (follows Android), Light or Dark (`src/theme.ts`).

- `src/` — the screens (React): login, inbox, chat, settings. `src/tlon/tlon.ts`
  is a copy of the desktop app's file.
- `android/app/src/main/java/.../realm/` — the native side:
  - `ShipClient`: login and an Eyre channel kept open over HTTP.
  - `ShipService`: a foreground service that stays connected and posts notifications.
  - `ShipPlugin`: what the screens call.
  - `Calls`: the call notification, ringing, and audio routing.
  - `CallService`: calls as Android's own (Telecom), for cars and headsets.
  - `S3Upload`: SigV4 uploads to the ship's storage bucket.
  - `Updater`: updates from the releases repo.

## Build

Needs JDK 21 and the Android SDK (platform 37, build-tools 35).

```sh
npm install
export JAVA_HOME=/opt/homebrew/opt/openjdk@21 ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
npm run apk        # android/app/build/outputs/apk/release/app-release.apk
```

Release builds are signed with the key named in
`~/.realm-android/keystore.properties` (storeFile, storePassword, keyAlias,
keyPassword). It is kept outside the repo. Keep a backup of it: an APK signed
with another key can't update the installed app.

Bump `version` in package.json and `versionCode`/`versionName` in
`android/app/build.gradle` for each release, and publish it as
`android-vX.Y.Z` on realm-releases with `--latest=false` (the desktop's
updater follows "latest"). Phones find it within 6 hours.

To test updates, build versions that read a local feed (a JSON list shaped
like GitHub's releases API) and check often:
`./gradlew assembleRelease -PrealmVersionName=0.2.8 -PrealmVersionCode=10
-PrealmUpdateFeed=http://10.0.2.2:9002/releases.json -PrealmUpdateEveryMs=1`.
