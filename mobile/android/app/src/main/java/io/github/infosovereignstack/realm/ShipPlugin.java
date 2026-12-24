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
    private final ExecutorService io = Executors.newFixedThreadPool(8);
    /** The page that's running, if any: the call's car and headset buttons reach it here. */
    private static volatile ShipPlugin live;
    private String launchChat;
    private String launchCall;
    private boolean launchAnswer;
    private boolean launchUpdate;
    private String launchMail;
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
        launchMail = start.getStringExtra("mail");
        takeShare(start);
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
    // Realm OS (RealmOS.java): Realm is the phone's home screen

    @PluginMethod
    public void realmOS(PluginCall call) {
        JSObject o = new JSObject();
        o.put("on", RealmOS.on(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void phoneApps(PluginCall call) {
        io.execute(() -> {
            try {
                JSObject o = new JSObject();
                o.put("apps", RealmOS.apps(getContext()));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void openPhoneApp(PluginCall call) {
        String pkg = call.getString("pkg");
        String activity = call.getString("activity");
        if (pkg == null || activity == null) {
            call.reject("pkg and activity are needed");
            return;
        }
        try {
            RealmOS.launch(getContext(), pkg, activity);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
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
        takeShare(intent);
        // Realm OS: the Home button, while Realm is already in front
        if (Intent.ACTION_MAIN.equals(intent.getAction()) && intent.hasCategory(Intent.CATEGORY_HOME)) {
            notifyListeners("home", new JSObject(), true);
        }
        String call = intent.getStringExtra("call");
        if (call != null) {
            JSObject o = new JSObject();
            o.put("id", call);
            o.put("answer", intent.getBooleanExtra("answer", false));
            notifyListeners("call", o, true);
        }
        if (intent.getBooleanExtra("update", false)) notifyListeners("openUpdate", new JSObject(), true);
        String mail = intent.getStringExtra("mail");
        if (mail != null) {
            JSObject o = new JSObject();
            o.put("thread", mail);
            notifyListeners("openMail", o, true);
        }
        String chat = intent.getStringExtra("open");
        if (chat != null) {
            JSObject o = new JSObject();
            o.put("chat", chat);
            notifyListeners("open", o, true);
        }
    }

    @Override
    protected void handleOnResume() {
        if (!ShipService.appVisible) ShipService.visibleSince = System.currentTimeMillis();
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
    public void uploadShared(PluginCall call) {
        String id = call.getString("id", "");
        io.execute(() -> {
            try {
                JSObject o = new JSObject();
                o.put("url", Shared.upload(getContext(), client, id));
                call.resolve(o);
            } catch (S3Upload.NoStorage e) {
                call.reject(e.getMessage(), "no-storage");
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "upload failed" : e.getMessage());
            }
        });
    }

    // ---------------------------------------------------------------
    // party lines (rooms.ts): Galène's client from the ship, the call
    // server's status, and its websocket (NativeSocket: no page origin)

    private final java.util.Map<String, NativeSocket> sockets = new java.util.concurrent.ConcurrentHashMap<>();
    /** one thread: frames go out in the order the page sent them */
    private final ExecutorService wsOut = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void trunkProtocol(PluginCall call) {
        io.execute(() -> {
            try {
                String js = client.getText("/apps/trunk/protocol.js");
                if (js == null) {
                    call.reject("no protocol.js", "missing");
                    return;
                }
                JSObject o = new JSObject();
                o.put("js", js);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "unreachable" : e.getMessage());
            }
        });
    }

    /** GET <location>/.status from the call server (no cookie, no page origin). */
    @PluginMethod
    public void sfuStatus(PluginCall call) {
        String location = call.getString("location", "");
        io.execute(() -> {
            try {
                String base = location.endsWith("/") ? location : location + "/";
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(base + ".status").openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(15000);
                int st = c.getResponseCode();
                if (st >= 400) {
                    c.disconnect();
                    call.reject("the call server answered " + st);
                    return;
                }
                java.io.InputStream in = c.getInputStream();
                java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                c.disconnect();
                JSObject o = new JSObject();
                o.put("json", b.toString("UTF-8"));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "unreachable" : e.getMessage());
            }
        });
    }

    // ---------------------------------------------------------------
    // Grubbery's apps: Mail, Calendar, Forum (Grubbery.java)

    /**
     * A request to one of Grubbery's apps with our login. The body is text,
     * or bytes as base64 (an attachment); the answer comes back as text.
     */
    @PluginMethod
    public void http(PluginCall call) {
        String method = call.getString("method", "GET");
        String path = call.getString("path", "");
        String text = call.getString("body");
        String b64 = call.getString("bodyBase64");
        String type = call.getString("contentType");
        String accept = call.getString("accept", "application/json");
        if (!Grubbery.allowed(path)) {
            call.reject("not an app route", "forbidden");
            return;
        }
        io.execute(() -> {
            JSObject o = new JSObject();
            try {
                byte[] body = b64 != null
                        ? android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
                        : text != null ? text.getBytes(java.nio.charset.StandardCharsets.UTF_8) : null;
                ShipClient.Answer a = client.request(method, path, body, type, accept);
                o.put("status", a.status);
                o.put("contentType", a.contentType == null ? "" : a.contentType);
                if (a.location != null) o.put("location", a.location);
                o.put("text", new String(a.body, java.nio.charset.StandardCharsets.UTF_8));
            } catch (Exception e) {
                // out of reach: status 0, as a fetch that never got an answer
                o.put("status", 0);
                o.put("text", e.getMessage() == null ? "unreachable" : e.getMessage());
            }
            call.resolve(o);
        });
    }

    private final java.util.Map<String, java.util.concurrent.atomic.AtomicBoolean> keeps =
            new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * Follows a Grubbery /keep stream, sending each frame as a 'keep' event
     * under [id], and starting again (with a growing pause) when it drops,
     * as StarTram drops long streams every minute or so.
     */
    @PluginMethod
    public void keepOpen(PluginCall call) {
        String id = call.getString("id", "");
        String path = call.getString("path", "");
        if (!Grubbery.allowed(path) || id.isEmpty()) {
            call.reject("not an app route", "forbidden");
            return;
        }
        java.util.concurrent.atomic.AtomicBoolean stop = new java.util.concurrent.atomic.AtomicBoolean(false);
        java.util.concurrent.atomic.AtomicBoolean old = keeps.put(id, stop);
        if (old != null) old.set(true);
        Thread t = new Thread(() -> {
            long wait = 3000;
            while (!stop.get()) {
                long began = System.currentTimeMillis();
                try {
                    java.net.HttpURLConnection c = client.openStream(path);
                    Grubbery.readEvents(c, stop, (event, data) -> {
                        JSObject o = new JSObject();
                        o.put("id", id);
                        o.put("event", event);
                        o.put("data", data);
                        notifyListeners("keep", o);
                    });
                } catch (Exception e) {
                    if (stop.get()) break;
                }
                if (stop.get()) break;
                if (System.currentTimeMillis() - began > 10000) wait = 3000;
                try {
                    Thread.sleep((long) (wait * (0.5 + Math.random())));
                } catch (InterruptedException e) {
                    break;
                }
                wait = Math.min(wait * 2, 30000);
            }
        }, "keep-" + id);
        t.setDaemon(true);
        t.start();
        call.resolve();
    }

    @PluginMethod
    public void keepClose(PluginCall call) {
        java.util.concurrent.atomic.AtomicBoolean stop = keeps.remove(call.getString("id", ""));
        if (stop != null) stop.set(true);
        call.resolve();
    }

    /**
     * Fetches an attachment and saves it to Downloads. 409 means the ship
     * hasn't fetched its bytes from the sender yet.
     */
    @PluginMethod
    public void saveFile(PluginCall call) {
        String path = call.getString("path", "");
        String name = call.getString("name", "attachment");
        String mime = call.getString("mime", "application/octet-stream");
        if (!Grubbery.allowed(path)) {
            call.reject("not an app route", "forbidden");
            return;
        }
        io.execute(() -> {
            JSObject o = new JSObject();
            try {
                ShipClient.Answer a = client.request("GET", path, null, null, "*/*");
                o.put("status", a.status);
                if (a.status == 200) {
                    Uri uri = Grubbery.save(getContext(), name, mime, a.body);
                    o.put("uri", uri.toString());
                }
                call.resolve(o);
            } catch (Exception e) {
                o.put("status", 0);
                o.put("error", e.getMessage() == null ? "could not be saved" : e.getMessage());
                call.resolve(o);
            }
        });
    }

    /** Opens a saved attachment in whichever app the phone uses for it. */
    @PluginMethod
    public void openFile(PluginCall call) {
        String uri = call.getString("uri", "");
        String mime = call.getString("mime", "*/*");
        if (!uri.startsWith("content://")) {
            call.reject("not a saved file");
            return;
        }
        try {
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(Uri.parse(uri), mime);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(view, null)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        } catch (Exception e) {
            call.reject("No app on this phone opens this kind of file.");
        }
    }

    @PluginMethod
    public void wsOpen(PluginCall call) {
        String id = call.getString("id", "");
        String url = call.getString("url", "");
        NativeSocket sock = new NativeSocket(url, new NativeSocket.Events() {
            void emit(String type, JSObject o) {
                o.put("id", id);
                o.put("type", type);
                notifyListeners("ws", o);
            }
            public void onOpen() { emit("open", new JSObject()); }
            public void onMessage(String text) {
                JSObject o = new JSObject();
                o.put("data", text);
                emit("message", o);
            }
            public void onClose(int code, String reason) {
                sockets.remove(id);
                JSObject o = new JSObject();
                o.put("code", code);
                o.put("reason", reason);
                emit("close", o);
            }
            public void onError(String message) {
                JSObject o = new JSObject();
                o.put("message", message);
                emit("error", o);
            }
        });
        sockets.put(id, sock);
        sock.connect();
        call.resolve();
    }

    @PluginMethod
    public void wsSend(PluginCall call) {
        NativeSocket sock = sockets.get(call.getString("id", ""));
        String text = call.getString("text", "");
        if (sock == null) {
            call.reject("closed");
            return;
        }
        wsOut.execute(() -> {
            try {
                sock.send(text);
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "send failed" : e.getMessage());
            }
        });
    }

    @PluginMethod
    public void wsClose(PluginCall call) {
        NativeSocket sock = sockets.remove(call.getString("id", ""));
        int code = call.getInt("code", 1000);
        String reason = call.getString("reason", "");
        if (sock != null) wsOut.execute(() -> sock.close(code, reason));
        call.resolve();
    }

    // ---------------------------------------------------------------
    // the quick-start cache (cache.ts): files, which survive being killed (localStorage may not)

    private java.io.File cacheFile(String key) {
        java.io.File dir = new java.io.File(getContext().getFilesDir(), "realm-cache");
        dir.mkdirs();
        return new java.io.File(dir, key.replaceAll("[^A-Za-z0-9._-]", "_") + ".json");
    }

    @PluginMethod
    public void cacheRead(PluginCall call) {
        String key = call.getString("key", "");
        io.execute(() -> {
            JSObject o = new JSObject();
            try {
                java.io.File f = cacheFile(key);
                if (f.exists()) o.put("value", new String(java.nio.file.Files.readAllBytes(f.toPath()), "UTF-8"));
            } catch (Exception e) {
                // no cache, then
            }
            call.resolve(o);
        });
    }

    @PluginMethod
    public void cacheWrite(PluginCall call) {
        String key = call.getString("key", "");
        String value = call.getString("value");
        io.execute(() -> {
            try {
                java.io.File f = cacheFile(key);
                if (value == null) {
                    f.delete();
                } else {
                    java.io.File tmp = new java.io.File(f.getPath() + ".tmp");
                    java.nio.file.Files.write(tmp.toPath(), value.getBytes("UTF-8"));
                    tmp.renameTo(f);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("cache write failed");
            }
        });
    }

    /** Something shared to Realm from another app: copied in off the main thread, then to the page (kept till it listens). */
    private void takeShare(Intent intent) {
        if (!Shared.isShare(intent)) return;
        android.content.Context ctx = getContext();
        io.execute(() -> notifyListeners("share", Shared.read(ctx, intent), true));
        // handled: a later recreation of the activity shouldn't share it again
        intent.setAction(Intent.ACTION_MAIN);
    }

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

    /**
     * Before a call: Bluetooth ("Nearby devices", Android 12+). Without it
     * the WebView, which plays the call, can't see a car or headset and
     * puts the sound on the earpiece; Android's own call routing can't win
     * that back on a call we place. Asked once; resolves either way.
     */
    @PluginMethod
    public void callPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31 || androidx.core.content.ContextCompat.checkSelfPermission(getContext(),
                Manifest.permission.BLUETOOTH_CONNECT) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            JSObject o = new JSObject();
            o.put("bluetooth", true);
            call.resolve(o);
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (permissionDone != null) permissionDone.accept(false);
            permissionDone = granted -> {
                JSObject o = new JSObject();
                o.put("bluetooth", granted);
                call.resolve(o);
            };
            permissionAsk.launch(new String[]{Manifest.permission.BLUETOOTH_CONNECT});
        });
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

    @PluginMethod
    public void dialTone(PluginCall call) {
        Calls.dialTone(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve();
    }

    @PluginMethod
    public void chime(PluginCall call) {
        Calls.chime(getContext(), Boolean.TRUE.equals(call.getBoolean("joined", true)));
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
        // the page placed the call: without it there's no call to wait for
        if (live == this) Calls.dialTone(getContext(), false);
        if (live == this) live = null;
        client.removeListener(this);
        io.shutdown();
    }

    // ---------------------------------------------------------------

    @Override
    public void onFact(String app, String path, JSONObject json) {
        onFact(app, path, json, 0);
    }

    @Override
    public void onFact(String app, String path, JSONObject json, long n) {
        JSObject o = new JSObject();
        if (n > 0) o.put("n", n);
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

    /** What came from the ship since the page last looked ({since, n}), without asking the ship (Feed). */
    @PluginMethod
    public void missed(PluginCall call) {
        long since = call.getLong("since", 0L);
        long n = call.getLong("n", 0L);
        io.execute(() -> {
            try {
                call.resolve(JSObject.fromJSONObject(client.feed.after(since, n)));
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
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
        o.put("launchMail", launchMail);
        launchMail = null;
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
        if (ShipService.MAIL_TAG.equals(ShipService.openChat)) {
            ShipService.clearMail(getContext());
        } else if (ShipService.openChat != null) {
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
