package io.github.infosovereignstack.realm;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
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
    static final String CH_REACH = "reach";
    static final String CH_MAIL = "mail";
    /** The tag of mail notifications, and the "open chat" while Mail is on screen. */
    static final String MAIL_TAG = "realm:mail";
    static final String CH_REACH_ALARM = "reach-alarm";
    private static final int ONGOING_ID = 1;
    private static final int REACH_ID = 7;

    /** The chat the app shows right now, if it is on screen (no notifications for it). */
    static volatile String openChat = null;
    static volatile boolean appVisible = false;
    /** since when, for what should wait until the user has had a moment (Updater) */
    static volatile long visibleSince = 0;
    /** The ship we're on a call with, if any: the service then also holds the microphone. */
    static volatile String inCallWith = null;
    private static volatile ShipService instance;
    private volatile boolean trunkReady = false;

    private ShipClient client;
    private ScheduledExecutorService exec;
    private ConnectivityManager.NetworkCallback netCallback;
    private long backoffMs = 2000;
    private long nextTry = 0;
    /** Since when the ship hasn't been reachable (0 while connected), and whether we said so. */
    private volatile long downSince = 0;
    private volatile boolean reachNotified = false;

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
        NotificationChannel mail = new NotificationChannel(CH_MAIL, "Mail", NotificationManager.IMPORTANCE_HIGH);
        mail.setDescription("New mail in your inbox (Realm's Mail, on Auspex)");
        nm.createNotificationChannel(mail);
        NotificationChannel reach = new NotificationChannel(CH_REACH, "Unable to reach ship", NotificationManager.IMPORTANCE_HIGH);
        reach.setDescription("When Realm has been out of touch with your ship for the time you chose");
        nm.createNotificationChannel(reach);
        NotificationChannel alarm = new NotificationChannel(CH_REACH_ALARM, "Unable to reach ship (alarm)", NotificationManager.IMPORTANCE_HIGH);
        alarm.setDescription("The same, with an alarm that rings until you open it or Realm reconnects");
        alarm.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
                new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
        alarm.enableVibration(true);
        alarm.setVibrationPattern(new long[]{0, 1000, 800, 1000, 800});
        alarm.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(alarm);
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
            if (!out || active) CallService.activate(id, active);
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
        if (ship.startsWith("room:")) return ship.substring(5);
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
        if (downSince == 0 && !"connected".equals(client.getStatus())) {
            downSince = System.currentTimeMillis();
            scheduleReach();
        }
        if (netCallback == null) {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            netCallback = new ConnectivityManager.NetworkCallback() {
                private boolean first = true;

                @Override
                public void onLost(Network network) {
                    // find out now, not when the read times out
                    client.wake(true);
                }

                @Override
                public void onAvailable(Network network) {
                    // (the first is the network we're on, as we start listening)
                    if (!first) client.wake(true);
                    first = false;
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
        } else if (appVisible) {
            // Realm was opened: whatever the wait was, look now
            client.wake(false);
            backoffMs = 2000;
            nextTry = 0;
            exec.execute(this::tick);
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
            // what the page shows, followed here too: it's there when Realm opens (Feed),
            // and a chat read on another device takes its notification with it
            client.subscribe("activity", "/v4");
            client.subscribe("chat", "/v4");
            client.subscribe("channels", "/v4");
            checkReach();
            // connected first: names, mail and updates can wait for that
            connect();
            clearReadElsewhere();
            if (System.currentTimeMillis() - mailCheckedAt > 30 * 60 * 1000) startMail();
            if (System.currentTimeMillis() - namesAt > 30 * 60 * 1000) {
                refreshNames();
                checkTrunk();
                // updates: looks every 6 hours (Updater), off this thread: a download takes a while
                new Thread(() -> Updater.maybeUpdate(getApplicationContext()), "realm-update").start();
            }
        } catch (Exception e) {
            Log.w(TAG, "tick", e);
        }
    }

    private void connect() {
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
    }

    // ---------------------------------------------------------------
    // read on another device (Tlon's web page, Realm's desktop): its notification goes

    /** A notification's tag (Realm's path for the chat) as %activity names the chat. */
    static String sourceOf(String tag) {
        if (tag == null) return null;
        if (tag.startsWith("/dm/")) return "ship/" + tag.substring(4);
        if (tag.startsWith("/club/")) return "club/" + tag.substring(6);
        int at = tag.indexOf("/chats/");
        if (tag.startsWith("/spaces/") && at > 0) return "channel/" + tag.substring(at + 7);
        return null;
    }

    /** Takes down the notifications of chats these summaries have as read. */
    private void clearRead(JSONObject sums) {
        if (sums == null) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        try {
            for (android.service.notification.StatusBarNotification n : nm.getActiveNotifications()) {
                String source = sourceOf(n.getTag());
                JSONObject sum = source == null ? null : sums.optJSONObject(source);
                if (sum != null && sum.optInt("notify-count", sum.optInt("count", 1)) == 0) nm.cancel(n.getTag(), n.getId());
            }
        } catch (Exception e) {
            Log.w(TAG, "clear read", e);
        }
    }

    private long readChecked = 0;

    /** After a break in the connection, chats may have been read meanwhile: ask once. */
    private void clearReadElsewhere() {
        long since = client.feed.since();
        if (since == readChecked || !client.isRunning()) return;
        boolean any = false;
        for (android.service.notification.StatusBarNotification n : getSystemService(NotificationManager.class).getActiveNotifications())
            any |= sourceOf(n.getTag()) != null;
        try {
            if (any) {
                String all = client.scry("activity", "/v4/activity");
                if (all != null) clearRead(new JSONObject(all));
            }
            readChecked = since;
        } catch (Exception e) {
            Log.w(TAG, "read elsewhere", e);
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
        cancelReachAlarm(this);
        client.removeListener(this);
        if (netCallback != null) {
            try {
                getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCallback);
            } catch (Exception ignored) {
            }
        }
        exec.shutdownNow();
        mailStop.set(true);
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
            case "call": text = inCallWith.startsWith("room:") ? "In " + name(inCallWith) : "On a call with " + name(inCallWith); break;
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
            downSince = 0;
            clearReach();
            stopSelf();
            return;
        }
        if ("connected".equals(status)) {
            downSince = 0;
            clearReach();
        } else if (downSince == 0) {
            downSince = System.currentTimeMillis();
            scheduleReach();
        }
        try {
            NotificationManagerCompat.from(this).notify(ONGOING_ID, ongoing(status));
        } catch (SecurityException ignored) {
        }
    }

    // ---------------------------------------------------------------
    // mail: Auspex's mailbox stream, and a notification for new unread mail

    private final java.util.concurrent.atomic.AtomicBoolean mailStop = new java.util.concurrent.atomic.AtomicBoolean(true);
    private volatile long mailCheckedAt = 0;

    /** Follows the mailbox while Auspex answers; looks again every half hour if it doesn't. */
    private void startMail() {
        mailCheckedAt = System.currentTimeMillis();
        if (!mailStop.get()) return;
        try {
            ShipClient.Answer a = client.request("GET", "/apps/auspex/api/whoami", null, null, "application/json");
            if (a.status != 200) return;
        } catch (Exception e) {
            return;
        }
        java.util.concurrent.atomic.AtomicBoolean stop = new java.util.concurrent.atomic.AtomicBoolean(false);
        mailStop.set(false);
        Thread t = new Thread(() -> {
            long wait = 5000;
            while (!stop.get() && !mailStop.get() && client.isLoggedIn()) {
                long began = System.currentTimeMillis();
                try {
                    java.net.HttpURLConnection c = client.openStream(Grubbery.MAIL_BEACON);
                    // every frame (the first one too: mail may have come while we weren't listening)
                    Grubbery.readEvents(c, mailStop, (event, data) -> checkMail());
                } catch (Exception e) {
                    Log.i(TAG, "mail stream: " + e.getMessage());
                }
                if (mailStop.get()) break;
                if (System.currentTimeMillis() - began > 20000) wait = 5000;
                try {
                    Thread.sleep(wait);
                } catch (InterruptedException e) {
                    break;
                }
                wait = Math.min(wait * 2, 5 * 60 * 1000);
            }
            mailStop.set(true);
        }, "realm-mail");
        t.setDaemon(true);
        t.start();
    }

    /** Unread inbox mail newer than any we've told of: one notification each. */
    private void checkMail() {
        try {
            SharedPreferences prefs = getSharedPreferences("realm-mail", MODE_PRIVATE);
            long seen = prefs.getLong("seen", 0);
            ShipClient.Answer a = client.request("GET", "/apps/auspex/api/inbox?view=inbox&limit=20", null, null, "application/json");
            if (a.status != 200) return;
            JSONObject page = new JSONObject(new String(a.body, java.nio.charset.StandardCharsets.UTF_8));
            JSONArray threads = page.optJSONArray("threads");
            if (threads == null) return;
            long newest = seen;
            for (int i = 0; i < threads.length(); i++) {
                JSONObject t = threads.getJSONObject(i);
                long last = t.optLong("last", 0);
                newest = Math.max(newest, last);
                // the first time: what's there already isn't news
                if (seen == 0 || last <= seen || !t.optBoolean("unread", false)) continue;
                String from = t.optString("from", "");
                if (from.equals(client.getShip())) continue;
                if (appVisible && MAIL_TAG.equals(openChat)) continue;
                notifyMail(t.optString("id"), from, t.optString("subject", ""), t.optString("snippet", ""), t.optBoolean("forged", false));
            }
            if (newest > seen || seen == 0) prefs.edit().putLong("seen", Math.max(newest, seen == 0 ? System.currentTimeMillis() : newest)).apply();
        } catch (Exception e) {
            Log.w(TAG, "mail check", e);
        }
    }

    private void notifyMail(String thread, String from, String subject, String snippet, boolean forged) {
        String who = nicknames.containsKey(from) ? nicknames.get(from) : from;
        String title = forged ? who + " (forged)" : who;
        String line = subject.isEmpty() ? "(no subject)" : subject;
        String text = snippet.isEmpty() ? line : line + "\n" + snippet;
        Intent i = new Intent(this, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        i.putExtra("mail", thread);
        PendingIntent open = PendingIntent.getActivity(this, ("mail" + thread).hashCode(), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CH_MAIL)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle(title)
                .setContentText(line)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_EMAIL)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setColor(0xFF3D8BFF)
                .setGroup(MAIL_TAG)
                .setContentIntent(open);
        try {
            NotificationManagerCompat.from(this).notify(MAIL_TAG, thread.hashCode(), b.build());
        } catch (SecurityException e) {
            Log.w(TAG, "notifications not allowed", e);
        }
    }

    /** Mail is on screen: its notifications are seen. */
    static void clearMail(Context ctx) {
        if (Build.VERSION.SDK_INT < 23) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        try {
            for (android.service.notification.StatusBarNotification n : nm.getActiveNotifications()) {
                if (MAIL_TAG.equals(n.getTag())) nm.cancel(n.getTag(), n.getId());
            }
        } catch (Exception ignored) {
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
        if (!"activity".equals(app)) return;
        if ("/v4".equals(path)) {
            clearRead(json.optJSONObject("activity"));
            return;
        }
        if (!"/v4/notifications".equals(path)) return;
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
        QuickReply.Target target = new QuickReply.Target();
        JSONObject parent = e.optJSONObject("parent");
        if (parent != null && kind.endsWith("reply")) {
            target.parentId = parent.optString("id", null);
            target.parentTime = parent.optString("time", null);
        }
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
                target.ship = ship;
            } else {
                String club = whom.optString("club");
                chat = "/club/" + club;
                title = "Group chat";
                target.club = club;
            }
            if (kind.equals("dm-invite")) {
                post(chat, title, "wants to chat", null, null);
                return;
            }
        } else if (kind.equals("post") || kind.equals("reply")) {
            String nest = e.optString("channel");
            String group = e.optString("group");
            // a chat, gallery or notebook: Realm opens each of them
            chat = "/spaces/" + group + "/chats/" + nest;
            target.nest = nest;
            target.group = group;
            // in a channel, only a thread needs the parent's time
            target.parentId = null;
            String ch = channelTitles.get(nest);
            String gr = groupTitles.get(group);
            title = ch != null ? (gr != null ? ch + " · " + gr : ch) : (gr != null ? gr : group);
        } else if (kind.equals("group-invite")) {
            String group = e.optString("group");
            post(null, "Group invite", name(sig(e.optString("ship"))) + " invited you to " + group, null, null);
            return;
        } else {
            return;
        }
        if (appVisible && chat != null && chat.equals(openChat)) return;
        String body = storyText(e.optJSONArray("content"));
        if (kind.endsWith("reply")) body = "↳ " + body;
        String who = author != null ? name(author) : null;
        target.chat = chat;
        if (!kind.endsWith("reply")) target.parentTime = null;
        post(chat, title, body, who != null && !who.equals(title) ? who : null, target);
    }

    private void post(String chat, String title, String body, String who, QuickReply.Target target) {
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
        int id = chat == null ? (int) (System.currentTimeMillis() & 0x7fffffff) : chat.hashCode();
        QuickReply.addActions(this, b, target, id);
        try {
            NotificationManagerCompat.from(this).notify(chat, id, b.build());
        } catch (SecurityException e) {
            Log.w(TAG, "notifications not allowed", e);
        }
    }

    // ---------------------------------------------------------------
    // "Unable to reach ship": a notification (or an alarm) once the ship
    // has been out of reach for as long as the user chose

    static SharedPreferences reachPrefs(Context ctx) {
        return ctx.getSharedPreferences("realm-reach", Context.MODE_PRIVATE);
    }

    static boolean reachOn(Context ctx) { return reachPrefs(ctx).getBoolean("on", true); }
    static int reachMinutes(Context ctx) { return Math.max(1, reachPrefs(ctx).getInt("minutes", 30)); }
    static boolean reachAlarm(Context ctx) { return reachPrefs(ctx).getBoolean("alarm", false); }

    static void setReach(Context ctx, boolean on, int minutes, boolean alarm) {
        reachPrefs(ctx).edit().putBoolean("on", on).putInt("minutes", Math.max(1, minutes)).putBoolean("alarm", alarm).apply();
        ShipService s = instance;
        if (s == null) return;
        // a change counts from now on: what was shown goes, and the wait starts over
        if (s.reachNotified) {
            NotificationManagerCompat.from(s).cancel(REACH_ID);
            s.reachNotified = false;
        }
        s.scheduleReach();
        s.exec.execute(s::checkReach);
    }

    /** The alarm went off (or the tick came round): time to say so? */
    private void checkReach() {
        long since = downSince;
        if (since == 0 || reachNotified || !reachOn(this) || !client.isLoggedIn()) return;
        long wait = reachMinutes(this) * 60_000L;
        if (System.currentTimeMillis() - since < wait) return;
        reachNotified = true;
        notifyReach(since);
    }

    private void notifyReach(long since) {
        boolean alarm = reachAlarm(this);
        String ship = client.getShip() == null ? "your ship" : client.getShip();
        long mins = Math.max(1, (System.currentTimeMillis() - since) / 60_000L);
        String time = mins < 60 ? mins + (mins == 1 ? " minute" : " minutes")
                : (mins / 60) + (mins / 60 == 1 ? " hour" : " hours") + (mins % 60 == 0 ? "" : " " + (mins % 60) + " min");
        String text = "Realm hasn’t been able to reach " + ship + " for " + time + "."
                + (phoneOnline() ? "" : " Your phone is offline.");
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, alarm ? CH_REACH_ALARM : CH_REACH)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle("Unable to reach " + ship)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setCategory(alarm ? NotificationCompat.CATEGORY_ALARM : NotificationCompat.CATEGORY_STATUS)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setColor(0xFFE5484D)
                .setContentIntent(openIntent(null));
        if (alarm) {
            Intent stop = new Intent(this, ReachAlarm.class).setAction(ReachAlarm.STOP);
            PendingIntent stopPi = PendingIntent.getBroadcast(this, REACH_ID, stop,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            b.addAction(0, "Stop alarm", stopPi);
        }
        Notification n = b.build();
        if (alarm) n.flags |= Notification.FLAG_INSISTENT; // ring until it's seen
        try {
            NotificationManagerCompat.from(this).notify(REACH_ID, n);
        } catch (SecurityException e) {
            Log.w(TAG, "notifications not allowed", e);
        }
    }

    /** Back in touch: no more alarm or notification. */
    private void clearReach() {
        cancelReachAlarm(this);
        if (reachNotified) {
            reachNotified = false;
            NotificationManagerCompat.from(this).cancel(REACH_ID);
        }
    }

    private boolean phoneOnline() {
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            Network n = cm.getActiveNetwork();
            NetworkCapabilities c = n == null ? null : cm.getNetworkCapabilities(n);
            return c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return true;
        }
    }

    /** Wakes the phone when the wait is up, even asleep (the tick alone can be held off). */
    private void scheduleReach() {
        long since = downSince;
        if (since == 0 || reachNotified || !reachOn(this)) {
            cancelReachAlarm(this);
            return;
        }
        long at = since + reachMinutes(this) * 60_000L;
        AlarmManager am = getSystemService(AlarmManager.class);
        PendingIntent pi = reachPending(this);
        try {
            if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms())
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (Exception e) {
            Log.w(TAG, "reach alarm", e);
        }
    }

    private static PendingIntent reachPending(Context ctx) {
        Intent i = new Intent(ctx, ReachAlarm.class).setAction(ReachAlarm.CHECK);
        return PendingIntent.getBroadcast(ctx, REACH_ID + 1, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void cancelReachAlarm(Context ctx) {
        try {
            ctx.getSystemService(AlarmManager.class).cancel(reachPending(ctx));
        } catch (Exception ignored) {
        }
    }

    /** The wait is up ([CHECK]), or "Stop alarm" on the notification ([STOP]). */
    public static class ReachAlarm extends BroadcastReceiver {
        static final String CHECK = "io.github.infosovereignstack.realm.REACH_CHECK";
        static final String STOP = "io.github.infosovereignstack.realm.REACH_STOP";

        @Override
        public void onReceive(Context ctx, Intent intent) {
            if (STOP.equals(intent.getAction())) {
                NotificationManagerCompat.from(ctx).cancel(REACH_ID);
                return;
            }
            ShipService s = instance;
            if (s != null) s.exec.execute(s::checkReach);
            else if (ShipClient.get(ctx).isLoggedIn()) start(ctx);
        }
    }

    private static String sig(String s) {
        return s.startsWith("~") ? s : "~" + s;
    }

    private String name(String ship) {
        // a room (rooms.ts) goes by its title
        if (ship.startsWith("room:")) return ship.substring(5);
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
        if (!s.isEmpty()) return s;
        for (int i = 0; i < story.length(); i++) {
            JSONObject verse = story.optJSONObject(i);
            JSONObject block = verse == null ? null : verse.optJSONObject("block");
            JSONObject cite = block == null ? null : block.optJSONObject("cite");
            if (cite != null) return cite.has("group") ? "Shared a group" : cite.has("desk") ? "Shared an app" : "Shared a post";
        }
        return "New message";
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

    private static String nickOf(JSONObject c) {
        if (c == null) return "";
        Object nick = c.opt("nickname");
        if (nick instanceof JSONObject) nick = ((JSONObject) nick).opt("value");
        return nick instanceof String ? (String) nick : "";
    }

    /** Nicknames and channel titles, for readable notifications. */
    private void refreshNames() {
        namesAt = System.currentTimeMillis();
        try {
            // a nickname the user gave someone in Tlon (their "mod") comes before their own, as in the app
            for (String p : new String[]{"/v1/directory", "/v1/all", "/v1/book", "/all"}) {
                String body = client.scry("contacts", p);
                if (body == null) continue;
                JSONObject all = new JSONObject(body);
                if (all.length() == 0) continue;
                Iterator<String> it = all.keys();
                while (it.hasNext()) {
                    String ship = it.next();
                    if (ship.startsWith("0v")) continue; // a contact id, not a ship
                    Object entry = all.opt(ship);
                    JSONObject c = null, mod = null;
                    if (entry instanceof JSONArray) {
                        c = ((JSONArray) entry).optJSONObject(0);
                        mod = ((JSONArray) entry).optJSONObject(1);
                    } else if (entry instanceof JSONObject) {
                        JSONObject e = (JSONObject) entry;
                        c = e.has("contact") ? e.optJSONObject("contact") : e;
                        mod = e.optJSONObject("mod");
                    }
                    String nick = nickOf(mod);
                    if (nick.isEmpty()) nick = nickOf(c);
                    if (!nick.isEmpty()) nicknames.put(sig(ship), nick);
                    else nicknames.remove(sig(ship));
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
