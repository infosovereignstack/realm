package io.github.infosovereignstack.realm;

import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Uploads an attachment to the S3 storage the user set up in Tlon (%storage
 * on their ship), the way Realm's desktop chat does: a public-read object
 * at <ship>/<unix time>.<ext>, linked from the message. A ship Tlon hosts
 * uses Tlon's own storage instead (Memex), as Tlon's app does.
 */
class S3Upload {
    static class NoStorage extends Exception {
        NoStorage(String why) { super(why); }
    }

    /** Tlon's upload service for ships it hosts (%storage's "presigned-url"). */
    private static final String MEMEX = "https://memex.tlon.network";

    private final String endpoint, accessKey, secretKey, bucket, region, publicBase;
    /** Tlon hosting: the ship's %genuine secret, which Memex takes for a one-time upload URL */
    private final String memexToken;

    private S3Upload(String endpoint, String accessKey, String secretKey, String bucket, String region, String publicBase) {
        this.endpoint = endpoint;
        this.accessKey = accessKey;
        this.secretKey = secretKey;
        this.bucket = bucket;
        this.region = region;
        this.publicBase = publicBase;
        this.memexToken = null;
    }

    private S3Upload(String memexToken) {
        this.endpoint = this.accessKey = this.secretKey = this.bucket = this.region = this.publicBase = "";
        this.memexToken = memexToken;
    }

    /**
     * Reads the ship's storage settings; NoStorage when uploads aren't set up.
     * Decides as Tlon's app does (storageApi.ts): a ship Tlon hosts uses
     * Tlon's storage when %storage says "presigned-url" or it has no S3 of its
     * own; every other ship uses its own S3, whatever the switch says.
     */
    static S3Upload fromShip(ShipClient client) throws Exception {
        JSONObject creds = unwrap(client.scry("storage", "/credentials"), "credentials");
        JSONObject conf = unwrap(client.scry("storage", "/configuration"), "configuration");
        String endpoint = creds == null ? "" : creds.optString("endpoint").trim();
        String key = creds == null ? "" : creds.optString("accessKeyId").trim();
        String secret = creds == null ? "" : creds.optString("secretAccessKey").trim();
        String bucket = conf == null ? "" : conf.optString("currentBucket").trim();
        boolean ownS3 = !endpoint.isEmpty() && !key.isEmpty() && !secret.isEmpty();
        boolean presigned = conf != null && "presigned-url".equals(conf.optString("service"));

        if (tlonHosted(client.getUrl()) && (presigned || !ownS3)) {
            String token = genuineSecret(client);
            if (token != null) return new S3Upload(token);
            throw new NoStorage("Tlon's hosted storage didn't answer for your ship. Try again, or add your own S3 storage in Tlon's settings.");
        }
        if (ownS3 && !bucket.isEmpty()) {
            String region = conf.optString("region").trim();
            return new S3Upload(endpoint, key, secret, bucket, region.isEmpty() ? "us-east-1" : region,
                    conf.optString("publicUrlBase").trim());
        }
        if (presigned) {
            throw new NoStorage("Your ship's storage is set to Tlon's hosted storage, which works only for ships Tlon hosts. Add your own S3 storage in Tlon's settings.");
        }
        throw new NoStorage("no-storage");
    }

    /** Tlon's own rule (hosting.ts nodeUrlIsHosted): a ship Tlon hosts lives at *.tlon.network. */
    static boolean tlonHosted(String url) {
        if (url == null) return false;
        String host;
        try {
            host = new URL(url).getHost().toLowerCase(Locale.US);
        } catch (Exception e) {
            return false;
        }
        return host.endsWith("tlon.network") || host.endsWith(".test.tlon.systems");
    }

    /** %genuine's secret: only ships Tlon hosts have one. Never logged. */
    private static String genuineSecret(ShipClient client) {
        try {
            String body = client.scry("genuine", "/secret");
            if (body == null) return null;
            Object v = new org.json.JSONTokener(body).nextValue();
            String t = v instanceof String ? ((String) v).trim() : "";
            return t.isEmpty() ? null : t;
        } catch (Exception e) {
            return null;
        }
    }

    /** %storage answers {"storage-update": {"credentials": {...}}} (older: unwrapped). */
    private static JSONObject unwrap(String body, String field) throws Exception {
        if (body == null) return null;
        JSONObject o = new JSONObject(body);
        if (o.has("storage-update")) o = o.getJSONObject("storage-update");
        return o.has(field) ? o.optJSONObject(field) : o;
    }

