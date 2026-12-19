package io.github.infosovereignstack.realm;

import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import androidx.core.content.FileProvider;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Mail (Auspex), Calendar and Forum (Lattice) run inside Grubbery on the
 * ship. Realm's screens for them reach only these routes, as on the desktop
 * (app/src/os/services/ship/grubbery).
 */
final class Grubbery {
    private Grubbery() {}

    private static final String[] ALLOWED = {
            "/apps/auspex/",
            "/apps/calendar/",
            "/apps/lattice/",
            "/apps/grubbery/permits",
            "/grubbery/api/keep/",
            "/grubbery/api/poke/apps/shell/desks/calendar.desk/",
    };

    /** Auspex's mailbox: it changes whenever mail comes, goes or is read. */
    static final String MAIL_BEACON =
            "/grubbery/api/keep/apps/shell/desks/auspex.desk/desk/data/auspex.auspex_app/beacon/rev";

    static boolean allowed(String path) {
        if (path == null || path.contains("..")) return false;
        for (String p : ALLOWED) if (path.startsWith(p)) return true;
        return false;
    }

    interface Frame {
        void on(String event, String data);
    }

    /** Reads server-sent events until the stream ends or [stop] is set. */
    static void readEvents(HttpURLConnection c, AtomicBoolean stop, Frame onFrame) throws IOException {
        try (BufferedReader r = new BufferedReader(
                new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            String event = "";
            StringBuilder data = new StringBuilder();
            boolean any = false;
            String line;
            while (!stop.get() && (line = r.readLine()) != null) {
                if (line.isEmpty()) {
                    if (any) onFrame.on(event, data.toString());
                    event = "";
                    data.setLength(0);
                    any = false;
                } else if (line.startsWith("event:")) {
                    event = line.substring(6).trim();
                    any = true;
                } else if (line.startsWith("data:")) {
                    if (data.length() > 0) data.append('\n');
                    data.append(line.substring(5).trim());
                    any = true;
                }
            }
        } finally {
            c.disconnect();
        }
    }

    /** A file name with nothing that could reach outside its folder. */
    static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_").trim();
        if (n.isEmpty() || n.equals(".") || n.equals("..")) n = "attachment";
        return n;
    }

    /**
     * Writes an attachment to Downloads (Android 10 and later: the shared
     * Downloads, which names copies itself), else to Realm's own downloads.
     */
    static Uri save(Context ctx, String name, String mime, byte[] bytes) throws IOException {
        String safe = safeName(name);
        String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
            v.put(MediaStore.Downloads.MIME_TYPE, type);
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("Downloads refused the file");
            try (OutputStream out = ctx.getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException("Downloads refused the file");
                out.write(bytes);
            }
            v.clear();
            v.put(MediaStore.Downloads.IS_PENDING, 0);
            ctx.getContentResolver().update(uri, v, null, null);
            return uri;
        }
        File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = new File(ctx.getCacheDir(), "downloads");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("no downloads folder");
        int dot = safe.lastIndexOf('.');
        String stem = dot > 0 ? safe.substring(0, dot) : safe;
        String ext = dot > 0 ? safe.substring(dot) : "";
        File f = new File(dir, safe);
        for (int n = 2; f.exists(); n++) f = new File(dir, stem + " (" + n + ")" + ext);
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
        return FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
    }
}
