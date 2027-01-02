import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'id.uns.rekaptoll',
  appName: 'RekapToll UNS',
  webDir: 'dist',
  android: { allowMixedContent: false }
};

export default config;
