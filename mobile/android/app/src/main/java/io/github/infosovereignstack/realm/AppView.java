package io.github.infosovereignstack.realm;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * One of the ship's own web apps (from its %docket), shown over Realm's
 * page below Realm's header, as the desktop opens them in a window.
 *
 * A WebView of its own rather than a frame in Realm's page: the ship's login
 * cookie belongs to the ship's site, and a frame inside Realm's page (another
 * site) wouldn't get it. This WebView is given the cookie ShipClient logged in
 * with, and a fresh one when an app ends up at the ship's login page.
 */
class AppView {
    interface Host {
        /** Loading progress, 0 to 100. */
        void onProgress(int percent);
        /** The app wants a file (an upload): pick one and call back. */
        void chooseFile(Intent picker, ValueCallback<Uri[]> callback);
        /** Android's permissions (the microphone, the camera): true when all are granted. */
        void requestAndroid(String[] permissions, Consumer<Boolean> done);
    }

    private final Activity activity;
    private final ShipClient client;
    private final Host host;
    private WebView web;
    private String base;
    private long lastRelogin;

    AppView(Activity activity, ShipClient client, Host host) {
        this.activity = activity;
        this.client = client;
        this.host = host;
    }

    boolean isOpen() {
        return web != null;
    }

    /**
     * Opens [path] on the ship. [top] and [bottom] are the page's header and
     * the system bar below, in CSS pixels; the app fills what's between.
     * Run on the UI thread, with the cookie already in hand.
     */
    @SuppressLint("SetJavaScriptEnabled")
    void open(String path, String cookie, float top, float bottom, boolean dark) {
        close();
        base = client.getUrl();
        setCookie(cookie);

        web = new WebView(activity);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setAllowFileAccess(false);
        web.setBackgroundColor(dark ? Color.rgb(30, 30, 34) : Color.rgb(251, 251, 251));
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());

        float density = activity.getResources().getDisplayMetrics().density;
        View page = activity.findViewById(android.R.id.content);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        lp.topMargin = Math.round(top * density);
        lp.bottomMargin = Math.round(bottom * density);
        ((ViewGroup) page).addView(web, lp);
        web.loadUrl(base + path);
    }

    void close() {
        if (web == null) return;
        ViewGroup parent = (ViewGroup) web.getParent();
        if (parent != null) parent.removeView(web);
        web.stopLoading();
        // leaving the page first lets it say goodbye (Kino tells everyone it closed)
        final WebView old = web;
        web = null;
        old.loadUrl("about:blank");
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(old::destroy, 800);
    }

    /** Back within the app; false when it has nowhere to go back to. */
    boolean back() {
        if (web == null || !web.canGoBack()) return false;
        web.goBack();
        return true;
    }

    void reload() {
        if (web != null) web.reload();
    }

    /** Hidden while Realm's own page is in front (a call, say), kept loaded. */
    void setVisible(boolean visible) {
        if (web != null) web.setVisibility(visible ? View.VISIBLE : View.GONE);
    }

    private void setCookie(String cookie) {
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setCookie(base, cookie + "; Path=/");
        cm.flush();
    }

    private boolean onShip(Uri uri) {
        Uri b = Uri.parse(base);
        return uri.getHost() != null
                && uri.getHost().equalsIgnoreCase(b.getHost())
                && uri.getPort() == b.getPort();
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            // a frame within the page (YouTube's player, say) is the page's business
            if (!req.isForMainFrame()) return false;
            Uri uri = req.getUrl();
            String scheme = uri.getScheme();
            if (("http".equals(scheme) || "https".equals(scheme)) && onShip(uri)) return false;
            // anywhere else: the phone's browser, or whatever app handles it
            try {
                activity.startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            Uri uri = Uri.parse(url);
            // The login page: signed out. Log in again and go where the app was going.
            if (onShip(uri) && "/~/login".equals(uri.getPath())) {
                String redirect = uri.getQueryParameter("redirect");
                relogin(view, redirect != null && redirect.startsWith("/") ? base + redirect : base + "/");
            }
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse res) {
            // A cookie the ship has forgotten: 401 on the page itself.
            if (req.isForMainFrame() && res.getStatusCode() == 401 && onShip(req.getUrl())) {
                relogin(view, req.getUrl().toString());
            }
        }
    }

    /** Logs in again (at most once a minute, so a refusal can't loop) and loads [target]. */
    private void relogin(WebView view, String target) {
        if (SystemClock.elapsedRealtime() - lastRelogin < 60_000) return;
        lastRelogin = SystemClock.elapsedRealtime();
        view.stopLoading();
        new Thread(() -> {
            try {
                String cookie = client.freshCookie();
                activity.runOnUiThread(() -> {
                    if (web != view) return;
                    setCookie(cookie);
                    view.loadUrl(target);
                });
            } catch (Exception ignored) {
                // offline, or the code changed: the page shows the ship's answer
            }
        }).start();
    }

    private class Chrome extends WebChromeClient {
        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            if (view == web) host.onProgress(newProgress);
        }

        /**
         * The microphone or camera (getUserMedia): the ship's own apps get
         * them, as on the desktop, once Android has let Realm have them.
         */
        @Override
        public void onPermissionRequest(PermissionRequest req) {
            if (!onShip(req.getOrigin())) {
                req.deny();
                return;
            }
            List<String> grant = new ArrayList<>();
            List<String> android = new ArrayList<>();
            for (String r : req.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) {
                    grant.add(r);
                    android.add(Manifest.permission.RECORD_AUDIO);
                } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                    grant.add(r);
                    android.add(Manifest.permission.CAMERA);
                }
            }
            if (grant.isEmpty()) {
                req.deny();
                return;
            }
            String[] resources = grant.toArray(new String[0]);
            host.requestAndroid(android.toArray(new String[0]), ok -> {
                if (ok) req.grant(resources);
                else req.deny();
            });
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            try {
                host.chooseFile(params.createIntent(), callback);
                return true;
            } catch (Exception e) {
                callback.onReceiveValue(null);
                return true;
            }
        }
    }
}