    /** PUTs [data] and returns its public URL. */
    String put(String ship, byte[] data, String contentType, String ext) throws Exception {
        if (memexToken != null) return putMemex(ship, data, contentType, ext);
        try {
            return put(ship, data, contentType, ext, true);
        } catch (Refused e) {
            // public-read isn't for every storage: Cloudflare R2 answers 501, buckets
            // with uniform access 400. Tlon retries without it too.
            if (e.status != 400 && e.status != 501) throw e;
            return put(ship, data, contentType, ext, false);
        }
    }

    static class Refused extends IOException {
        final int status;

        Refused(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private String put(String ship, byte[] data, String contentType, String ext, boolean acl) throws Exception {
        // a little shim, as the desktop has, for an endpoint that starts with the bucket
        String scheme = endpoint.startsWith("http://") ? "http" : "https";
        String host = endpoint.replaceFirst("^https?://", "").replaceAll("/+$", "");
        if (host.split("\\.")[0].equals(bucket)) host = host.substring(bucket.length() + 1);

        String key = ship + "/" + (System.currentTimeMillis() / 1000) + "-" + Long.toString((long) (Math.random() * 1e9), 36)
                + (ext == null || ext.isEmpty() ? "" : "." + ext);
        String path = "/" + encode(bucket) + "/" + encodePath(key);

        Date now = new Date();
        String amzDate = fmt("yyyyMMdd'T'HHmmss'Z'", now);
        String day = fmt("yyyyMMdd", now);
        String payloadHash = hex(sha256(data));
        String type = contentType == null || contentType.isEmpty() ? "application/octet-stream" : contentType;

        String signed = acl ? "content-type;host;x-amz-acl;x-amz-content-sha256;x-amz-date"
                : "content-type;host;x-amz-content-sha256;x-amz-date";
        String canonical = "PUT\n" + path + "\n\n"
                + "content-type:" + type + "\n"
                + "host:" + host + "\n"
                + (acl ? "x-amz-acl:public-read\n" : "")
                + "x-amz-content-sha256:" + payloadHash + "\n"
                + "x-amz-date:" + amzDate + "\n\n"
                + signed + "\n" + payloadHash;
        String scope = day + "/" + region + "/s3/aws4_request";
        String toSign = "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex(sha256(canonical.getBytes(StandardCharsets.UTF_8)));
        byte[] k = hmac(("AWS4" + secretKey).getBytes(StandardCharsets.UTF_8), day);
        k = hmac(k, region);
        k = hmac(k, "s3");
        k = hmac(k, "aws4_request");
        String signature = hex(hmac(k, toSign));

        HttpURLConnection c = (HttpURLConnection) new URL(scheme + "://" + host + path).openConnection();
        c.setRequestMethod("PUT");
        c.setDoOutput(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(120000);
        c.setFixedLengthStreamingMode(data.length);
        c.setRequestProperty("Content-Type", type);
        if (acl) c.setRequestProperty("x-amz-acl", "public-read");
        c.setRequestProperty("x-amz-content-sha256", payloadHash);
        c.setRequestProperty("x-amz-date", amzDate);
        c.setRequestProperty("Authorization", "AWS4-HMAC-SHA256 Credential=" + accessKey + "/" + scope
                + ", SignedHeaders=" + signed + ", Signature=" + signature);
        try (OutputStream o = c.getOutputStream()) {
            o.write(data);
        }
        int st = c.getResponseCode();
        if (st < 200 || st >= 300) {
            String err = "";
            try (InputStream e = c.getErrorStream()) {
                if (e != null) {
                    java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                    byte[] chunk = new byte[4096];
                    for (int n; (n = e.read(chunk)) > 0; ) buf.write(chunk, 0, n);
                    err = buf.toString("UTF-8");
                }
            } catch (Exception ignored) {
            }
            c.disconnect();
            throw new Refused(st, "Storage refused the upload (" + st + ")"
                    + (err.contains("<Code>") ? ": " + between(err, "<Code>", "</Code>") : "")
                    + (err.contains("<Message>") ? " – " + between(err, "<Message>", "</Message>") : ""));
        }
        c.disconnect();
        if (!publicBase.isEmpty()) return publicBase.replaceAll("/+$", "") + "/" + encodePath(key);
        return scheme + "://" + host + path;
    }

    /**
     * Tlon's hosted storage, as Tlon's app uploads (storageApi.ts): Memex
     * trades the %genuine secret for a presigned PUT URL and the file's
     * lasting address.
     */
    private String putMemex(String ship, byte[] data, String contentType, String ext) throws Exception {
        String who = ship.startsWith("~") ? ship.substring(1) : ship;
        String type = contentType == null || contentType.isEmpty() ? "application/octet-stream" : contentType;
        String name = "upload-" + Long.toString((long) (Math.random() * 1e9), 36)
                + (ext == null || ext.isEmpty() ? "" : "." + ext);
        // <ship>/<@da without ~>-<name>, as Tlon names them
        String fileKey = who + "/" + fmt("yyyy.M.d..HH.mm.ss", new Date()) + "-" + name;

        JSONObject ask = new JSONObject();
        ask.put("token", memexToken);
        ask.put("contentLength", data.length);
        ask.put("contentType", type);
        ask.put("fileName", fileKey);
        HttpURLConnection c = (HttpURLConnection) new URL(MEMEX + "/v1/" + who + "/upload").openConnection();
        c.setRequestMethod("PUT");
        c.setDoOutput(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setRequestProperty("Content-Type", "application/json");
        byte[] askBytes = ask.toString().getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(askBytes.length);
        try (OutputStream o = c.getOutputStream()) {
            o.write(askBytes);
        }
        int st = c.getResponseCode();
        if (st < 200 || st >= 300) {
            c.disconnect();
            throw new Refused(st, "Tlon's hosted storage refused the upload (" + st + ")");
        }
        JSONObject got = new JSONObject(readAll(c.getInputStream()));
        c.disconnect();
        String uploadUrl = got.optString("url");
        String hostedUrl = got.optString("filePath");
        if (uploadUrl.isEmpty() || hostedUrl.isEmpty()) throw new IOException("Tlon's hosted storage gave no upload address");

        HttpURLConnection u = (HttpURLConnection) new URL(uploadUrl).openConnection();
        u.setRequestMethod("PUT");
        u.setDoOutput(true);
        u.setConnectTimeout(20000);
        u.setReadTimeout(300000);
        u.setFixedLengthStreamingMode(data.length);
        u.setRequestProperty("Content-Type", type);
        u.setRequestProperty("Cache-Control", "public, max-age=3600");
        try (OutputStream o = u.getOutputStream()) {
            o.write(data);
        }
        int up = u.getResponseCode();
        u.disconnect();
        if (up < 200 || up >= 300) throw new Refused(up, "Tlon's hosted storage refused the file (" + up + ")");
        return hostedUrl;
    }

    private static String readAll(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
        byte[] chunk = new byte[4096];
        for (int n; (n = in.read(chunk)) > 0; ) buf.write(chunk, 0, n);
        return buf.toString("UTF-8");
    }

    // ---------------------------------------------------------------

    private static String between(String s, String a, String b) {
        int i = s.indexOf(a), j = s.indexOf(b);
        return i >= 0 && j > i ? s.substring(i + a.length(), j) : "";
    }

    private static String fmt(String pattern, Date d) {
        SimpleDateFormat f = new SimpleDateFormat(pattern, Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(d);
    }

    /** RFC 3986, as SigV4 wants: only A-Z a-z 0-9 - _ . ~ stay as they are. */
    private static String encode(String s) {
        StringBuilder out = new StringBuilder();
        for (byte b : s.getBytes(StandardCharsets.UTF_8)) {
            char ch = (char) (b & 0xff);
            if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')
                    || ch == '-' || ch == '_' || ch == '.' || ch == '~') out.append(ch);
            else out.append(String.format("%%%02X", b & 0xff));
        }
        return out.toString();
    }

    private static String encodePath(String key) {
        StringBuilder out = new StringBuilder();
        for (String part : key.split("/", -1)) {
            if (out.length() > 0) out.append('/');
            out.append(encode(part));
        }
        return out.toString();
    }

    private static byte[] sha256(byte[] b) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(b);
    }

    private static byte[] hmac(byte[] key, String msg) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(msg.getBytes(StandardCharsets.UTF_8));
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }
}
