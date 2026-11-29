// Dónde se está jugando y cómo llegar al servidor.
// - Discord (Actividad) y navegador normal: el servidor está en la misma dirección que la página.
// - Versiones para tiendas (Android con Capacitor, itch.io): la página va empaquetada o en otro dominio,
//   así que el servidor es una dirección fija (VITE_SERVER_URL, la pone `npm run build:standalone`).
import { isInDiscord } from './discord';

export type Platform = 'discord' | 'android' | 'itch' | 'web';

/** Servidor fijo de las versiones para tiendas (vacío: el mismo origen que la página). */
export const SERVER_URL = ((import.meta.env.VITE_SERVER_URL as string | undefined) ?? '').replace(/\/$/, '');

/** Capacitor (la app de Android) deja este objeto en la ventana. */
export function isNativeApp(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

export function currentPlatform(): Platform {
  if (isInDiscord()) return 'discord';
  if (isNativeApp()) return 'android';
  if (/(^|\.)itch\.(io|zone)$/.test(location.hostname)) return 'itch';
  return 'web';
}

/** Dirección de una ruta del servidor (`/api/ranking`…): relativa o con el servidor fijo delante. */
export function apiUrl(path: string): string {
  return `${SERVER_URL}${path}`;
}

/**
 * Fuera de Discord las partidas con amigos se juntan con un código de sala (no hay canal de voz que lo haga).
 * Con ?sala= en la dirección (pruebas, enlaces antiguos) se usa esa sala directamente.
 */
export function needsRoomCode(): boolean {
  return !isInDiscord() && !new URLSearchParams(location.search).has('sala');
}

/** Identificador de este dispositivo (para el perfil y la formación si no hay cuenta de Discord). */
export function deviceId(): string {
  const KEY = 'horaPunta.dispositivo';
  try {
    let id = localStorage.getItem(KEY);
    if (!id || !/^[a-z0-9]{16,40}$/.test(id)) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

/** Código de sala nuevo: 5 letras fáciles de dictar (sin I, O, Q para no confundirlas). */
export function newRoomCode(): string {
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  return Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => letters[b % letters.length]).join('');
}

export function cleanRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
}
