package io.github.infosovereignstack.realm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After a restart or an update, listen to the ship again. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) Updater.afterReplaced(ctx);
        RealmOS.claimHome(ctx);
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            if (ShipClient.get(ctx).isLoggedIn()) ShipService.start(ctx);
        }
    }
}
