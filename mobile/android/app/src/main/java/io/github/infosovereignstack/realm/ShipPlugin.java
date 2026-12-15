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
    private String launchChat;

    @Override
    public void load() {
        client = ShipClient.get(getContext());
        client.addListener(this);
        ShipService.makeChannels(getContext());
        launchChat = getActivity().getIntent().getStringExtra("open");
        if (client.isLoggedIn()) ShipService.start(getContext());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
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
        launchChat = null;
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
