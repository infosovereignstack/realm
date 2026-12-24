package io.github.infosovereignstack.realm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;

/**
 * Updates Realm from its public releases (tags android-vX.Y.Z on
 * infosovereignstack/realm-releases). Every few hours the service looks for
 * a newer one and downloads it, checks it against GitHub's SHA-256 and
 * Realm's own signing key, and installs it:
 *
 * - by itself, while Realm isn't on screen and no call is on, once Android
 *   lets it (Android 12 and newer, after Realm has installed one update
 *   itself: Android asks the first time);
 * - else it notifies, and the update installs with one tap.
 *
 * Android only ever installs an update signed with the same key as the
 * Realm already on the phone, whatever this file does.
 */
class Updater {
    private static final String TAG = "RealmUpdater";
    static final String CH_UPDATES = "updates";
    private static final String TAG_PREFIX = "android-v";
    private static final long EVERY_MS = BuildConfig.UPDATE_EVERY_MS; // 6 hours (tests: less)
    private static final int NOTE_ID = 7;
    /** How long after Realm opens before it mentions an update (App.tsx waits as long). */
    private static final long SETTLE_MS = 60_000;

    static class Release {
        String version;
        String url;
        String sha256; // may be null (GitHub didn't say)
        long size;
        String notes;
    }

    interface Progress {
        void at(int percent);
    }

