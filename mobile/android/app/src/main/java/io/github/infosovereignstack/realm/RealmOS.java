package io.github.infosovereignstack.realm;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.List;

/**
 * Realm OS: the phone's system has Realm built in (in /system), so Realm is
 * the home screen and lists the phone's apps. On an ordinary phone, where
 * Realm is just installed, none of this switches on.
 */
public final class RealmOS {
    private RealmOS() {}

    /** Realm came with the system (an update installed over it still counts). */
    public static boolean on(Context ctx) {
        int f = ctx.getApplicationInfo().flags;
        return (f & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0;
    }

    private static ComponentName home(Context ctx) {
        return new ComponentName(ctx.getPackageName(), ctx.getPackageName() + ".Home");
    }

    /**
     * Answer the Home button on Realm OS only. The manifest has it on, so
     * Realm OS's first boot already has Realm as home; an ordinary phone
     * turns it off here, the first time Realm runs or is updated.
     */
    public static void claimHome(Context ctx) {
        int want = on(ctx)
                ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        PackageManager pm = ctx.getPackageManager();
        ComponentName c = home(ctx);
        if (pm.getComponentEnabledSetting(c) != want) {
            pm.setComponentEnabledSetting(c, want, PackageManager.DONT_KILL_APP);
        }
    }

    /** The phone's own apps, as a launcher lists them, with their icons. */
    public static JSONArray apps(Context ctx) throws Exception {
        PackageManager pm = ctx.getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> found = pm.queryIntentActivities(main, 0);
        int px = Math.round(48 * ctx.getResources().getDisplayMetrics().density);
        JSONArray out = new JSONArray();
        for (ResolveInfo r : found) {
            String pkg = r.activityInfo.packageName;
            if (pkg.equals(ctx.getPackageName())) continue;
            JSONObject o = new JSONObject();
            o.put("pkg", pkg);
            o.put("activity", r.activityInfo.name);
            o.put("label", String.valueOf(r.loadLabel(pm)));
            o.put("icon", icon(r.loadIcon(pm), px));
            out.put(o);
        }
        return out;
    }

    private static String icon(Drawable d, int px) {
        if (d == null) return null;
        Bitmap b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        d.setBounds(0, 0, px, px);
        d.draw(c);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.PNG, 100, bytes);
        b.recycle();
        return "data:image/png;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }

    /** Open one of the phone's apps. */
    public static void launch(Context ctx, String pkg, String activity) {
        Intent i = new Intent(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .setComponent(new ComponentName(pkg, activity))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        ctx.startActivity(i);
    }
}
