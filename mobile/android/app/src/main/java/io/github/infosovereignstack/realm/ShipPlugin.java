package io.github.infosovereignstack.realm;

import android.Manifest;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The web UI's way to the ship: everything goes through ShipClient. */
@CapacitorPlugin(
        name = "Ship",
        permissions = {@Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})}
)
public class ShipPlugin extends Plugin implements ShipClient.Listener {
    private ShipClient client;
    private final ExecutorService io = Executors.newFixedThreadPool(4);
    /** The page that's running, if any: the call's car and headset buttons reach it here. */
    private static volatile ShipPlugin live;
    private String launchChat;
    private String launchCall;
    private boolean launchAnswer;
    private boolean launchUpdate;
    /** A ship app open over the page (AppView), and its file picker for uploads. */
    private AppView appView;
    private ActivityResultLauncher<Intent> filePicker;
    private ValueCallback<Uri[]> fileCallback;
    private ActivityResultLauncher<String[]> permissionAsk;
    private java.util.function.Consumer<Boolean> permissionDone;

    @Override
    public void load() {
        client = ShipClient.get(getContext());
        client.addListener(this);
        live = this;
        ShipService.makeChannels(getContext());
        CallService.register(getContext());
        Intent start = getActivity().getIntent();
        launchChat = start.getStringExtra("open");
        launchCall = start.getStringExtra("call");
        launchAnswer = start.getBooleanExtra("answer", false);
        launchUpdate = start.getBooleanExtra("update", false);
        if (client.isLoggedIn()) ShipService.start(getContext());
        // registered now, while the activity is being made, as Android requires
        filePicker = getActivity().registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(), result -> {
                    ValueCallback<Uri[]> cb = fileCallback;
                    fileCallback = null;
                    if (cb != null) {
                        cb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(
                                result.getResultCode(), result.getData()));
                    }
                });
        permissionAsk = getActivity().registerForActivityResult(
                new ActivityResultContracts.RequestMultiplePermissions(), granted -> {
                    java.util.function.Consumer<Boolean> done = permissionDone;
                    permissionDone = null;
                    if (done != null) done.accept(!granted.containsValue(false));
                });
    }

    // ---------------------------------------------------------------
    // the ship's apps (AppView)

    private AppView appView() {
        if (appView == null) {
            appView = new AppView(getActivity(), client, new AppView.Host() {
                @Override
                public void onProgress(int percent) {
                    JSObject o = new JSObject();
                    o.put("percent", percent);
                    notifyListeners("appProgress", o);
                }

                @Override
                public void chooseFile(Intent picker, ValueCallback<Uri[]> callback) {
                    if (fileCallback != null) fileCallback.onReceiveValue(null);
                    fileCallback = callback;
                    filePicker.launch(picker);
                }

                @Override
                public void requestAndroid(String[] permissions, java.util.function.Consumer<Boolean> done) {
                    boolean all = true;
                    for (String p : permissions) {
                        if (androidx.core.content.ContextCompat.checkSelfPermission(getContext(), p)
                                != android.content.pm.PackageManager.PERMISSION_GRANTED) all = false;
                    }
                    if (all) {
                        done.accept(true);
                        return;
                    }
                    if (permissionDone != null) permissionDone.accept(false);
                    permissionDone = done;
                    permissionAsk.launch(permissions);
                }
            });
        }
        return appView;
    }

    /** Opens one of the ship's apps ({path}) below Realm's header ({top}, {bottom} in CSS px). */
    @PluginMethod
    public void openApp(PluginCall call) {
        String path = call.getString("path", "/");
        float top = call.getFloat("top", 0f);
        float bottom = call.getFloat("bottom", 0f);
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        io.execute(() -> {
            try {
                String cookie = client.webCookie();
                getActivity().runOnUiThread(() -> {
                    appView().open(path, cookie, top, bottom, dark);
                    call.resolve();
                });
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void closeApp(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (appView != null) appView.close();
            call.resolve();
        });
    }

    /** Back within the open app: {went: false} when it had nowhere to go. */
    @PluginMethod
    public void appBack(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject o = new JSObject();
            o.put("went", appView != null && appView.back());
            call.resolve(o);
        });
    }

    @PluginMethod
    public void reloadApp(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (appView != null) appView.reload();
            call.resolve();
        });
    }

    /** Hides the open app while Realm's own page is in front (a call). */
    @PluginMethod
    public void showApp(PluginCall call) {
        boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", true));
        getActivity().runOnUiThread(() -> {
            if (appView != null) appView.setVisible(visible);
            call.resolve();
        });
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String call = intent.getStringExtra("call");
        if (call != null) {
            JSObject o = new JSObject();
            o.put("id", call);
            o.put("answer", intent.getBooleanExtra("answer", false));
            notifyListeners("call", o, true);
        }
        if (intent.getBooleanExtra("update", false)) notifyListeners("openUpdate", new JSObject(), true);
        String chat = intent.getStringExtra("open");
        if (chat != null) {
            JSObject o = new JSObject();
            o.put("chat", chat);
            notifyListeners("open", o, true);
        }
    }

    @Override
    protected void handleOnResume() {
        ShipService.appVisible = true;
        // the system may have let the service go while we were away
        if (client != null && client.isLoggedIn()) ShipService.start(getContext());
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration config) {
        notifyListeners("appearance", appearanceOf(config));
    }

    // ---------------------------------------------------------------
    // attachments

    /** Uploads a file (base64) to the ship's S3 storage; resolves with its URL. */
    @PluginMethod
    public void upload(PluginCall call) {
        String data = call.getString("data", "");
        String type = call.getString("contentType", "");
        String ext = call.getString("ext", "");
        io.execute(() -> {
            try {
                byte[] bytes = android.util.Base64.decode(data, android.util.Base64.DEFAULT);
                String url = S3Upload.fromShip(client).put(client.getShip(), bytes, type, ext);
                JSObject o = new JSObject();
                o.put("url", url);
                call.resolve(o);
            } catch (S3Upload.NoStorage e) {
                call.reject(e.getMessage(), "no-storage");
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "upload failed" : e.getMessage());
            }
        });
    }

    // ---------------------------------------------------------------
    // calls (the WebRTC is in the page; see Calls.java)

    /** A call that rang while the page wasn't listening: its caller and offer. */
    @PluginMethod
    public void takeCall(PluginCall call) {
        Calls.Incoming in = Calls.ringing.get(call.getString("id", ""));
        JSObject o = new JSObject();
        if (in != null) {
            o.put("id", in.id);
            o.put("from", in.from);
            o.put("offer", in.offer);
            o.put("at", in.at);
        }
        call.resolve(o);
    }

    /** The page answered, declined or ended a call: stop ringing for it. */
    @PluginMethod
    public void callHandled(PluginCall call) {
        Calls.end(getContext(), call.getString("id", ""));
        call.resolve();
    }

    /** Call mode on (peer, id, out, active) or off (no peer; why): Android's side of the call. */
    @PluginMethod
    public void inCall(PluginCall call) {
        ShipService.setInCall(getContext(), call.getString("peer"), call.getString("id"),
                Boolean.TRUE.equals(call.getBoolean("out", false)),
                Boolean.TRUE.equals(call.getBoolean("active", false)),
                call.getString("why"));
        call.resolve();
    }

    private static boolean pageAlive() {
        ShipPlugin p = live;
        return p != null && p.getActivity() != null && !p.getActivity().isDestroyed();
    }

    /** A call to adopt (and answer), for the running page. False if there is none. */
    static boolean emitCall(String id, boolean answer) {
        if (!pageAlive()) return false;
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("answer", answer);
        live.notifyListeners("call", o, true);
        return true;
    }

    /** decline or hangup, from the car or a headset. False if no page is running. */
    static boolean emitCallAction(String id, String action) {
        if (!pageAlive()) return false;
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("action", action);
        live.notifyListeners("callAction", o);
        return true;
    }

    /** Where Android sends the call's audio now (speaker, bluetooth, wired, earpiece). */
    static void emitAudio(String route, boolean bluetooth) {
        if (!pageAlive()) return;
        JSObject o = new JSObject();
        o.put("route", route);
        o.put("bluetooth", bluetooth);
        live.notifyListeners("callAudio", o, true);
    }

    @PluginMethod
    public void deviceInfo(PluginCall call) {
        JSObject o = new JSObject();
        o.put("manufacturer", android.os.Build.MANUFACTURER);
        o.put("model", android.os.Build.MODEL);
        o.put("android", android.os.Build.VERSION.RELEASE);
        call.resolve(o);
    }

    @PluginMethod
    public void reachSettings(PluginCall call) {
        JSObject o = new JSObject();
        o.put("on", ShipService.reachOn(getContext()));
        o.put("minutes", ShipService.reachMinutes(getContext()));
        o.put("alarm", ShipService.reachAlarm(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void setReachSettings(PluginCall call) {
        ShipService.setReach(getContext(),
                Boolean.TRUE.equals(call.getBoolean("on", true)),
                call.getInt("minutes", 30),
                Boolean.TRUE.equals(call.getBoolean("alarm", false)));
        call.resolve();
    }

    @PluginMethod
    public void setSpeaker(PluginCall call) {
        Calls.speaker(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve();
    }

    // ---------------------------------------------------------------
    // updates (Updater.java)

    private static JSObject updateState() {
        JSObject o = new JSObject();
        Updater.Release r = Updater.known();
        o.put("current", BuildConfig.VERSION_NAME);
        o.put("latest", r == null ? null : r.version);
        o.put("notes", r == null ? null : r.notes);
        o.put("state", Updater.state());
        o.put("percent", Updater.percent());
        o.put("error", Updater.error());
        return o;
    }

    static void emitUpdate() {
        if (pageAlive()) live.notifyListeners("update", updateState(), true);
    }

    /** What's known about updates; with check, asks GitHub first. */
    @PluginMethod
    public void updateInfo(PluginCall call) {
        boolean check = Boolean.TRUE.equals(call.getBoolean("check", false));
        io.execute(() -> {
            String failed = null;
            if (check) {
                try {
                    Updater.check(getContext());
                } catch (Exception e) {
                    failed = e.getMessage() == null ? "Couldn’t reach GitHub" : e.getMessage();
                }
            }
            JSObject o = updateState();
            o.put("auto", Updater.auto(getContext()));
            if (failed != null) o.put("checkError", failed);
            call.resolve(o);
        });
    }

    @PluginMethod
    public void setAutoUpdate(PluginCall call) {
        Updater.setAuto(getContext(), Boolean.TRUE.equals(call.getBoolean("on", true)));
        call.resolve();
    }

    /** Downloads and installs the newest release; Android asks the user to confirm. */
    @PluginMethod
    public void installUpdate(PluginCall call) {
        if (!Updater.allowed(getContext())) {
            // once: Settings → Install unknown apps → Realm
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            startActivityForResult(call, i, "afterAllowInstalls");
            return;
        }
        io.execute(() -> {
            try {
                Updater.fetchAndInstall(getContext(), false);
                call.resolve(updateState());
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "The update failed" : e.getMessage());
            }
        });
    }

    @ActivityCallback
    private void afterAllowInstalls(PluginCall call, ActivityResult result) {
        if (Updater.allowed(getContext())) installUpdate(call);
        else call.reject("Realm can only update itself once it may install apps", "not-allowed");
    }

    /** Whether Android is in dark mode; the page can't always tell by itself. */
    @PluginMethod
    public void appearance(PluginCall call) {
        call.resolve(appearanceOf(getContext().getResources().getConfiguration()));
    }

    private static JSObject appearanceOf(Configuration config) {
        JSObject o = new JSObject();
        o.put("dark", (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        return o;
    }

    @Override
    protected void handleOnPause() {
        ShipService.appVisible = false;
    }

    @Override
    protected void handleOnDestroy() {
        if (appView != null) appView.close();
        if (live == this) live = null;
        client.removeListener(this);
        io.shutdown();
    }

    // ---------------------------------------------------------------

    @Override
    public void onFact(String app, String path, JSONObject json) {
        JSObject o = new JSObject();
        o.put("app", app);
        o.put("path", path);
        o.put("json", json.toString());
        notifyListeners("fact", o);
    }

    @Override
    public void onStatus(String status) {
        JSObject o = new JSObject();
        o.put("status", status);
        notifyListeners("status", o, true);
    }

    @PluginMethod
    public void session(PluginCall call) {
        JSObject o = new JSObject();
        o.put("loggedIn", client.isLoggedIn());
        o.put("ship", client.getShip());
        o.put("url", client.getUrl());
        o.put("status", client.getStatus());
        o.put("launchChat", launchChat);
        o.put("launchCall", launchCall);
        o.put("launchAnswer", launchAnswer);
        o.put("launchUpdate", launchUpdate);
        launchUpdate = false;
        launchChat = null;
        launchCall = null;
        launchAnswer = false;
        call.resolve(o);
    }

    @PluginMethod
    public void login(PluginCall call) {
        String url = call.getString("url", "");
        String code = call.getString("code", "");
        io.execute(() -> {
            try {
                String ship = client.login(url, code);
                ShipService.start(getContext());
                JSObject o = new JSObject();
                o.put("ship", ship);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "unreachable" : e.getMessage());
            }
        });
    }

    @PluginMethod
    public void logout(PluginCall call) {
        io.execute(() -> {
            client.logout();
            ShipService.stop(getContext());
            call.resolve();
        });
    }

    @PluginMethod
    public void scry(PluginCall call) {
        String app = call.getString("app");
        String path = call.getString("path");
        io.execute(() -> {
            try {
                JSObject o = new JSObject();
                o.put("json", client.scry(app, path));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void poke(PluginCall call) {
        String app = call.getString("app");
        String mark = call.getString("mark");
        String json = call.getString("json");
        io.execute(() -> {
            try {
                Object value = new JSONTokener(json).nextValue();
                client.poke(app, mark, value);
                call.resolve();
            } catch (java.util.concurrent.TimeoutException e) {
                // no answer in time: it may still have gone through
                call.reject("Your ship didn’t answer in time", "timeout");
            } catch (java.util.concurrent.ExecutionException e) {
                // the agent refused it (a nack): nothing changed on the ship
                Throwable c = e.getCause() == null ? e : e.getCause();
                call.reject(String.valueOf(c.getMessage()), "nack");
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void subscribe(PluginCall call) {
        String app = call.getString("app");
        String path = call.getString("path");
        io.execute(() -> {
            try {
                client.subscribe(app, path);
                client.ensureChannel();
                call.resolve();
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void unsubscribe(PluginCall call) {
        String app = call.getString("app");
        String path = call.getString("path");
        io.execute(() -> {
            client.unsubscribe(app, path);
            call.resolve();
        });
    }

    @PluginMethod
    public void setOpenChat(PluginCall call) {
        ShipService.openChat = call.getString("chat");
        if (ShipService.openChat != null) {
            // its notifications are read now
            androidx.core.app.NotificationManagerCompat.from(getContext())
                    .cancel(ShipService.openChat, ShipService.openChat.hashCode());
        }
        call.resolve();
    }

    // ---------------------------------------------------------------
    // what notifications need from the phone

    @PluginMethod
    public void notificationState(PluginCall call) {
        JSObject o = new JSObject();
        o.put("allowed", Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED);
        PowerManager pm = (PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        o.put("unrestricted", pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        o.put("manufacturer", Build.MANUFACTURER);
        call.resolve(o);
    }

    @PluginMethod
    public void allowNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            notificationState(call);
            return;
        }
        requestPermissionForAlias("notifications", call, "afterNotifications");
    }

    @PermissionCallback
    private void afterNotifications(PluginCall call) {
        notificationState(call);
    }

    /** Asks Android to let Realm keep its connection in the background;
     *  resolves with the new notificationState once the dialog closes. */
    @PluginMethod
    public void allowBackground(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
        i.setData(Uri.parse("package:" + getContext().getPackageName()));
        if (i.resolveActivity(getContext().getPackageManager()) == null)
            i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        startActivityForResult(call, i, "afterBackground");
    }

    @ActivityCallback
    private void afterBackground(PluginCall call, ActivityResult result) {
        notificationState(call);
    }
}
