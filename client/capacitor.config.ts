import type { CapacitorConfig } from '@capacitor/cli';

// App de Android: el juego compilado para tiendas (npm run build:standalone) dentro de una app nativa.
// OJO: appId no se puede cambiar una vez publicada la app en Google Play.
const config: CapacitorConfig = {
  appId: 'com.mordiscosmandarina.oidococina',
  appName: '¡Oído, Cocina!',
  webDir: 'dist-standalone',
  backgroundColor: '#3a2a1e',
  android: {
    // Sin depuración de la web en las versiones publicadas.
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: { launchAutoHide: false, backgroundColor: '#3a2a1e', showSpinner: false },
  },
};

export default config;
