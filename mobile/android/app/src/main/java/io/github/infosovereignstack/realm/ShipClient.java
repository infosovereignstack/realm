package io.github.infosovereignstack.realm;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * One connection to the user's ship over Eyre's HTTP API: log in with the
 * access code, scry, poke, and a channel whose subscriptions survive
 * reconnects. The app's UI and the background service share it, so the
 * ship sees a single client.
 */
public class ShipClient {
    private static final String TAG = "RealmShip";
    private static ShipClient instance;

    public interface Listener {
        /** A fact on one of our subscriptions. */
        void onFact(String app, String path, JSONObject json);

        /** A fact the {@link Feed} keeps, with its number there (0 for the rest). */
        default void onFact(String app, String path, JSONObject json, long n) {
            onFact(app, path, json);
        }

        /** connected, connecting, offline or logged-out */
        void onStatus(String status);
    }

    private final SharedPreferences prefs;
    private final Secrets secrets;
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();

    private String url;
    private String ship;
    private String cookie;

    // the channel
    private String channelId;
    private final AtomicInteger nextId = new AtomicInteger(1);
    private volatile int lastEventId = 0;
    private volatile int lastAcked = 0;
    private volatile Thread reader;
    private volatile boolean running = false;
    private volatile String status = "offline";
    // subscription key "app path" -> current channel id of the subscription
    private final Map<String, Integer> subs = new ConcurrentHashMap<>();
    private final Map<Integer, String> subKeys = new ConcurrentHashMap<>();
    private final Map<Integer, CompletableFuture<Void>> pokes = new ConcurrentHashMap<>();
    /** the open event stream, to cut it when it has gone quiet, and when it last said anything */
    private volatile HttpURLConnection stream;
    private volatile long lastHeard = 0;
    /** The ship drops a channel nobody has read for 12 hours; well before that, it's still ours. */
    private static final long CHANNEL_KEPT_MS = 6 * 60 * 60 * 1000L;
    /** Eyre sends a heartbeat every 20 s: past this, a sleeping phone's connection is likely dead. */
    private static final long QUIET_MS = 25_000;
    final Feed feed = new Feed();

    public static synchronized ShipClient get(Context ctx) {
        if (instance == null) instance = new ShipClient(ctx.getApplicationContext());
        return instance;
    }

    private ShipClient(Context ctx) {
        prefs = ctx.getSharedPreferences("ship", Context.MODE_PRIVATE);
        secrets = new Secrets(ctx);
        url = prefs.getString("url", null);
        ship = prefs.getString("ship", null);
        cookie = prefs.getString("cookie", null);
    }

    public void addListener(Listener l) { listeners.add(l); }
    public void removeListener(Listener l) { listeners.remove(l); }
    public String getShip() { return ship; }
    public String getUrl() { return url; }
    public String getStatus() { return status; }
    public boolean isLoggedIn() { return ship != null && url != null && secrets.get("code") != null; }

    private void setStatus(String s) {
        if (s.equals(status)) return;
        status = s;
        for (Listener l : listeners) l.onStatus(s);
    }

    // ---------------------------------------------------------------
    // login

    /** Logs in with the access code; returns the ship's name. */
    public synchronized String login(String rawUrl, String code) throws Exception {
        String base = normalize(rawUrl);
        code = cleanCode(code);
        String c = requestCookie(base, code);
        String name = c.substring("urbauth-".length(), c.indexOf('='));
        url = base;
        ship = name;
        cookie = c;
        secrets.put("code", code);
        prefs.edit().putString("url", url).putString("ship", ship).putString("cookie", cookie).apply();
        return name;
    }

    public synchronized void logout() {
        stop();
        subs.clear();
        subKeys.clear();
        feed.restart();
        url = null;
        ship = null;
        cookie = null;
        secrets.remove("code");
        prefs.edit().clear().apply();
        setStatus("logged-out");
    }

    private static String normalize(String raw) {
        String u = raw.trim();
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "https://" + u;
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        return u;
    }

    /** "~sampel-ticlyt-…" and "sampel-ticlyt-…" are the same code. */
    private static String cleanCode(String code) {
        String c = code.trim();
        return c.startsWith("~") ? c.substring(1) : c;
    }

