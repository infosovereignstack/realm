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

- `src/` — the screens (React): login, inbox, chat, settings. `src/tlon/tlon.ts`
  is a copy of the desktop app's file.
- `android/app/src/main/java/.../realm/` — the native side:
  - `ShipClient`: login and an Eyre channel kept open over HTTP.
  - `ShipService`: a foreground service that stays connected and posts notifications.
  - `ShipPlugin`: what the screens call.
  - `Calls`: the call notification, ringing, and audio routing.
  - `S3Upload`: SigV4 uploads to the ship's storage bucket.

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
`android/app/build.gradle` for each release.
