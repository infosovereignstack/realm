package io.github.infosovereignstack.realm;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;

import org.json.JSONArray;
import org.json.JSONObject;

import java.math.BigInteger;

/**
 * "Reply" and "Mark as read" on a message notification: answers in the chat
 * (or in the thread the message was in) and marks it read, without opening Realm.
 */
public class QuickReply extends BroadcastReceiver {
    private static final String TAG = "RealmQuickReply";
    static final String REPLY = "io.github.infosovereignstack.realm.QUICK_REPLY";
    static final String READ = "io.github.infosovereignstack.realm.MARK_READ";
    static final String KEY_TEXT = "realm_reply_text";

    /** Where a notification's message is: enough to answer it and to mark it read. */
    static final class Target {
        String chat;       // Realm's path, the notification's tag
        String ship;       // a DM's other ship
        String club;       // a group DM's id
        String nest;       // a channel
        String group;      // the channel's group
        String parentId;   // in a thread: the post it's under (a writ id, ~ship/170.xxx)
        String parentTime; // in a channel's thread: the post's time (170.xxx)

        Intent into(Intent i) {
            return i.putExtra("chat", chat).putExtra("ship", ship).putExtra("club", club)
                    .putExtra("nest", nest).putExtra("group", group)
                    .putExtra("parentId", parentId).putExtra("parentTime", parentTime);
        }

        static Target from(Intent i) {
            Target t = new Target();
            t.chat = i.getStringExtra("chat");
            t.ship = i.getStringExtra("ship");
            t.club = i.getStringExtra("club");
            t.nest = i.getStringExtra("nest");
            t.group = i.getStringExtra("group");
            t.parentId = i.getStringExtra("parentId");
            t.parentTime = i.getStringExtra("parentTime");
            return t;
        }

        /** a chat channel, a DM or a group DM: somewhere a line of text can go */
        boolean canReply() {
            if (ship != null || club != null) return true;
            return nest != null && (nest.startsWith("chat/") || parentTime != null);
        }
    }