    private static Release known; // the newest seen, if newer than us
    private static volatile String state = "idle"; // idle, checking, downloading, installing, failed
    private static volatile String error;
    private static volatile int percent;

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("realm-updates", Context.MODE_PRIVATE);
    }

    static boolean auto(Context ctx) {
        return prefs(ctx).getBoolean("auto", true);
    }

    static void setAuto(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean("auto", on).apply();
    }

    static void makeChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel ch = new NotificationChannel(CH_UPDATES, "Updates", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("A new version of Realm");
        ch.setShowBadge(false);
        ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    // ---------------------------------------------------------------
    // what's out there

    /** The newest Android release, if it's newer than this Realm (null if not). */
    static synchronized Release check(Context ctx) throws IOException {
        state = "checking";
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(BuildConfig.UPDATE_FEED).openConnection();
            c.setConnectTimeout(15_000);
            c.setReadTimeout(30_000);
            c.setRequestProperty("Accept", "application/vnd.github+json");
            c.setRequestProperty("User-Agent", "Realm-Android/" + BuildConfig.VERSION_NAME);
            if (c.getResponseCode() != 200) throw new IOException("GitHub said " + c.getResponseCode());
            JSONArray list = new JSONArray(read(c.getInputStream()));
            Release best = null;
            for (int i = 0; i < list.length(); i++) {
                JSONObject r = list.getJSONObject(i);
                String tag = r.optString("tag_name");
                if (!tag.startsWith(TAG_PREFIX) || r.optBoolean("draft") || r.optBoolean("prerelease")) continue;
                String v = tag.substring(TAG_PREFIX.length());
                JSONArray assets = r.optJSONArray("assets");
                if (assets == null) continue;
                for (int j = 0; j < assets.length(); j++) {
                    JSONObject a = assets.getJSONObject(j);
                    if (!a.optString("name").endsWith(".apk")) continue;
                    if (best != null && compare(v, best.version) <= 0) break;
                    Release rel = new Release();
                    rel.version = v;
                    rel.url = a.optString("browser_download_url");
                    rel.size = a.optLong("size");
                    String d = a.optString("digest", "");
                    rel.sha256 = d.startsWith("sha256:") ? d.substring(7) : null;
                    rel.notes = r.optString("body", "");
                    best = rel;
                    break;
                }
            }
            prefs(ctx).edit().putLong("checkedAt", System.currentTimeMillis()).apply();
            known = best != null && compare(best.version, BuildConfig.VERSION_NAME) > 0 ? best : null;
            return known;
        } catch (Exception e) {
            throw e instanceof IOException ? (IOException) e : new IOException(e.getMessage(), e);
        } finally {
            if ("checking".equals(state)) state = "idle";
        }
    }

    static Release known() {
        return known;
    }

    static String state() {
        return state;
    }

    static String error() {
        return error;
    }

    static int percent() {
        return percent;
    }

    /** 1.2.10 against 1.2.9, numerically. */
    static int compare(String a, String b) {
        String[] x = a.split("[.-]"), y = b.split("[.-]");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? num(x[i]) : 0, q = i < y.length ? num(y[i]) : 0;
            if (p != q) return Integer.compare(p, q);
        }
        return 0;
    }

    private static int num(String s) {
        try {
            return Integer.parseInt(s);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    // ---------------------------------------------------------------
    // getting it

    /** The release's APK in our cache, downloaded and checked. */
    static File download(Context ctx, Release r, Progress progress) throws IOException {
        File dir = new File(ctx.getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("no room for the download");
        File apk = new File(dir, "Realm-" + r.version + ".apk");
        if (apk.exists() && r.sha256 != null && r.sha256.equalsIgnoreCase(sha256(apk))) return apk;
        // only the newest is worth keeping
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
            f.delete();
        File part = new File(dir, apk.getName() + ".part");
        HttpURLConnection c = (HttpURLConnection) new URL(r.url).openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(60_000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "Realm-Android/" + BuildConfig.VERSION_NAME);
        if (c.getResponseCode() != 200) throw new IOException("The download failed (" + c.getResponseCode() + ")");
        long total = r.size > 0 ? r.size : c.getContentLengthLong();
        MessageDigest md;
        try {
            md = MessageDigest.getInstance("SHA-256");
        } catch (Exception e) {
            throw new IOException(e);
        }
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
            byte[] buf = new byte[64 * 1024];
            long got = 0;
            int n, last = -1;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                md.update(buf, 0, n);
                got += n;
                int p = total > 0 ? (int) (got * 100 / total) : 0;
                if (p != last && progress != null) progress.at(last = p);
            }
        }
        String sum = hex(md.digest());
        if (r.sha256 != null && !r.sha256.equalsIgnoreCase(sum)) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            throw new IOException("The download doesn't match the release (SHA-256)");
        }
        if (!sameSigner(ctx, part)) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            throw new IOException("The download isn't signed with Realm's key");
        }
        if (!part.renameTo(apk)) throw new IOException("couldn't keep the download");
        return apk;
    }

    /** Signed by the key this Realm is signed with (Android would refuse it anyway). */
    @SuppressWarnings("deprecation")
    private static boolean sameSigner(Context ctx, File apk) {
        PackageManager pm = ctx.getPackageManager();
        PackageInfo theirs = pm.getPackageArchiveInfo(apk.getPath(), 0);
        if (theirs == null || !ctx.getPackageName().equals(theirs.packageName)) return false;
        try {
            Signature[] a = null, b = null;
            if (Build.VERSION.SDK_INT >= 28) {
                a = signers(pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNING_CERTIFICATES));
                b = signers(pm.getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES));
            }
            if (a == null || b == null) {
                a = signers(pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNATURES));
                b = signers(pm.getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNATURES));
            }
            // where Android can't read an archive's signer, it still checks it at install
            if (a == null || a.length == 0 || b == null) return true;
            return Arrays.equals(a, b);
        } catch (Exception e) {
            Log.w(TAG, "signature", e);
            return true;
        }
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo p) {
        if (p == null) return null;
        if (Build.VERSION.SDK_INT >= 28 && p.signingInfo != null) {
            return p.signingInfo.hasMultipleSigners()
                    ? p.signingInfo.getApkContentsSigners()
                    : p.signingInfo.getSigningCertificateHistory();
        }
        return p.signatures;
    }

    // ---------------------------------------------------------------
    // installing it

    /** Whether Android lets Realm install apps (Settings → Install unknown apps). */
    static boolean allowed(Context ctx) {
        return Build.VERSION.SDK_INT < 26 || ctx.getPackageManager().canRequestPackageInstalls();
    }

    /**
     * Hands the APK to Android. [quiet]: without asking, where Android allows
     * it; if it must ask, the user gets a notification (or, with Realm on
     * screen, Android's prompt).
     */
    static void install(Context ctx, File apk, String version, boolean quiet) throws IOException {
        state = "installing";
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= 31)
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("realm.apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            // written now (commit, not apply): the update ends this process right away
            prefs(ctx).edit().putString("installing", version).commit();
            Intent done = new Intent(ctx, Installed.class).putExtra("version", version).putExtra("quiet", quiet);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(ctx, id, done, flags).getIntentSender());
        } catch (IOException | RuntimeException e) {
            pi.abandonSession(id);
            state = "failed";
            error = e.getMessage();
            throw e instanceof IOException ? (IOException) e : new IOException(e.getMessage(), e);
        }
    }

    /** Downloads the newest release and hands it to Android ([quiet]: see install). */
    static void fetchAndInstall(Context ctx, boolean quiet) throws IOException {
        Release r = known != null ? known : check(ctx);
        if (r == null) return;
        error = null;
        percent = 0;
        state = "downloading";
        ShipPlugin.emitUpdate();
        File apk;
        try {
            apk = download(ctx, r, x -> {
                percent = x;
                ShipPlugin.emitUpdate();
            });
        } catch (IOException e) {
            state = "failed";
            error = e.getMessage();
            ShipPlugin.emitUpdate();
            throw e;
        }
        install(ctx, apk, r.version, quiet);
        ShipPlugin.emitUpdate();
    }

    /** From the service, every few hours: look, fetch, install or notify. */
    static void maybeUpdate(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (System.currentTimeMillis() - p.getLong("checkedAt", 0) < EVERY_MS) return;
        if (!"idle".equals(state) && !"failed".equals(state)) return;
        try {
            Release r = check(ctx);
            if (r == null) return;
            boolean free = !ShipService.appVisible && ShipService.inCallWith == null;
            if (auto(ctx) && allowed(ctx) && Build.VERSION.SDK_INT >= 31 && free) {
                state = "downloading";
                File apk = download(ctx, r, x -> percent = x);
                if (!ShipService.appVisible && ShipService.inCallWith == null) {
                    install(ctx, apk, r.version, true);
                    return;
                }
                state = "idle";
            }
            // someone who just opened Realm came for something else: give them a minute
            while (ShipService.appVisible && System.currentTimeMillis() - ShipService.visibleSince < SETTLE_MS) {
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException e) {
                    return;
                }
            }
            notifyAvailable(ctx, r.version);
        } catch (Exception e) {
            Log.w(TAG, "update check", e);
            if (!"checking".equals(state)) {
                state = "failed";
                error = e.getMessage();
            }
        }
    }

    /** "Realm 0.3.1 is available", once per version. */
    static void notifyAvailable(Context ctx, String version) {
        SharedPreferences p = prefs(ctx);
        if (version.equals(p.getString("notified", null))) return;
        p.edit().putString("notified", version).apply();
        post(ctx, "Realm " + version + " is available", "Tap to install the update", true);
    }

    private static void post(Context ctx, String title, String text, boolean openUpdate) {
        makeChannel(ctx);
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (openUpdate) open.putExtra("update", true);
        PendingIntent pi = PendingIntent.getActivity(ctx, NOTE_ID, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(ctx, CH_UPDATES)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        try {
            NotificationManagerCompat.from(ctx).notify("update", NOTE_ID, n);
        } catch (SecurityException ignored) {
        }
    }

    /** After an update installed (from BootReceiver): say so, if we installed it. */
    static void afterReplaced(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String v = p.getString("installing", null);
        p.edit().remove("installing").apply();
        state = "idle";
        known = null;
        File dir = new File(ctx.getCacheDir(), "updates");
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
            f.delete();
        if (v != null && v.equals(BuildConfig.VERSION_NAME))
            post(ctx, "Realm updated to " + v, "Tap to open Realm", false);
    }

    /** How the install went (Android tells us here). */
    public static class Installed extends BroadcastReceiver {
        @Override
        @SuppressWarnings("deprecation")
        public void onReceive(Context ctx, Intent intent) {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            String version = intent.getStringExtra("version");
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (ShipService.appVisible && confirm != null) {
                    // Realm is on screen: Android's prompt comes up right away
                    confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        ctx.startActivity(confirm);
                        state = "idle";
                        ShipPlugin.emitUpdate();
                        return;
                    } catch (Exception e) {
                        Log.w(TAG, "confirm", e);
                    }
                }
                // otherwise one tap later
                state = "idle";
                prefs(ctx).edit().remove("notified").apply();
                if (version != null) notifyAvailable(ctx, version);
            } else if (status == PackageInstaller.STATUS_SUCCESS) {
                state = "idle";
            } else {
                state = "failed";
                String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                error = status == PackageInstaller.STATUS_FAILURE_ABORTED ? "The update was cancelled"
                        : msg == null ? "The update didn’t install" : msg;
                prefs(ctx).edit().remove("installing").apply();
                Log.w(TAG, "install failed: " + status + " " + msg);
            }
            ShipPlugin.emitUpdate();
        }
    }

    // ---------------------------------------------------------------

    private static String read(InputStream in) throws IOException {
        try (InputStream s = in) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = s.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static String sha256(File f) {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            return hex(md.digest());
        } catch (Exception e) {
            return "";
        }
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }
}