    private static String requestCookie(String base, String code) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(base + "/~/login").openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        byte[] body = ("password=" + URLEncoder.encode(cleanCode(code), "UTF-8")).getBytes(StandardCharsets.UTF_8);
        try (OutputStream o = c.getOutputStream()) { o.write(body); }
        int st = c.getResponseCode();
        List<String> sets = c.getHeaderFields().get("Set-Cookie");
        if (sets == null) sets = c.getHeaderFields().get("set-cookie");
        c.disconnect();
        // a wrong code still gets a guest cookie (with a 400): that's no login
        if (st == 400 || st == 401 || st == 403) throw new Exception("code");
        if (st >= 500) throw new Exception("unreachable");
        if (sets != null) {
            for (String s : sets) {
                if (s.startsWith("urbauth-")) return s.split(";")[0];
            }
        }
        if (st == 400 || st == 401 || st == 403 || st == 200) throw new Exception("code");
        throw new Exception("unreachable");
    }

    /** The login cookie ("urbauth-~ship=…"), for a WebView showing one of the ship's apps. */
    public synchronized String webCookie() throws Exception {
        if (cookie == null) {
            relogin();
            return cookie;
        }
        // A cookie the ship has forgotten gets 401 everywhere, even on an
        // app's page; /~/name is the cheapest place to find out.
        HttpURLConnection c = open("GET", "/~/name");
        int st = c.getResponseCode();
        c.disconnect();
        if (st == 401 || st == 403) relogin();
        return cookie;
    }

    /** A new login cookie: an app's page went to the ship's login page. */
    public synchronized String freshCookie() throws Exception {
        relogin();
        return cookie;
    }

    /** A new cookie with the stored code, when the old one ran out. */
    private synchronized void relogin() throws Exception {
        String code = secrets.get("code");
        if (code == null || url == null) throw new Exception("logged-out");
        cookie = requestCookie(url, code);
        prefs.edit().putString("cookie", cookie).apply();
    }

    // ---------------------------------------------------------------
    // plain requests

    private HttpURLConnection open(String method, String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        if (cookie != null) c.setRequestProperty("Cookie", cookie);
        return c;
    }

    private static String readAll(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toString("UTF-8");
    }

    /** GET /~/scry/<app><path>.json; null when the ship has nothing there. */
    public String scry(String app, String path) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection c = open("GET", "/~/scry/" + app + path + ".json");
            int st = c.getResponseCode();
            if ((st == 401 || st == 403) && attempt == 0) {
                c.disconnect();
                relogin();
                continue;
            }
            if (st >= 400) {
                c.disconnect();
                return null;
            }
            String body = readAll(c.getInputStream());
            c.disconnect();
            return body;
        }
        return null;
    }

    /** GET a file the ship serves (with our login), as text; null if it hasn't one. */
    public String getText(String path) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection c = open("GET", path);
            int st = c.getResponseCode();
            if ((st == 401 || st == 403) && attempt == 0) {
                c.disconnect();
                relogin();
                continue;
            }
            if (st >= 400) {
                c.disconnect();
                return null;
            }
            String body = readAll(c.getInputStream());
            c.disconnect();
            return body;
        }
        return null;
    }

    /** What the ship answered a plain request: everything Grubbery's apps need. */
    public static class Answer {
        public int status;
        public String contentType;
        /** where a redirect went (Lattice's forms answer 303) */
        public String location;
        public String disposition;
        public byte[] body;
    }

    /**
     * Any request to the ship with our login (Grubbery's apps: Mail, Calendar,
     * Forum). Redirects are handed back, not followed; a lapsed login is
     * renewed once.
     */
    public Answer request(String method, String path, byte[] body, String contentType, String accept) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection c = open(method, path);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Accept", accept == null ? "application/json" : accept);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", contentType == null ? "application/octet-stream" : contentType);
                c.setFixedLengthStreamingMode(body.length);
                try (java.io.OutputStream out = c.getOutputStream()) {
                    out.write(body);
                }
            }
            int st = c.getResponseCode();
            if ((st == 401 || st == 403) && attempt == 0) {
                c.disconnect();
                relogin();
                continue;
            }
            Answer a = new Answer();
            a.status = st;
            a.contentType = c.getContentType();
            a.location = c.getHeaderField("Location");
            a.disposition = c.getHeaderField("Content-Disposition");
            InputStream in = st >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (in != null) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            c.disconnect();
            a.body = out.toByteArray();
            return a;
        }
        throw new IOException("not logged in");
    }

    /**
     * A server-sent event stream from the ship (Grubbery's /keep), open and
     * answering 200; the caller reads it and disconnects.
     */
    public HttpURLConnection openStream(String path) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection c = open("GET", path);
            c.setReadTimeout(0);
            c.setRequestProperty("Accept", "text/event-stream");
            int st = c.getResponseCode();
            if ((st == 401 || st == 403) && attempt == 0) {
                c.disconnect();
                relogin();
                continue;
            }
            if (st != 200) {
                c.disconnect();
                throw new IOException("stream " + st);
            }
            return c;
        }
        throw new IOException("not logged in");
    }

    /** Sends channel actions, making the channel if it isn't there yet. */
    private void put(JSONArray actions) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection c = open("PUT", "/~/channel/" + channelId);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream o = c.getOutputStream()) {
                o.write(actions.toString().getBytes(StandardCharsets.UTF_8));
            }
            int st = c.getResponseCode();
            c.disconnect();
            if ((st == 401 || st == 403) && attempt == 0) {
                relogin();
                continue;
            }
            if (st >= 400) throw new IOException("channel PUT " + st);
            return;
        }
    }

    /** Pokes an agent on our ship and waits for its ack. */
    public void poke(String app, String mark, Object json) throws Exception {
        ensureChannel();
        int id = nextId.getAndIncrement();
        CompletableFuture<Void> done = new CompletableFuture<>();
        pokes.put(id, done);
        JSONObject a = new JSONObject();
        a.put("id", id);
        a.put("action", "poke");
        a.put("ship", ship.replace("~", ""));
        a.put("app", app);
        a.put("mark", mark);
        a.put("json", json);
        put(new JSONArray().put(a));
        try {
            done.get(30, TimeUnit.SECONDS);
        } finally {
            pokes.remove(id);
        }
    }

    // ---------------------------------------------------------------
    // subscriptions and the channel

    /** Keeps a subscription open, across reconnects, until unsubscribed. */
    public synchronized void subscribe(String app, String path) throws Exception {
        String key = app + " " + path;
        if (subs.containsKey(key)) return;
        subs.put(key, 0);
        // heard only from now on
        String[] kp = key.split(" ", 2);
        if (Feed.keeps(kp[0], kp[1])) feed.restart();
        // without a channel, the next ensureChannel subscribes it
        if (isRunning()) sendSubscribe(key);
    }

    public void unsubscribe(String app, String path) {
        String key = app + " " + path;
        Integer id = subs.remove(key);
        if (id == null || id == 0) return;
        subKeys.remove(id);
        try {
            JSONObject a = new JSONObject();
            a.put("id", nextId.getAndIncrement());
            a.put("action", "unsubscribe");
            a.put("subscription", id);
            put(new JSONArray().put(a));
        } catch (Exception e) {
            Log.w(TAG, "unsubscribe", e);
        }
    }

    private void sendSubscribe(String key) throws Exception {
        String[] parts = key.split(" ", 2);
        int id = nextId.getAndIncrement();
        subs.put(key, id);
        subKeys.put(id, key);
        JSONObject a = new JSONObject();
        a.put("id", id);
        a.put("action", "subscribe");
        a.put("ship", ship.replace("~", ""));
        a.put("app", parts[0]);
        a.put("path", parts[1]);
        put(new JSONArray().put(a));
    }

    /**
     * Opens the channel and its event stream, if they aren't open. A channel
     * we lost touch with is taken up where it was, if the ship still has it:
     * it kept everything that happened meanwhile. Otherwise a new one is made.
     */
    public synchronized void ensureChannel() throws Exception {
        if (isRunning()) return;
        if (!isLoggedIn()) throw new Exception("logged-out");
        setStatus("connecting");
        if (cookie == null) relogin();
        if (channelId != null && System.currentTimeMillis() - lastHeard < CHANNEL_KEPT_MS) {
            HttpURLConnection c = openEvents(channelId);
            int st = c.getResponseCode();
            if (st == 401 || st == 403) {
                c.disconnect();
                relogin();
                c = openEvents(channelId);
                st = c.getResponseCode();
            }
            if (st == 200) {
                read(channelId, c);
                // asked for while we were out of touch
                for (Map.Entry<String, Integer> e : new ArrayList<>(subs.entrySet()))
                    if (e.getValue() == 0) sendSubscribe(e.getKey());
                return;
            }
            c.disconnect();
            // busy, or a proxy in front of it down: the channel may well be there still
            if (st >= 500) throw new IOException("channel GET " + st);
        }
        channelId = "realm-mobile-" + System.currentTimeMillis() + "-" + Math.round(Math.random() * 1e6);
        lastEventId = 0;
        lastAcked = 0;
        lastHeard = 0;
        subKeys.clear();
        // eyre makes the channel on its first PUT: our subscriptions, or with
        // none yet an ack (a |hi would print in the ship's dojo each reconnect)
        JSONArray first = new JSONArray();
        for (String key : new ArrayList<>(subs.keySet())) {
            String[] parts = key.split(" ", 2);
            int id = nextId.getAndIncrement();
            subs.put(key, id);
            subKeys.put(id, key);
            JSONObject a = new JSONObject();
            a.put("id", id);
            a.put("action", "subscribe");
            a.put("ship", ship.replace("~", ""));
            a.put("app", parts[0]);
            a.put("path", parts[1]);
            first.put(a);
        }
        if (first.length() == 0) {
            JSONObject ack = new JSONObject();
            ack.put("id", nextId.getAndIncrement());
            ack.put("action", "ack");
            ack.put("event-id", 0);
            first.put(ack);
        }
        // whatever happened between the old channel and this one, we didn't hear
        feed.restart();
        try {
            put(first);
        } catch (Exception e) {
            channelId = null; // it may or may not be there: next time, another
            throw e;
        }
        read(channelId, null);
    }

    /** The channel's event stream, from after the last event we have. */
    private HttpURLConnection openEvents(String chan) throws IOException {
        HttpURLConnection c = open("GET", "/~/channel/" + chan);
        c.setRequestProperty("Accept", "text/event-stream");
        if (lastEventId > 0) c.setRequestProperty("Last-Event-ID", Integer.toString(lastEventId));
        // eyre sends a heartbeat every 20 s: silence means the link is dead
        c.setReadTimeout(90000);
        return c;
    }

    private void read(String chan, HttpURLConnection opened) {
        running = true;
        reader = new Thread(() -> readStream(chan, opened), "realm-channel");
        reader.start();
    }

    /**
     * Realm came on screen: if the stream has been quiet for longer than a
     * heartbeat, the phone slept through its end. Don't wait to find out;
     * take it up again now. [moved]: the phone changed networks, so it's dead anyway.
     */
    public void wake(boolean moved) {
        HttpURLConnection c = stream;
        Thread r = reader;
        if (!isRunning()) return;
        if (c == null) {
            // between two tries: no more waiting
            r.interrupt();
        } else if (moved || System.currentTimeMillis() - lastHeard > QUIET_MS) {
            Log.i(TAG, moved ? "network changed, resuming" : "stream quiet, resuming now");
            hurry = true;
            new Thread(c::disconnect, "realm-wake").start();
        }
    }

    /** the next try comes at once */
    private volatile boolean hurry = false;

    /** Closes the channel (the service reconnects when it wants to). */
    public synchronized void stop() {
        running = false;
        Thread r = reader;
        reader = null;
        if (r != null) r.interrupt();
        final String old = channelId;
        channelId = null;
        if (old != null && url != null) {
            new Thread(() -> {
                try {
                    HttpURLConnection c = open("DELETE", "/~/channel/" + old);
                    c.getResponseCode();
                    c.disconnect();
                } catch (Exception ignored) {
                }
            }).start();
        }
        setStatus("offline");
    }

    public boolean isRunning() {
        return running && reader != null && reader.isAlive();
    }

    /**
     * Reads the channel's events. When the stream breaks (a proxy in front of
     * the ship, a flaky network), it comes back to the same channel with
     * Last-Event-ID: eyre keeps the subscriptions and sends again whatever we
     * missed, so no signal or message falls into the gap. After several failed
     * tries it gives up, and the service tries the same channel again later.
     */
    private void readStream(String chan, HttpURLConnection opened) {
        int failures = 0;
        HttpURLConnection next = opened;
        try {
            while (running && chan.equals(channelId)) {
                boolean heard = false;
                HttpURLConnection c = null;
                try {
                    c = next != null ? next : openEvents(chan);
                    next = null;
                    int st = c.getResponseCode();
                    if (st == 401 || st == 403) {
                        // the login ran out: a new one, and the same channel
                        c.disconnect();
                        relogin();
                        c = openEvents(chan);
                        st = c.getResponseCode();
                    }
                    if (st >= 400 && st < 500) {
                        // the ship has let this channel go: a new one, at once
                        Log.w(TAG, "channel gone: " + st);
                        lastHeard = 0;
                        break;
                    }
                    if (st != 200) throw new IOException("channel GET " + st);
                    lastHeard = System.currentTimeMillis();
                    stream = c;
                    setStatus("connected");
                    BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
                    StringBuilder data = new StringBuilder();
                    int eventId = 0;
                    String line;
                    while (running && chan.equals(channelId) && (line = in.readLine()) != null) {
                        heard = true;
                        lastHeard = System.currentTimeMillis();
                        if (line.startsWith("id:")) {
                            eventId = Integer.parseInt(line.substring(3).trim());
                        } else if (line.startsWith("data:")) {
                            data.append(line.substring(5).trim());
                        } else if (line.isEmpty() && data.length() > 0) {
                            handleEvent(eventId, data.toString());
                            data.setLength(0);
                        }
                    }
                    if (running && chan.equals(channelId)) Log.i(TAG, "channel stream closed, resuming");
                } catch (Exception e) {
                    if (running) Log.i(TAG, "channel stream ended, resuming: " + e.getMessage());
                } finally {
                    stream = null;
                    if (c != null) c.disconnect();
                }
                if (!running || !chan.equals(channelId)) break;
                failures = heard ? 1 : failures + 1;
                if (failures > 4) break;
                if (hurry) {
                    hurry = false;
                    continue;
                }
                try {
                    Thread.sleep(1000L * failures);
                } catch (InterruptedException ie) {
                    // told to stop, or to hurry (wake)
                    if (!running) break;
                }
            }
        } finally {
            synchronized (this) {
                if (chan.equals(channelId)) {
                    running = false;
                    setStatus("offline");
                }
            }
        }
    }

    private void handleEvent(int eventId, String raw) {
        // a resumed stream starts after Last-Event-ID; anything older is a repeat
        if (eventId > 0 && eventId <= lastEventId) return;
        lastEventId = Math.max(lastEventId, eventId);
        if (lastEventId - lastAcked >= 20) {
            final int ack = lastEventId;
            lastAcked = ack;
            new Thread(() -> {
                try {
                    JSONObject a = new JSONObject();
                    a.put("id", nextId.getAndIncrement());
                    a.put("action", "ack");
                    a.put("event-id", ack);
                    put(new JSONArray().put(a));
                } catch (Exception e) {
                    Log.w(TAG, "ack", e);
                }
            }).start();
        }
        try {
            JSONObject ev = new JSONObject(raw);
            int id = ev.optInt("id");
            String response = ev.optString("response");
            switch (response) {
                case "poke": {
                    CompletableFuture<Void> f = pokes.get(id);
                    if (f != null) {
                        if (ev.has("err")) f.completeExceptionally(new Exception(ev.optString("err")));
                        else f.complete(null);
                    }
                    break;
                }
                case "subscribe":
                    if (ev.has("err")) {
                        Log.w(TAG, "subscription refused: " + subKeys.get(id));
                    }
                    break;
                case "diff": {
                    String key = subKeys.get(id);
                    if (key == null) break;
                    String[] parts = key.split(" ", 2);
                    Object json = ev.opt("json");
                    JSONObject wrapped = json instanceof JSONObject ? (JSONObject) json : new JSONObject().put("value", json);
                    long n = Feed.keeps(parts[0], parts[1]) ? feed.add(parts[0], parts[1], wrapped) : 0;
                    for (Listener l : listeners) l.onFact(parts[0], parts[1], wrapped, n);
                    break;
                }
                case "quit": {
                    // the agent kicked us: subscribe again
                    String key = subKeys.remove(id);
                    if (key != null && subs.containsKey(key)) {
                        String[] kp = key.split(" ", 2);
                        if (Feed.keeps(kp[0], kp[1])) feed.restart();
                        new Thread(() -> {
                            try {
                                sendSubscribe(key);
                            } catch (Exception e) {
                                Log.w(TAG, "resubscribe", e);
                            }
                        }).start();
                    }
                    break;
                }
                default:
                    break;
            }
        } catch (Exception e) {
            Log.w(TAG, "bad event", e);
        }
    }
}
