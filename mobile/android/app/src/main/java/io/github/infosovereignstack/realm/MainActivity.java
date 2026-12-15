package io.github.infosovereignstack.realm;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShipPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
