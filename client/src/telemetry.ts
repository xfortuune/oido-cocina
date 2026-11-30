// Estadísticas anónimas para mejorar los primeros minutos de juego: hasta dónde llega la gente en el tutorial,
// cómo le van las primeras rondas y desde qué plataforma juega. Sin nombres ni nada personal: un identificador
// al azar de esta instalación (distinto del del perfil). Se pueden desactivar en Pausa → Configuración.
import { apiUrl, currentPlatform } from './platform';

const KEY = 'horaPunta.estadisticas';
const ID_KEY = 'horaPunta.anonimo';

export function telemetryOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'no';
  } catch {
    return false;
  }
}

export function setTelemetry(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'si' : 'no');
  } catch {
    // sin almacenamiento
  }
}

function anonId(): string {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    return 'sin-id';
  }
}

/** Manda un evento (sin esperar respuesta ni avisar si falla). */
export function track(event: string, data: Record<string, string | number | boolean> = {}): void {
  if (!telemetryOn() || import.meta.env.DEV) return;
  try {
    const body = JSON.stringify({ e: event, d: data, id: anonId(), p: currentPlatform(), v: __VERSION__ });
    void fetch(apiUrl('/api/t'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  } catch {
    // nada: las estadísticas nunca molestan al jugar
  }
}
