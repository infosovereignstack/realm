import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.infosovereignstack.realm',
  appName: 'Realm',
  webDir: 'dist',
  android: {
    // the ship is reached from native code, never from the web view
    allowMixedContent: false,
  },
};

export default config;
