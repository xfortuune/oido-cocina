// Ranking de récords por grupo (en Discord, el servidor o canal; en el navegador, «navegador»).
// Se guarda en un JSON en disco: en un hosting sin disco persistente se vaciaría al reiniciar.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RankingEntry, VersusRankingEntry } from '@hora-punta/shared';
import { DATA_DIR } from './campaignStore.ts';

// Con DATA_DIR (por ejemplo un Volume de Railway en /data) se guarda ahí junto a las campañas.
const FILE = process.env.RANKING_FILE ?? `${DATA_DIR}/ranking.json`;
const VERSUS_FILE = `${DATA_DIR}/ranking-versus.json`;
const KEEP = 20;

let data: Record<string, RankingEntry[]> | null = null;

function load(): Record<string, RankingEntry[]> {
  if (data) return data;
  try {
    data = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, RankingEntry[]>;
  } catch {
    data = {};
  }
  return data;
}

function save(): void {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(data, null, 1));
  } catch (err) {
    console.error('[ranking] No se pudo guardar:', err instanceof Error ? err.message : err);
  }
}

export function cleanGroup(g: unknown): string {
  const s = String(g ?? '').replace(/[^\w-]/g, '').slice(0, 40);
  return s || 'navegador';
}

function better(a: RankingEntry, b: RankingEntry): number {
  return b.level - a.level || b.served - a.served || a.date.localeCompare(b.date);
}

export function getRanking(group: string): RankingEntry[] {
  return [...(load()[cleanGroup(group)] ?? [])];
}

/** Apunta una partida y devuelve su puesto (1 = la mejor), o null si no entra en el ranking. */
export function addRanking(group: string, entry: RankingEntry): number | null {
  const all = load();
  const key = cleanGroup(group);
  const list = [...(all[key] ?? []), entry].sort(better).slice(0, KEEP);
  all[key] = list;
  save();
  const i = list.indexOf(entry);
  return i >= 0 ? i + 1 : null;
}

// ---------------------------------------------------------------- versus

let versus: Record<string, Record<string, Omit<VersusRankingEntry, 'name'>>> | null = null;

function loadVersus(): typeof versus & object {
  if (versus) return versus;
  try {
    versus = JSON.parse(readFileSync(VERSUS_FILE, 'utf8'));
  } catch {
    versus = {};
  }
  return versus!;
}

/** Apunta una ronda de versus: jugadas, ganadas y, si se acaba la serie, series ganadas. */
export function addVersusResult(group: string, name: string, won: boolean, seriesWon: boolean): void {
  const all = loadVersus();
  const g = (all[cleanGroup(group)] ??= {});
  const e = (g[name] ??= { played: 0, wins: 0, series: 0 });
  e.played++;
  if (won) e.wins++;
  if (seriesWon) e.series++;
  try {
    mkdirSync(dirname(VERSUS_FILE), { recursive: true });
    writeFileSync(VERSUS_FILE, JSON.stringify(all));
  } catch (err) {
    console.error('[ranking] No se pudo guardar el versus:', err instanceof Error ? err.message : err);
  }
}

export function getVersusRanking(group: string): VersusRankingEntry[] {
  const g = loadVersus()[cleanGroup(group)] ?? {};
  return Object.entries(g)
    .map(([name, e]) => ({ name, ...e }))
    .sort((a, b) => b.series - a.series || b.wins - a.wins || a.played - b.played)
    .slice(0, 20);
}
