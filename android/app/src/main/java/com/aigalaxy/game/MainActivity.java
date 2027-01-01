package com.aigalaxy.game;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(GalaxyRadioPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
