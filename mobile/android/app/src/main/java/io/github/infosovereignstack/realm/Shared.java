package io.github.infosovereignstack.realm;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/**
 * What another app shared to Realm (Android's share sheet): text and links,
 * pictures and files. The files are copied in at once, while Realm may still
 * read them, and uploaded to the ship's storage when sent.
 */
final class Shared {
    private static final String TAG = "RealmShare";
    static final long MAX_BYTES = 50L * 1024 * 1024;

    private Shared() {}

    static boolean isShare(Intent i) {
        return i != null && (Intent.ACTION_SEND.equals(i.getAction())
                || Intent.ACTION_SEND_MULTIPLE.equals(i.getAction()));
    }

    /** The share as the page gets it: {text, files: [{id, name, type, size, preview}]}. */
    static JSObject read(Context ctx, Intent intent) {
        JSObject o = new JSObject();
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        // a page shared from a browser: its title, then its address
        if (subject != null && text != null && !text.contains(subject) && text.startsWith("http"))
            text = subject + "\n" + text;
        o.put("text", text == null ? "" : text);
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        } else {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        }
        JSONArray files = new JSONArray();
        File dir = new File(ctx.getCacheDir(), "shared");
        // what an earlier share left behind
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        dir.mkdirs();
        int n = 0;
        for (Uri u : uris) {
            if (n >= 10) break;
            try {
                JSObject f = copy(ctx, u, dir, n);
                if (f != null) {
                    files.put(f);
                    n++;
                }
            } catch (Exception e) {
                Log.w(TAG, "couldn't read a shared file", e);
                // still say so: the page shows it as not uploaded
                JSObject f = new JSObject();
                f.put("id", String.valueOf(n++));
                f.put("name", u.getLastPathSegment() == null ? "file" : u.getLastPathSegment());
                f.put("type", "application/octet-stream");
                f.put("size", 0);
                f.put("error", "Realm couldn’t read this file");
                files.put(f);
            }
        }
        o.put("files", files);
        return o;
    }

    private static JSObject copy(Context ctx, Uri uri, File dir, int n) throws Exception {
        ContentResolver cr = ctx.getContentResolver();
        String type = cr.getType(uri);
        if (type == null) type = "application/octet-stream";
        String name = "file";
        long size = -1;
        try (Cursor c = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!c.isNull(0)) name = c.getString(0);
                if (!c.isNull(1)) size = c.getLong(1);
            }
        }
        JSObject f = new JSObject();
        f.put("id", String.valueOf(n));
        f.put("name", name);
        f.put("type", type);
        if (size > MAX_BYTES) {
            f.put("size", size);
            f.put("error", "Too large (50 MB at most)");
            return f;
        }
        File out = new File(dir, String.valueOf(n));
        long total = 0;
        try (InputStream in = cr.openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
            if (in == null) return null;
            byte[] buf = new byte[64 * 1024];
            int r;
            while ((r = in.read(buf)) > 0) {
                total += r;
                if (total > MAX_BYTES) {
                    f.put("error", "Too large (50 MB at most)");
                    break;
                }
                os.write(buf, 0, r);
            }
        }
        f.put("size", total);
        new File(dir, n + ".type").delete();
        Files.write(new File(dir, n + ".type").toPath(), type.getBytes());
        if (type.startsWith("image/")) {
            BitmapFactory.Options b = new BitmapFactory.Options();
            b.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(out.getPath(), b);
            f.put("width", b.outWidth);
            f.put("height", b.outHeight);
            f.put("preview", thumbnail(out, b.outWidth, b.outHeight));
        }
        return f;
    }

    /** A small JPEG of a picture, as a data: URL, to show before it's uploaded. */
    private static String thumbnail(File file, int w, int h) {
        int sample = 1;
        while (w / (sample * 2) >= 320 && h / (sample * 2) >= 320) sample *= 2;
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inSampleSize = sample;
        Bitmap bm = BitmapFactory.decodeFile(file.getPath(), o);
        if (bm == null) return null;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        bm.compress(Bitmap.CompressFormat.JPEG, 70, bytes);
        bm.recycle();
        return "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }

    /** Uploads shared file [id] to the ship's storage; its URL. */
    static String upload(Context ctx, ShipClient client, String id) throws Exception {
        File dir = new File(ctx.getCacheDir(), "shared");
        File f = new File(dir, id.replaceAll("[^0-9]", ""));
        if (!f.exists()) throw new Exception("That file is gone. Share it again.");
        String type = new String(Files.readAllBytes(new File(dir, f.getName() + ".type").toPath()));
        String ext = android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
        return S3Upload.fromShip(client).put(client.getShip(), Files.readAllBytes(f.toPath()), type,
                ext == null ? "" : ext);
    }
}
