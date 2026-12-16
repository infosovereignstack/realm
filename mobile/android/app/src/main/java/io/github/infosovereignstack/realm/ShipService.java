package io.github.infosovereignstack.realm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Keeps Realm connected to the ship while the app is closed, and shows a
 * notification for each event Tlon's %activity says to notify about
 * (DMs and mentions by default, as the user set them in Tlon). There is
 * no push server: the phone listens to the ship itself.
 */
public class ShipService extends Service implements ShipClient.Listener {
    private static final String TAG = "RealmService";
    static final String CH_CONNECTION = "connection";
    static final String CH_MESSAGES = "messages";
    private static final int ONGOING_ID = 1;

    /** The chat the app shows right now, if it is on screen (no notifications for it). */
    static volatile String openChat = null;
    static volatile boolean appVisible = false;
    /** The ship we're on a call with, if any: the service then also holds the microphone. */
    static volatile String inCallWith = null;
    private static volatile ShipService instance;
    private volatile boolean trunkReady = false;

    private ShipClient client;
    private ScheduledExecutorService exec;
    private ConnectivityManager.NetworkCallback netCallback;
    private long backoffMs = 2000;
    private long nextTry = 0;

    // names for notifications: ship -> nickname, nest -> channel title
    private final Map<String, String> nicknames = new ConcurrentHashMap<>();
    private final Map<String, String> channelTitles = new ConcurrentHashMap<>();
    private final Map<String, String> groupTitles = new ConcurrentHashMap<>();
    private long namesAt = 0;

    public static void start(Context ctx) {
        Intent i = new Intent(ctx, ShipService.class);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    public static void stop(Context ctx) {
        ctx.stopService(new Intent(ctx, ShipService.class));
    }

    static void makeChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        NotificationChannel conn = new NotificationChannel(CH_CONNECTION, "Connection to your ship", NotificationManager.IMPORTANCE_MIN);
        conn.setDescription("Shown while Realm keeps listening to your ship for messages");
        conn.setShowBadge(false);
        nm.createNotificationChannel(conn);
        NotificationChannel msgs = new NotificationChannel(CH_MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH);
        msgs.setDescription("Direct messages and mentions, as you set them in Tlon");
        nm.createNotificationChannel(msgs);
        Calls.makeChannel(ctx);
        Updater.makeChannel(ctx);
    }

    /**
     * Call mode, from the page: [peer] and call [id] while a call is on
     * ([out] if we placed it, [active] once it connects), no peer when it
     * ends ([why]: how, for Android). Mirrors the call to Android (CallService),
     * routes its audio, and holds the microphone in the background.
     */
    static void setInCall(Context ctx, String peer, String id, boolean out, boolean active, String why) {
        boolean was = inCallWith != null;
        inCallWith = peer;
        if (peer != null && id != null) {
            if (out) CallService.placeOut(ctx, id, peer, nameOf(peer));
            if (!out || active) CallService.activate(id);
        } else if (peer == null) {
            CallService.endAll(CallService.causeOf(why));
        }
        if (was != (peer != null)) Calls.callAudio(ctx, peer != null);
        ShipService s = instance;
        if (s != null) s.goForeground();
    }

    /** What the user calls [ship] (its nickname), when the service knows. */
    static String nameOf(String ship) {
        ShipService s = instance;
        return s == null ? ship : s.name(ship);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        makeChannels(this);
        client = ShipClient.get(this);
        client.addListener(this);
        exec = Executors.newSingleThreadScheduledExecutor();
        instance = this;
        CallService.register(this);
    }

