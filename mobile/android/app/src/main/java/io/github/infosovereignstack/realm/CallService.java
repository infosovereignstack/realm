package io.github.infosovereignstack.realm;

import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.util.Log;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Realm's calls as Android's own calls ("self-managed", the way VoIP apps do
 * it), so that what the phone is connected to takes part: a car or a
 * Bluetooth headset carries the audio and the microphone, shows who is
 * calling, and can answer, decline and hang up. Android also routes the
 * audio itself from then on (Bluetooth first, when one is connected).
 *
 * The call is still made by the page (calls.ts) and rung by Calls.java;
 * this only mirrors each call to Android and passes back what the user did
 * on the car or headset. If Android won't take a call (say, during a phone
 * call), Realm goes on without it, as before.
 */
public class CallService extends ConnectionService {
    private static final String TAG = "RealmTelecom";
    private static final String ACCOUNT = "realm";

    /** Android's side of each call, by call id. */
    static final Map<String, Line> lines = new ConcurrentHashMap<>();
    /** Calls the page made active before Android created their line. */
    private static final Map<String, Boolean> activeSoon = new ConcurrentHashMap<>();
    /** Outgoing calls already handed to Android (it sets up their line a moment later). */
    private static final Map<String, Boolean> placed = new ConcurrentHashMap<>();

    static PhoneAccountHandle handle(Context ctx) {
        return new PhoneAccountHandle(new ComponentName(ctx, CallService.class), ACCOUNT);
    }

    private static TelecomManager telecom(Context ctx) {
        return ctx.getSystemService(TelecomManager.class);
    }

    /** Tells Android that Realm makes calls. Safe to call often. */
    static void register(Context ctx) {
        try {
            PhoneAccount account = PhoneAccount.builder(handle(ctx), "Realm")
                    .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                    .addSupportedUriScheme(PhoneAccount.SCHEME_SIP)
                    .build();
            telecom(ctx).registerPhoneAccount(account);
        } catch (Exception e) {
            Log.w(TAG, "register", e);
        }
    }

    private static Uri address(String ship) {
        return Uri.fromParts(PhoneAccount.SCHEME_SIP, ship, null);
    }

    private static Bundle details(String id, String peer, String name) {
        Bundle b = new Bundle();
        b.putString("id", id);
        b.putString("peer", peer);
        b.putString("name", name);
        return b;
    }

