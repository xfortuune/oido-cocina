// La app de Android (Capacitor): pantalla completa, botón «atrás», pausa al salir de la app y vibración.
// En el navegador y en Discord no hace nada.
import type Phaser from 'phaser';
import type { SimEvent } from '@hora-punta/shared';
import { net } from './net';
import { isNativeApp } from './platform';

/** Escenas desde las que «atrás» vuelve al menú (no tienen partida en marcha). */
const BACK_TO_MENU = new Set(['look', 'profile', 'ranking', 'sala']);

export async function initNative(game: Phaser.Game): Promise<void> {
  if (!isNativeApp()) return;
  const [{ App }, { StatusBar }, { Haptics, ImpactStyle }, { SplashScreen }] = await Promise.all([
    import('@capacitor/app'),
    import('@capacitor/status-bar'),
    import('@capacitor/haptics'),
    import('@capacitor/splash-screen'),
  ]);
  await StatusBar.hide().catch(() => {});
  await SplashScreen.hide().catch(() => {});

  const active = () => game.scene.getScenes(true).map((s) => s.scene.key);

  // «Atrás»: en la cocina, pausa (o vuelve del menú de pausa); en pantallas sueltas, al menú; en el menú, sale.
  await App.addListener('backButton', () => {
    const keys = active();
    if (keys.includes('kitchen')) game.scene.getScene('kitchen').events.emit('escape');
    else if (keys.includes('menu')) void App.minimizeApp();
    else {
      const key = keys.find((k) => BACK_TO_MENU.has(k));
      if (key) game.scene.getScene(key).scene.start('menu');
    }
  });

  // Al salir de la app (llamada, cambiar de app) en plena ronda, se pausa.
  await App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive && net.info?.phase === 'playing' && !net.paused) net.pause(true);
  });

  // Vibración: un toque al servir perfecto, más fuerte al fallar.
  net.on('events', (events: SimEvent[]) => {
    for (const ev of events) {
      if (ev.type === 'served' && ev.perfect) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      else if (ev.type === 'wrong' || ev.type === 'lost' || ev.type === 'burnt') void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    }
  });
}