    /** The notification's actions. */
    static void addActions(Context ctx, NotificationCompat.Builder b, Target t, int id) {
        if (t == null || t.chat == null) return;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (t.canReply()) {
            Intent reply = t.into(new Intent(ctx, QuickReply.class).setAction(REPLY)).putExtra("id", id);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, id, reply,
                    flags | PendingIntent.FLAG_MUTABLE);
            RemoteInput input = new RemoteInput.Builder(KEY_TEXT)
                    .setLabel(t.parentId != null || t.parentTime != null ? "Reply in thread" : "Reply")
                    .build();
            b.addAction(new NotificationCompat.Action.Builder(0, "Reply", pi)
                    .addRemoteInput(input)
                    .setAllowGeneratedReplies(true)
                    .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
                    .setShowsUserInterface(false)
                    .build());
        }
        Intent read = t.into(new Intent(ctx, QuickReply.class).setAction(READ)).putExtra("id", id);
        PendingIntent rpi = PendingIntent.getBroadcast(ctx, id + 1, read,
                flags | PendingIntent.FLAG_IMMUTABLE);
        b.addAction(new NotificationCompat.Action.Builder(0, "Mark as read", rpi)
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
                .setShowsUserInterface(false)
                .build());
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        Target t = Target.from(intent);
        int id = intent.getIntExtra("id", 0);
        String text = null;
        if (REPLY.equals(intent.getAction())) {
            Bundle in = RemoteInput.getResultsFromIntent(intent);
            CharSequence cs = in == null ? null : in.getCharSequence(KEY_TEXT);
            text = cs == null ? null : cs.toString().trim();
            if (text == null || text.isEmpty()) return;
        } else if (!READ.equals(intent.getAction())) {
            return;
        }
        final String body = text;
        PendingResult async = goAsync();
        new Thread(() -> {
            try {
                ShipClient client = ShipClient.get(ctx);
                if (!client.isLoggedIn()) throw new IllegalStateException("logged out");
                if (body != null) send(client, t, body);
                markRead(client, t);
                NotificationManagerCompat.from(ctx).cancel(t.chat, id);
            } catch (Exception e) {
                Log.w(TAG, "quick " + intent.getAction(), e);
                if (body != null) failed(ctx, t, id, body);
            } finally {
                async.finish();
            }
        }, "realm-quick-reply").start();
    }

    // ---------------------------------------------------------------

    private static final BigInteger EPOCH = new BigInteger("170141184475152167957503069145530368000");

    /** Tlon's id for a message sent now: ~our/<@da as @ud, dotted>. */
    static String writId(String our, long ms) {
        BigInteger da = EPOCH.add(BigInteger.valueOf(ms).shiftLeft(64).divide(BigInteger.valueOf(1000)));
        return our + "/" + dotted(da.toString());
    }

    static String dotted(String n) {
        n = n.replace(".", "");
        StringBuilder out = new StringBuilder();
        int first = n.length() % 3;
        if (first > 0) out.append(n, 0, first);
        for (int i = first; i < n.length(); i += 3) {
            if (out.length() > 0) out.append('.');
            out.append(n, i, i + 3);
        }
        return out.toString();
    }

    /** One paragraph, lines kept apart. */
    static JSONArray story(String text) throws Exception {
        JSONArray inline = new JSONArray();
        String[] lines = text.split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            if (i > 0) inline.put(new JSONObject().put("break", JSONObject.NULL));
            if (!lines[i].isEmpty()) inline.put(lines[i]);
        }
        return new JSONArray().put(new JSONObject().put("inline", inline));
    }

    static void send(ShipClient client, Target t, String text) throws Exception {
        String our = client.getShip();
        if (!our.startsWith("~")) our = "~" + our;
        long sent = System.currentTimeMillis();
        JSONObject memo = new JSONObject().put("content", story(text)).put("author", our).put("sent", sent);
        boolean thread = t.parentId != null || t.parentTime != null;
        if (t.nest != null) {
            JSONObject post;
            if (thread) {
                JSONObject add = new JSONObject(memo.toString()).put("blob", JSONObject.NULL);
                post = new JSONObject().put("reply", new JSONObject()
                        .put("id", dotted(t.parentTime))
                        .put("action", new JSONObject().put("add", add)));
            } else {
                post = new JSONObject().put("add", essay(memo));
            }
            pokeTlon(client, "channels", "channel-action", new JSONObject().put("channel",
                    new JSONObject().put("nest", t.nest).put("action", new JSONObject().put("post", post))));
            return;
        }
        JSONObject delta;
        if (thread) {
            JSONObject add = new JSONObject()
                    .put("memo", memo)
                    .put("reply-essay", new JSONObject(memo.toString()).put("blob", JSONObject.NULL))
                    .put("time", JSONObject.NULL);
            JSONObject reply = new JSONObject().put("id", writId(our, sent)).put("meta", JSONObject.NULL)
                    .put("delta", new JSONObject().put("add", add));
            delta = new JSONObject().put("reply", reply);
        } else {
            delta = new JSONObject().put("add",
                    new JSONObject().put("essay", essay(memo)).put("time", JSONObject.NULL));
        }
        String id = thread ? t.parentId : writId(our, sent);
        JSONObject diff = new JSONObject().put("id", id).put("delta", delta);
        if (t.ship != null) {
            pokeTlon(client, "chat", "chat-dm-action", new JSONObject().put("ship", t.ship).put("diff", diff));
        } else {
            JSONObject writ = new JSONObject().put("writ", diff);
            pokeTlon(client, "chat", "chat-club-action", new JSONObject().put("id", t.club)
                    .put("diff", new JSONObject().put("uid", "0v4").put("delta", writ)));
        }
    }

    private static JSONObject essay(JSONObject memo) throws Exception {
        return new JSONObject(memo.toString()).put("kind", "/chat")
                .put("meta", JSONObject.NULL).put("blob", JSONObject.NULL);
    }

    /** Tlon's newer mark, else the one before it (as ship.ts's pokeTlon). */
    static void pokeTlon(ShipClient client, String app, String base, JSONObject json) throws Exception {
        try {
            client.poke(app, base + "-2", json);
        } catch (Exception e) {
            client.poke(app, base + "-1", json);
        }
    }

    static void markRead(ShipClient client, Target t) throws Exception {
        JSONObject source;
        if (t.ship != null) source = new JSONObject().put("dm", new JSONObject().put("ship", t.ship));
        else if (t.club != null) source = new JSONObject().put("dm", new JSONObject().put("club", t.club));
        else if (t.nest != null) source = new JSONObject().put("channel",
                new JSONObject().put("nest", t.nest).put("group", t.group));
        else return;
        // deep: threads too (Realm shows no unreads of their own for them)
        JSONObject all = new JSONObject().put("time", JSONObject.NULL).put("deep", true);
        client.poke("activity", "activity-action", new JSONObject().put("read",
                new JSONObject().put("source", source).put("action", new JSONObject().put("all", all))));
    }

    /** The reply didn't go: say so, with what was written. */
    private static void failed(Context ctx, Target t, int id, String text) {
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("open", t.chat);
        PendingIntent pi = PendingIntent.getActivity(ctx, id, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String msg = "Your reply wasn’t sent: “" + text + "”";
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, ShipService.CH_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle("Not sent")
                .setContentText(msg)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(msg))
                .setAutoCancel(true)
                .setColor(0xFFE5484D)
                .setContentIntent(pi);
        try {
            NotificationManagerCompat.from(ctx).notify(t.chat, id, b.build());
        } catch (SecurityException e) {
            Log.w(TAG, "notifications not allowed", e);
        }
    }
}