    /** Foreground, and during a call also with the microphone, so the call goes on in the background. */
    private void goForeground() {
        Notification n = ongoing(client.getStatus());
        int plain = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING : 0;
        int mic = plain | (Build.VERSION.SDK_INT >= 30 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
        int call = mic | (Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL : 0);
        // during a call: the microphone (and, where Android has it, the call type)
        int[] tries = inCallWith == null ? new int[]{plain} : new int[]{call, mic, plain};
        for (int type : tries) {
            try {
                ServiceCompat.startForeground(this, ONGOING_ID, n, type);
                return;
            } catch (Exception e) {
                // no microphone permission yet, say: try with less
                Log.w(TAG, "foreground " + type, e);
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        goForeground();
        if (!client.isLoggedIn()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (netCallback == null) {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            netCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    // back online: try right away
                    backoffMs = 2000;
                    nextTry = 0;
                    exec.execute(ShipService.this::tick);
                }
            };
            try {
                cm.registerDefaultNetworkCallback(netCallback);
            } catch (Exception e) {
                Log.w(TAG, "network callback", e);
            }
            exec.scheduleWithFixedDelay(this::tick, 0, 15, TimeUnit.SECONDS);
        }
        return START_STICKY;
    }

    /** Reconnects when the channel is down, backing off up to five minutes. */
    private void tick() {
        try {
            if (!client.isLoggedIn()) {
                stopSelf();
                return;
            }
            client.subscribe("activity", "/v4/notifications");
            if (System.currentTimeMillis() - namesAt > 30 * 60 * 1000) {
                refreshNames();
                checkTrunk();
                // updates: looks every 6 hours (Updater), off this thread: a download takes a while
                new Thread(() -> Updater.maybeUpdate(getApplicationContext()), "realm-update").start();
            }
            if (client.isRunning()) {
                backoffMs = 2000;
                return;
            }
            if (System.currentTimeMillis() < nextTry) return;
            try {
                client.ensureChannel();
            } catch (Exception e) {
                Log.w(TAG, "connect failed", e);
                nextTry = System.currentTimeMillis() + backoffMs;
                backoffMs = Math.min(backoffMs * 2, 5 * 60 * 1000);
            }
        } catch (Exception e) {
            Log.w(TAG, "tick", e);
        }
    }

    /** Calls ring only through %trunk (wire 8 or newer, as the desktop needs). */
    private void checkTrunk() {
        try {
            String v = client.scry("trunk", "/version");
            trunkReady = v != null && new JSONObject(v).optInt("wire", 0) >= 8;
            if (trunkReady) client.subscribe("trunk", "/calls");
        } catch (Exception e) {
            trunkReady = false;
        }
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        client.removeListener(this);
        if (netCallback != null) {
            try {
                getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCallback);
            } catch (Exception ignored) {
            }
        }
        exec.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ---------------------------------------------------------------
    // the ongoing notification

    private Notification ongoing(String status) {
        String ship = client.getShip() == null ? "your ship" : client.getShip();
        String text;
        if (inCallWith != null) status = "call";
        switch (status) {
            case "call": text = "On a call with " + name(inCallWith); break;
            case "connected": text = "Connected to " + ship; break;
            case "connecting": text = "Connecting to " + ship + "…"; break;
            default: text = "Waiting to reach " + ship;
        }
        return new NotificationCompat.Builder(this, CH_CONNECTION)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle("Realm")
                .setContentText(text)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setContentIntent(openIntent(null))
                .build();
    }

    @Override
    public void onStatus(String status) {
        if ("logged-out".equals(status)) {
            stopSelf();
            return;
        }
        try {
            NotificationManagerCompat.from(this).notify(ONGOING_ID, ongoing(status));
        } catch (SecurityException ignored) {
        }
    }

    private PendingIntent openIntent(String chat) {
        Intent i = new Intent(this, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (chat != null) i.putExtra("open", chat);
        int code = chat == null ? 0 : chat.hashCode();
        return PendingIntent.getActivity(this, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------------------------------------------------------------
    // message notifications

    @Override
    public void onFact(String app, String path, JSONObject json) {
        if ("trunk".equals(app) && "/calls".equals(path)) {
            Calls.onFact(this, json, this::name);
            return;
        }
        if (!"activity".equals(app) || !"/v4/notifications".equals(path)) return;
        try {
            JSONObject event = json.optJSONObject("event");
            if (event == null || !event.optBoolean("notified", true)) return;
            Iterator<String> keys = event.keys();
            String kind = null;
            while (keys.hasNext()) {
                String k = keys.next();
                if (!"notified".equals(k)) kind = k;
            }
            if (kind == null) return;
            JSONObject e = event.getJSONObject(kind);
            notifyEvent(kind, e);
        } catch (Exception ex) {
            Log.w(TAG, "notification event", ex);
        }
    }

    private void notifyEvent(String kind, JSONObject e) {
        String chat;
        String title;
        String author = null;
        JSONObject key = e.optJSONObject("key");
        if (key != null) {
            String id = key.optString("id");
            if (id.contains("/")) author = id.substring(0, id.indexOf('/'));
        }
        if (kind.startsWith("dm-")) {
            JSONObject whom = e.optJSONObject("whom");
            if (whom == null) return;
            if (whom.has("ship")) {
                String ship = sig(whom.optString("ship"));
                chat = "/dm/" + ship;
                title = name(ship);
            } else {
                String club = whom.optString("club");
                chat = "/club/" + club;
                title = "Group chat";
            }
            if (kind.equals("dm-invite")) {
                post(chat, title, "wants to chat", null);
                return;
            }
        } else if (kind.equals("post") || kind.equals("reply")) {
            String nest = e.optString("channel");
            String group = e.optString("group");
            if (!nest.startsWith("chat/")) {
                // a notebook or gallery post: open the group's chat list
                chat = null;
            } else {
                chat = "/spaces/" + group + "/chats/" + nest;
            }
            String ch = channelTitles.get(nest);
            String gr = groupTitles.get(group);
            title = ch != null ? (gr != null ? ch + " · " + gr : ch) : (gr != null ? gr : group);
        } else if (kind.equals("group-invite")) {
            String group = e.optString("group");
            post(null, "Group invite", name(sig(e.optString("ship"))) + " invited you to " + group, null);
            return;
        } else {
            return;
        }
        if (appVisible && chat != null && chat.equals(openChat)) return;
        String body = storyText(e.optJSONArray("content"));
        if (kind.endsWith("reply")) body = "↳ " + body;
        String who = author != null ? name(author) : null;
        post(chat, title, body, who != null && !who.equals(title) ? who : null);
    }

    private void post(String chat, String title, String body, String who) {
        String text = who != null ? who + ": " + body : body;
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CH_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setColor(0xFF4E9EFD)
                .setContentIntent(openIntent(chat));
        if (chat != null) b.setGroup(chat);
        try {
            int id = chat == null ? (int) (System.currentTimeMillis() & 0x7fffffff) : chat.hashCode();
            NotificationManagerCompat.from(this).notify(chat, id, b.build());
        } catch (SecurityException e) {
            Log.w(TAG, "notifications not allowed", e);
        }
    }

    private static String sig(String s) {
        return s.startsWith("~") ? s : "~" + s;
    }

    private String name(String ship) {
        String n = nicknames.get(ship);
        return n != null && !n.isEmpty() ? n : ship;
    }

    /** A Tlon story as one line of text. */
    static String storyText(JSONArray story) {
        if (story == null) return "";
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < story.length(); i++) {
            JSONObject verse = story.optJSONObject(i);
            if (verse == null) continue;
            if (verse.has("inline")) {
                if (out.length() > 0) out.append(' ');
                inlines(verse.optJSONArray("inline"), out);
            } else if (verse.has("block")) {
                JSONObject block = verse.optJSONObject("block");
                if (block == null) continue;
                if (out.length() > 0) out.append(' ');
                if (block.has("image")) out.append("📷 Image");
                else if (block.has("code")) out.append(block.optJSONObject("code").optString("code"));
                else if (block.has("link")) out.append(block.optJSONObject("link").optString("url"));
            }
        }
        String s = out.toString().trim();
        return s.isEmpty() ? "New message" : s;
    }

    private static void inlines(JSONArray arr, StringBuilder out) {
        if (arr == null) return;
        for (int i = 0; i < arr.length(); i++) {
            Object o = arr.opt(i);
            if (o instanceof String) {
                out.append((String) o);
            } else if (o instanceof JSONObject) {
                JSONObject in = (JSONObject) o;
                if (in.has("ship")) out.append(sig(in.optString("ship")));
                else if (in.has("break")) out.append(' ');
                else if (in.has("link")) out.append(in.optJSONObject("link").optString("href"));
                else if (in.has("inline-code")) out.append(in.optString("inline-code"));
                else if (in.has("code")) out.append(in.optString("code"));
                else if (in.has("tag")) out.append('#').append(in.optString("tag"));
                else {
                    for (String k : new String[]{"bold", "italics", "strike", "blockquote"}) {
                        if (in.has(k)) inlines(in.optJSONArray(k), out);
                    }
                }
            }
        }
    }

    /** Nicknames and channel titles, for readable notifications. */
    private void refreshNames() {
        namesAt = System.currentTimeMillis();
        try {
            for (String p : new String[]{"/v1/all", "/v1/book", "/all"}) {
                String body = client.scry("contacts", p);
                if (body == null) continue;
                JSONObject all = new JSONObject(body);
                Iterator<String> it = all.keys();
                while (it.hasNext()) {
                    String ship = it.next();
                    Object entry = all.opt(ship);
                    JSONObject c = entry instanceof JSONArray ? ((JSONArray) entry).optJSONObject(0)
                            : entry instanceof JSONObject ? (((JSONObject) entry).has("contact") ? ((JSONObject) entry).optJSONObject("contact") : (JSONObject) entry) : null;
                    if (c == null) continue;
                    Object nick = c.opt("nickname");
                    if (nick instanceof JSONObject) nick = ((JSONObject) nick).opt("value");
                    if (nick instanceof String && !((String) nick).isEmpty()) nicknames.put(sig(ship), (String) nick);
                }
                break;
            }
        } catch (Exception e) {
            Log.w(TAG, "contacts", e);
        }
        try {
            String body = null;
            for (String p : new String[]{"/v2/light/groups", "/v1/light/groups", "/groups/light"}) {
                body = client.scry("groups", p);
                if (body != null) break;
            }
            if (body == null) return;
            JSONObject groups = new JSONObject(body);
            Iterator<String> it = groups.keys();
            while (it.hasNext()) {
                String flag = it.next();
                JSONObject g = groups.optJSONObject(flag);
                if (g == null) continue;
                JSONObject meta = g.optJSONObject("meta");
                if (meta != null) groupTitles.put(flag, meta.optString("title", flag));
                JSONObject chans = g.optJSONObject("channels");
                if (chans == null) continue;
                Iterator<String> ci = chans.keys();
                while (ci.hasNext()) {
                    String nest = ci.next();
                    JSONObject cm = chans.optJSONObject(nest).optJSONObject("meta");
                    if (cm != null) channelTitles.put(nest, cm.optString("title", nest));
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "groups", e);
        }
    }
}
