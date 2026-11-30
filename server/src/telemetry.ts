// Estadísticas anónimas del juego (primeros minutos, tutorial, rondas): una línea JSON por evento en
// DATA_DIR/telemetria.jsonl, y un resumen (embudo) para quien tenga ADMIN_TOKEN.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_DIR } from './campaignStore.ts';

const FILE = join(DATA_DIR, 'telemetria.jsonl');
const EVENTS = new Set(['abrir', 'tutorial', 'tutorial_fin', 'ronda', 'modo']);

interface Entry {
  t: string;
  e: string;
  id: string;
  p: string;
  v: string;
  d: Record<string, string | number | boolean>;
}

/** Guarda un evento si tiene buena pinta (nada de textos largos ni campos raros). */
export function record(body: unknown): boolean {
  const b = (body ?? {}) as Partial<Entry>;
  if (typeof b.e !== 'string' || !EVENTS.has(b.e) || typeof b.id !== 'string' || !/^[a-z0-9-]{4,20}$/.test(b.id)) return false;
  const d: Entry['d'] = {};
  for (const [k, v] of Object.entries(b.d ?? {}).slice(0, 10)) {
    if (/^\w{1,20}$/.test(k) && (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 30))) d[k] = v;
  }
  const entry: Entry = { t: new Date().toISOString(), e: b.e, id: b.id, p: String(b.p ?? '').slice(0, 10), v: String(b.v ?? '').slice(0, 30), d };
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    appendFileSync(FILE, `${JSON.stringify(entry)}\n`);
  } catch {
    return false;
  }
  return true;
}

/** Embudo de los primeros minutos: de los que abren el juego, cuántos acaban el tutorial y pasan los primeros niveles. */
export function funnel(days = 30): Record<string, unknown> {
  if (!existsSync(FILE)) return { jugadores: 0 };
  const since = Date.now() - days * 86400000;
  const players = new Map<string, { p: string; tutorial: number; fin: boolean; rondas: number; mejor: number; modos: Set<string> }>();
  const steps = new Map<string, number>();
  for (const line of readFileSync(FILE, 'utf8').split('\n')) {
    if (!line) continue;
    let e: Entry;
    try {
      e = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (Date.parse(e.t) < since) continue;
    const pl = players.get(e.id) ?? { p: e.p, tutorial: 0, fin: false, rondas: 0, mejor: 0, modos: new Set<string>() };
    players.set(e.id, pl);
    if (e.e === 'tutorial') {
      pl.tutorial = Math.max(pl.tutorial, Number(e.d.n) || 0);
      steps.set(String(e.d.paso), (steps.get(String(e.d.paso)) ?? 0) + 1);
    }
    if (e.e === 'tutorial_fin') pl.fin = pl.fin || e.d.completo === true;
    if (e.e === 'ronda') {
      pl.rondas++;
      if (e.d.superada) pl.mejor = Math.max(pl.mejor, Number(e.d.nivel) || 0);
    }
    if (e.e === 'modo') pl.modos.add(String(e.d.modo));
  }
  const all = [...players.values()];
  const pct = (n: number) => (all.length ? `${Math.round((n / all.length) * 100)} %` : '0 %');
  const byPlatform: Record<string, number> = {};
  for (const pl of all) byPlatform[pl.p] = (byPlatform[pl.p] ?? 0) + 1;
  const modes: Record<string, number> = {};
  for (const pl of all) for (const m of pl.modos) modes[m] = (modes[m] ?? 0) + 1;
  return {
    dias: days,
    jugadores: all.length,
    plataformas: byPlatform,
    juegan_una_ronda: pct(all.filter((p) => p.rondas >= 1).length),
    acaban_tutorial: pct(all.filter((p) => p.fin).length),
    pasan_nivel_1: pct(all.filter((p) => p.mejor >= 1).length),
    pasan_nivel_3: pct(all.filter((p) => p.mejor >= 3).length),
    pasan_nivel_5: pct(all.filter((p) => p.mejor >= 5).length),
    vuelven_5_rondas: pct(all.filter((p) => p.rondas >= 5).length),
    pasos_del_tutorial: Object.fromEntries(steps),
    modos: modes,
  };
}
