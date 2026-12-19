package io.github.infosovereignstack.realm;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShipPlugin.class);
        RealmOS.claimHome(this);
        super.onCreate(savedInstanceState);
        overLockScreen(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        overLockScreen(intent);
    }

    /** A call opens Realm over the lock screen, as a phone call would. */
    private void overLockScreen(Intent intent) {
        boolean call = intent != null && intent.getStringExtra("call") != null;
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(call);
            setTurnScreenOn(call);
        }
    }
}