    /** A ring from [in]: Android rings it. False if Android won't, and Realm rings it itself. */
    static boolean ringIn(Context ctx, Calls.Incoming in) {
        try {
            register(ctx);
            PhoneAccountHandle h = handle(ctx);
            TelecomManager tm = telecom(ctx);
            if (!tm.isIncomingCallPermitted(h)) return false;
            Bundle extras = new Bundle();
            extras.putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, address(in.from));
            extras.putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, details(in.id, in.from, in.title));
            tm.addNewIncomingCall(h, extras);
            return true;
        } catch (Exception e) {
            Log.w(TAG, "incoming", e);
            return false;
        }
    }

    /** A call the user places: Android dials it, and routes its audio. */
    static void placeOut(Context ctx, String id, String peer, String name) {
        if (lines.containsKey(id) || placed.put(id, true) != null) return;
        try {
            register(ctx);
            PhoneAccountHandle h = handle(ctx);
            TelecomManager tm = telecom(ctx);
            if (!tm.isOutgoingCallPermitted(h)) return;
            Bundle extras = new Bundle();
            extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, h);
            extras.putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, details(id, peer, name));
            tm.placeCall(address(peer), extras);
        } catch (Exception e) {
            Log.w(TAG, "outgoing", e);
        }
    }

    /** Speaker on, as the user last chose (off at the start of each call). */
    static volatile boolean wantSpeaker = false;

    /**
     * The call is up (answered here, or [connected]): Android gives it the
     * audio. Once the sound flows, the WebView's own audio can grab the
     * loudspeaker for itself (an answered call, after Android had already
     * put it on Bluetooth): for a few seconds, Bluetooth is put back.
     */
    static void activate(String id, boolean connected) {
        Line l = lines.get(id);
        if (l == null) {
            activeSoon.put(id, true);
            return;
        }
        if (l.getState() != Connection.STATE_ACTIVE) {
            wantSpeaker = false;
            l.setActive();
        }
        if (connected) l.guard();
    }

    /** The call ended, for [cause] (a DisconnectCause code). */
    static void end(String id, int cause) {
        activeSoon.remove(id);
        placed.remove(id);
        Line l = lines.remove(id);
        if (l == null) return;
        l.setDisconnected(new DisconnectCause(cause));
        l.destroy();
    }

    static void endAll(int cause) {
        activeSoon.clear();
        placed.clear();
        for (String id : lines.keySet()) end(id, cause);
    }

    /** Speaker on or off, when Android holds the call. False if it doesn't. */
    static boolean route(boolean speaker) {
        wantSpeaker = speaker;
        for (Line l : lines.values()) {
            if (l.getState() != Connection.STATE_ACTIVE) continue;
            CallAudioState s = l.getCallAudioState();
            int mask = s == null ? 0 : s.getSupportedRouteMask();
            int to = speaker ? CallAudioState.ROUTE_SPEAKER
                    : (mask & CallAudioState.ROUTE_BLUETOOTH) != 0 ? CallAudioState.ROUTE_BLUETOOTH
                    : CallAudioState.ROUTE_WIRED_OR_EARPIECE;
            l.setAudioRoute(to);
            return true;
        }
        return false;
    }

    /** Where the audio goes, for the call screen: speaker, bluetooth, wired or earpiece. */
    static String routeName(CallAudioState s) {
        if (s == null) return "earpiece";
        switch (s.getRoute()) {
            case CallAudioState.ROUTE_SPEAKER: return "speaker";
            case CallAudioState.ROUTE_BLUETOOTH: return "bluetooth";
            case CallAudioState.ROUTE_WIRED_HEADSET: return "wired";
            default: return "earpiece";
        }
    }

    // ---------------------------------------------------------------
    // Android asks for the line of a call we announced

    private Line line(ConnectionRequest request, boolean incoming) {
        Bundle b = request.getExtras();
        if (b != null && incoming && b.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS) != null)
            b = b.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS);
        if (b != null && !incoming && b.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS) != null)
            b = b.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS);
        String id = b == null ? null : b.getString("id");
        String peer = b == null ? null : b.getString("peer");
        String name = b == null ? null : b.getString("name");
        if (id == null || peer == null) return null;
        Line l = new Line(getApplicationContext(), id, peer, name == null ? peer : name);
        lines.put(id, l);
        return l;
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        Line l = line(request, true);
        if (l == null) return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.ERROR));
        if (!Calls.ringing.containsKey(l.id)) {
            // it stopped ringing while Android set up
            lines.remove(l.id);
            return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.MISSED));
        }
        l.setRinging();
        return l;
    }

    @Override
    public void onCreateIncomingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        // Android won't ring it (another call is on): ring it ourselves
        Bundle b = request.getExtras();
        Bundle d = b == null ? null : b.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS);
        String id = d != null ? d.getString("id") : b != null ? b.getString("id") : null;
        if (id != null) {
            lines.remove(id);
            Calls.showIncoming(getApplicationContext(), id);
        }
    }

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        Line l = line(request, false);
        if (l == null) return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.ERROR));
        wantSpeaker = false;
        if (ShipService.inCallWith == null) {
            // the page hung up while Android set up
            lines.remove(l.id);
            return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.LOCAL));
        }
        l.setDialing();
        if (activeSoon.remove(l.id) != null) l.setActive();
        // while it rings out too: the WebView takes the microphone now, and
        // could take the sound with it
        l.guard();
        return l;
    }

    @Override
    public void onCreateOutgoingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        Log.w(TAG, "Android didn't take the call; Realm routes its audio itself");
    }

    /** One call, as Android sees it. */
    static class Line extends Connection {
        final Context ctx;
        final String id;
        final String peer;
        /** Until when an unasked-for switch to the loudspeaker is undone. */
        private volatile long guardUntil = 0;
        private int undone = 0;

        Line(Context ctx, String id, String peer, String name) {
            this.ctx = ctx;
            this.id = id;
            this.peer = peer;
            setConnectionProperties(PROPERTY_SELF_MANAGED);
            setConnectionCapabilities(CAPABILITY_MUTE);
            setAudioModeIsVoip(true);
            setAddress(address(peer), TelecomManager.PRESENTATION_ALLOWED);
            setCallerDisplayName(name, TelecomManager.PRESENTATION_ALLOWED);
        }

        @Override
        public void onShowIncomingCallUi() {
            Calls.showIncoming(ctx, id);
        }

        @Override
        public void onAnswer() {
            Calls.answerFromSystem(ctx, id);
        }

        @Override
        public void onAnswer(int videoState) {
            onAnswer();
        }

        @Override
        public void onReject() {
            Calls.declineFromSystem(ctx, id, peer);
        }

        @Override
        public void onDisconnect() {
            Calls.hangupFromSystem(ctx, id, peer);
        }

        @Override
        public void onAbort() {
            onDisconnect();
        }

        @Override
        public void onSilence() {
            Calls.silence(ctx, id);
        }

        /** The sound is flowing: keep it on Bluetooth for a few seconds, if that's where it is meant to be. */
        void guard() {
            guardUntil = System.currentTimeMillis() + 8000;
            undone = 0;
            keepBluetooth(getCallAudioState());
        }

        private boolean keepBluetooth(CallAudioState s) {
            if (s == null || wantSpeaker) return false;
            if (getState() != STATE_ACTIVE && getState() != STATE_DIALING) return false;
            if (System.currentTimeMillis() > guardUntil || undone >= 4) return false;
            if ((s.getSupportedRouteMask() & CallAudioState.ROUTE_BLUETOOTH) == 0) return false;
            if (s.getRoute() == CallAudioState.ROUTE_BLUETOOTH) return false;
            undone++;
            Log.i(TAG, "audio went to " + routeName(s) + "; back to Bluetooth");
            setAudioRoute(CallAudioState.ROUTE_BLUETOOTH);
            return true;
        }

        @Override
        public void onCallAudioStateChanged(CallAudioState state) {
            if (keepBluetooth(state)) return; // the next change reports where it went
            ShipPlugin.emitAudio(routeName(state), state != null
                    && (state.getSupportedRouteMask() & CallAudioState.ROUTE_BLUETOOTH) != 0);
        }
    }

    static int causeOf(String why) {
        if (why == null) return DisconnectCause.LOCAL;
        switch (why) {
            case "rejected": return DisconnectCause.REJECTED;
            case "missed": return DisconnectCause.MISSED;
            case "busy": return DisconnectCause.BUSY;
            case "remote": return DisconnectCause.REMOTE;
            case "elsewhere":
                return Build.VERSION.SDK_INT >= 29 ? DisconnectCause.ANSWERED_ELSEWHERE : DisconnectCause.OTHER;
            case "error": return DisconnectCause.ERROR;
            default: return DisconnectCause.LOCAL;
        }
    }
}
