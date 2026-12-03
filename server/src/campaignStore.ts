// Guardado de las campañas: un JSON por grupo en la carpeta de datos.
// En Railway hay que montar un Volume (por ejemplo en /data) y poner DATA_DIR=/data,
// o cada despliegue empezaría las campañas de cero.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newCampaign, reviveCampaign, type Campaign } from '@hora-punta/shared';

// Con un Volume de Railway montado, se usa solo (RAILWAY_VOLUME_MOUNT_PATH) aunque no se haya puesto DATA_DIR.
export const DATA_DIR = process.env.DATA_DIR ?? process.env.RAILWAY_VOLUME_MOUNT_PATH ?? fileURLToPath(new URL('../data', import.meta.url));
const DIR = join(DATA_DIR, 'campanas');

function file(key: string): string {
  return join(DIR, `${key.replace(/[^\w-]/g, '_').slice(0, 60)}.json`);
}

/** Si ya hay un restaurante guardado con esta clave (para unirse con un código). */
export function campaignExists(key: string): boolean {
  return existsSync(file(key));
}

export function loadCampaign(key: string): Campaign {
  try {
    return reviveCampaign(JSON.parse(readFileSync(file(key), 'utf8')), key);
  } catch {
    return newCampaign(key);
  }
}

export function saveCampaign(c: Campaign): void {
  try {
    mkdirSync(DIR, { recursive: true });
    // Escribir aparte y renombrar: si el servidor se cae a mitad, no queda un archivo roto.
    const f = file(c.key);
    writeFileSync(`${f}.tmp`, JSON.stringify(c));
    renameSync(`${f}.tmp`, f);
  } catch (err) {
    console.error('[campaña] No se pudo guardar:', err instanceof Error ? err.message : err);
  }
}
