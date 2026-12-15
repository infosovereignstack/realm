import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.infosovereignstack.realm',
  appName: 'Realm',
  webDir: 'dist',
  android: {
    // the ship is reached from native code, never from the web view
    // images from storage on a home network are often plain http; no remote code is ever loaded
    allowMixedContent: true,
  },
};

export default config;
