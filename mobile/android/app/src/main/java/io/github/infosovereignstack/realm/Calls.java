package io.github.infosovereignstack.realm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;

import org.json.JSONObject;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Calls over %trunk (github.com/gwbtc/trunk), the native half. The web UI
 * does the WebRTC; this part makes a call ring while Realm is closed:
 * it hears %trunk's /calls on the service's connection, keeps each
 * caller's ring and offer until the UI takes them, shows Android's call
 * notification, and declines from that notification without opening Realm.
 */
class Calls {
    private static final String TAG = "RealmCalls";
    static final String CH_CALLS = "calls";
    private static final long RING_MS = 45_000; // as the desktop: a refused ring is silence

    static class Incoming {
        final String id;
        final String from;
        final String title; // what the user calls them
        volatile String offer;
        final long at = System.currentTimeMillis();

        Incoming(String id, String from, String title) {
            this.id = id;
            this.from = from;
            this.title = title;
        }
    }

    /** Rings not yet answered, declined or ended, by call id. */
    static final Map<String, Incoming> ringing = new ConcurrentHashMap<>();
    private static Ringtone tone;
    private static final Handler main = new Handler(Looper.getMainLooper());

    static void makeChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel ch = new NotificationChannel(CH_CALLS, "Calls", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Incoming calls from your pals");
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[]{0, 800, 600, 800, 600});
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    /** A fact on %trunk /calls. [name] turns a ship into what the user calls it. */
    static void onFact(Context ctx, JSONObject json, java.util.function.Function<String, String> name) {
        try {
            if (json.has("handled")) {
                // another of our devices answered or declined
                end(ctx, json.optString("handled"));
                return;
            }
            JSONObject recv = json.optJSONObject("recv");
            if (recv == null) return;
            String from = sig(recv.optString("from"));
            JSONObject s = recv.optJSONObject("sig");
            if (s == null) return;
            if (s.has("ring")) {
                String id = s.getJSONObject("ring").optString("id");
                if (id.startsWith("room/") || ringing.containsKey(id)) return;
                Incoming in = new Incoming(id, from, name.apply(from));
                ringing.put(id, in);
                // Android rings it (and a car or headset with it); else we do
                if (!CallService.ringIn(ctx, in)) showIncoming(ctx, id);
                main.postDelayed(() -> {
                    if (ringing.remove(id) != null) {
                        cancel(ctx, id);
                        CallService.end(id, android.telecom.DisconnectCause.MISSED);
                        missed(ctx, from, name.apply(from));
                    }
                }, RING_MS);
            } else if (s.has("offer")) {
                JSONObject o = s.getJSONObject("offer");
                Incoming in = ringing.get(o.optString("id"));
                if (in != null && in.from.equals(from) && in.offer == null) in.offer = o.optString("sdp");
            } else if (s.has("reject") || s.has("hangup")) {
                JSONObject o = s.has("reject") ? s.getJSONObject("reject") : s.getJSONObject("hangup");
                Incoming in = ringing.remove(o.optString("id"));
                if (in != null) {
                    cancel(ctx, in.id);
                    CallService.end(in.id, android.telecom.DisconnectCause.MISSED);
                    missed(ctx, in.from, name.apply(in.from));
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "trunk fact", e);
        }
    }

    /** The UI took the call (answered, declined, or it ended): stop ringing. */
    static void end(Context ctx, String id) {
        ringing.remove(id);
        cancel(ctx, id);
    }

    /** Rings [id]: in the app if it's on screen, else Android's call notification. */
    static void showIncoming(Context ctx, String id) {
        Incoming in = ringing.get(id);
        if (in == null) return;
        if (ShipService.appVisible) startTone(ctx);
        else notifyIncoming(ctx, in.id, in.from, in.title);
    }

    /** Answered on the car, a headset or a watch: the page answers (opening Realm if it must). */
    static void answerFromSystem(Context ctx, String id) {
        cancel(ctx, id); // stop ringing; the page still takes the ring and offer
        boolean live = ShipPlugin.emitCall(id, true);
        Intent open = new Intent(ctx, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("call", id);
        if (!live) open.putExtra("answer", true);
        try {
            ctx.startActivity(open); // bring the call screen up, where Android allows it
        } catch (Exception e) {
            Log.w(TAG, "open for call", e);
        }
    }

    /** Declined on the car, a headset or a watch. */
    static void declineFromSystem(Context ctx, String id, String from) {
        end(ctx, id);
        CallService.end(id, android.telecom.DisconnectCause.REJECTED);
        if (!ShipPlugin.emitCallAction(id, "decline")) sendAsync(ctx, from, "reject", id);
    }

    /** Hung up on the car or headset. */
    static void hangupFromSystem(Context ctx, String id, String peer) {
        if (ringing.containsKey(id)) { // still ringing here: that's a decline
            declineFromSystem(ctx, id, peer);
            return;
        }
        CallService.end(id, android.telecom.DisconnectCause.LOCAL);
        if (!ShipPlugin.emitCallAction(id, "hangup")) sendAsync(ctx, peer, "hangup", id);
    }

    /** The volume key while ringing: quiet, but still ringing. */
    static void silence(Context ctx, String id) {
        stopTone();
    }

    private static void sendAsync(Context ctx, String to, String kind, String id) {
        new Thread(() -> {
            try {
                JSONObject body = new JSONObject().put("id", id);
                if ("reject".equals(kind)) body.put("reason", "declined");
                JSONObject send = new JSONObject().put("ship", to).put("sig", new JSONObject().put(kind, body));
                ShipClient.get(ctx).poke("trunk", "trunk-action", new JSONObject().put("send", send));
            } catch (Exception e) {
                Log.w(TAG, kind, e);
            }
        }).start();
    }

    private static void cancel(Context ctx, String id) {
        stopTone();
        NotificationManagerCompat.from(ctx).cancel("call", id.hashCode());
    }

    private static void notifyIncoming(Context ctx, String id, String from, String title) {
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("call", id);
        PendingIntent openPi = PendingIntent.getActivity(ctx, id.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent answer = new Intent(open).putExtra("answer", true);
        PendingIntent answerPi = PendingIntent.getActivity(ctx, id.hashCode() + 1, answer,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent decline = new Intent(ctx, Decline.class).putExtra("call", id).putExtra("from", from);
        PendingIntent declinePi = PendingIntent.getBroadcast(ctx, id.hashCode(), decline,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Person caller = new Person.Builder().setName(title).setImportant(true).build();
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_CALLS)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle(title)
                .setContentText("Incoming call")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setTimeoutAfter(RING_MS)
                .setContentIntent(openPi)
                .setFullScreenIntent(openPi, true)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declinePi, answerPi));
        Notification n = b.build();
        n.flags |= Notification.FLAG_INSISTENT; // ring until answered, like a phone call
        try {
            NotificationManagerCompat.from(ctx).notify("call", id.hashCode(), n);
        } catch (SecurityException e) {
            Log.w(TAG, "notifications not allowed", e);
        }
    }

    private static void missed(Context ctx, String from, String title) {
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("open", "/dm/" + from);
        PendingIntent pi = PendingIntent.getActivity(ctx, ("/dm/" + from).hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(ctx, ShipService.CH_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_realm)
                .setContentTitle(title)
                .setContentText("Missed call")
                .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                .setAutoCancel(true)
                .setColor(0xFF4E9EFD)
                .setContentIntent(pi)
                .build();
        try {
            NotificationManagerCompat.from(ctx).notify("missed", from.hashCode(), n);
        } catch (SecurityException ignored) {
        }
    }

    // ---------------------------------------------------------------
    // ringing while Realm is on screen (the UI shows the call itself)

    private static synchronized void startTone(Context ctx) {
        stopTone();
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            tone = RingtoneManager.getRingtone(ctx, uri);
            if (tone == null) return;
            if (Build.VERSION.SDK_INT >= 28) tone.setLooping(true);
            tone.play();
        } catch (Exception e) {
            Log.w(TAG, "ringtone", e);
        }
    }

    private static synchronized void stopTone() {
        if (tone != null) {
            try {
                tone.stop();
            } catch (Exception ignored) {
            }
            tone = null;
        }
    }

    // ---------------------------------------------------------------
    // audio during a call

    static void callAudio(Context ctx, boolean on) {
        AudioManager am = ctx.getSystemService(AudioManager.class);
        if (on) {
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
            // a headset or car first; Android does the same once it holds the call
            if (CallService.lines.isEmpty()) speaker(ctx, false);
        } else {
            if (Build.VERSION.SDK_INT < 31 && am.isBluetoothScoOn()) {
                am.stopBluetoothSco();
                am.setBluetoothScoOn(false);
            }
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
            else am.setSpeakerphoneOn(false);
            am.setMode(AudioManager.MODE_NORMAL);
        }
    }

    private static android.media.MediaPlayer dial;

    /**
     * What we hear while a call we placed rings at the other end
     * (res/raw/dial.wav: tones/make.py), wherever the call's sound goes.
     */
    static synchronized void dialTone(Context ctx, boolean on) {
        if (dial != null) {
            if (on) return;
            try {
                dial.stop();
            } catch (Exception ignored) {
            }
            dial.release();
            dial = null;
        }
        if (on) dial = play(ctx, R.raw.dial, true);
    }

    /** Someone came into the room we're in, or left it. */
    static void chime(Context ctx, boolean joined) {
        play(ctx, joined ? R.raw.joined : R.raw.left, false);
    }

    /** Part of the call: goes where its sound goes, and a silenced ringer doesn't silence it. */
    private static android.media.MediaPlayer play(Context ctx, int sound, boolean loop) {
        android.media.MediaPlayer p = new android.media.MediaPlayer();
        try (android.content.res.AssetFileDescriptor f = ctx.getResources().openRawResourceFd(sound)) {
            p.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            p.setDataSource(f.getFileDescriptor(), f.getStartOffset(), f.getLength());
            p.setLooping(loop);
            p.setOnCompletionListener(android.media.MediaPlayer::release);
            p.prepare();
            p.start();
            return p;
        } catch (Exception e) {
            Log.w(TAG, "tone", e);
            p.release();
            return null;
        }
    }

    /** Loudspeaker or earpiece (a headset, when one is in, wins either way). */
    static void speaker(Context ctx, boolean on) {
        if (CallService.route(on)) return; // Android holds the call: ask it
        AudioManager am = ctx.getSystemService(AudioManager.class);
        if (Build.VERSION.SDK_INT >= 31) {
            int want = on ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE;
            for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                int t = d.getType();
                if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                        || t == AudioDeviceInfo.TYPE_USB_HEADSET || t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                    am.setCommunicationDevice(d);
                    return;
                }
            }
            for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                if (d.getType() == want) {
                    am.setCommunicationDevice(d);
                    return;
                }
            }
        } else {
            am.setSpeakerphoneOn(on);
            if (!on && am.isBluetoothScoAvailableOffCall()
                    && am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).length > 0) {
                for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                    if (d.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                        am.startBluetoothSco();
                        am.setBluetoothScoOn(true);
                        break;
                    }
                }
            }
        }
    }

    private static String sig(String s) {
        return s.startsWith("~") ? s : "~" + s;
    }

    /** "Decline" on the call notification: tell the caller, without opening Realm. */
    public static class Decline extends BroadcastReceiver {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            String id = intent.getStringExtra("call");
            String from = intent.getStringExtra("from");
            if (id == null || from == null) return;
            end(ctx, id);
            CallService.end(id, android.telecom.DisconnectCause.REJECTED);
            PendingResult done = goAsync();
            new Thread(() -> {
                try {
                    JSONObject reject = new JSONObject().put("id", id).put("reason", "declined");
                    JSONObject send = new JSONObject().put("ship", from).put("sig", new JSONObject().put("reject", reject));
                    ShipClient.get(ctx).poke("trunk", "trunk-action", new JSONObject().put("send", send));
                } catch (Exception e) {
                    Log.w(TAG, "decline", e);
                } finally {
                    done.finish();
                }
            }).start();
        }
    }
}
