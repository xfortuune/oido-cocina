// Mensajes entre el cliente y el servidor Colyseus (sala "kitchen").
//
// Cliente → servidor:
//   'input'    InputMessage, ~20 veces por segundo
//   'interact' InputMessage (la posición en el momento de pulsar)
//   'claim'    Role: quedarse un puesto en el vestíbulo
//   'start'    empezar el turno (cualquiera, si todos los puestos están cubiertos)
//   'lobby'    volver al vestíbulo desde el resumen (o elegir habilidades, si toca)
//   'perk'     PerkId: elegir una de las tres habilidades ofrecidas
//   'buy'      UpgradeId: comprar una mejora en la tienda (dinero de todo el equipo)
//   'ready'    en la tienda: listo para seguir (cuando lo están todos, a la sala)
//   'emote'    number: gesto rápido (índice de EMOTES), en la cocina
//   'pause'    boolean: pausar o reanudar la ronda (para todos)
//   'estilo'   Estilo: modo rol o libre (en la sala, solo en el nivel 1; en la campaña, en la gestión)
//
// Solo en la campaña (fase 'gestion'):
//   'c:buy'    StockId: comprar un paquete de ingredientes
//   'c:vacation' StaffId: dos días de vacaciones a un empleado
//   'c:raise'  { id, yes }: responder a una petición de aumento
//   'c:supplier' SupplierId: firmar una semana con un proveedor
//   'c:decide'  0 | 1: elegir en la decisión del barrio de esta mañana
//   'c:franquicia' CityId: con la campaña completada, abrir una franquicia en otra ciudad
//   'c:buyq'   StockId: comprar un paquete al proveedor de calidad (más caro; más propinas y reputación)
//   'c:price'  { id, price }: precio de una receta o de 'fries' / 'drink'
//   'c:menu'   { id, on }: quitar o poner una receta en la carta
//   'c:learn'  recipeId: aprender (comprar) una receta
//   'c:loan'   number: pedir un préstamo     'c:repay' number: devolver deuda
//   'c:hire'   StaffId: contratar            'c:fire' StaffId: despedir
//   'c:upgrade' id: comprar una mejora o decoración del local (LOCAL_UPGRADES)
//   'c:mission' id: aceptar un encargo del tablón   'c:contest' boolean: ir al concurso (domingos)
//   'c:train'  PerkId: tu cocinero aprende una habilidad con un punto de formación
//   'c:open'   abrir el segundo local (El Puerto)   'c:local' 'barrio' | 'puerto': dónde se cocina hoy
// Servidor → cliente (campaña): 'c:chapter' { n, title, reward } al completar un capítulo en la gestión
//   'ready'    listo para abrir el restaurante (cuando lo están todos, empieza el servicio)
//   'c:next'   en el cierre: pasar a la mañana del día siguiente
//   'modo'     number: cambiar cuántos jugadores se esperan (2-4, en el vestíbulo)
//
// Servidor → cliente:
//   'room'     RoomInfo, cuando cambia el vestíbulo o la fase
//   'snap'     SimSnapshot, ~20 veces por segundo durante el turno
//   'events'   SimEvent[], efectos y avisos
//   'summary'  SummaryInfo, al acabar el turno
//   'emote'    EmoteMessage: alguien ha hecho un gesto
//   'bought'   id: alguien ha comprado algo en la tienda
//   'sorpresa' string: lo que ha salido de la caja sorpresa
//   'unlock'   HatId: (solo a quien la compra) ropa especial desbloqueada para siempre
//   'perfil'   Profile: (solo a cada uno) su perfil, al entrar y tras cada ronda
//   'vs'       VersusScore[]: marcador del versus (unas veces por segundo)
//   'animo'    Cheer: (espectadores) propina, aplauso o un cliente con prisa
//   'logro'    { id, name, description }[]: (solo a cada uno) logros recién conseguidos

import type { Campaign } from './campaign';
import type { Estilo } from './levels';
import type { ChefLook } from './looks';
import type { EndReason, PlayerStats, Role, TurnStats } from './sim';

export const ROOM_NAME = 'kitchen';
export const MAX_PLAYERS = 4;
export const TICK_MS = 50;

export interface JoinOptions {
  /** Sala: en Discord será el id de la instancia de la Actividad. */
  sala: string;
  name: string;
  /** Duración de la ronda en segundos (solo para pruebas). */
  turno?: number;
  /** Nivel con el que empieza la sala (solo para pruebas). */
  nivel?: number;
  /** Grupo para el ranking: en Discord, el servidor (guild) o el canal. */
  grupo?: string;
  /** Delantal y accesorio elegidos en el menú. */
  look?: ChefLook;
  /** Campaña (restaurante del grupo) o Desafío (20 niveles). Por defecto, Desafío. */
  juego?: Juego;
  /** Token de Discord: el servidor lo usa para saber quién eres (nombre y avatar verificados). */
  accessToken?: string;
  /** Cuántos jugadores (1-4). Lo fija quien crea la sala. */
  modo?: number;
  /** Identificador del dispositivo (perfil y formación sin cuenta de Discord). */
  deviceId?: string;
  /** Partida rápida con desconocidos (sala pública). */
  publica?: boolean;
  /** Entrar solo a mirar (espectador). */
  espectador?: boolean;
  /** Modo rol o libre desde que se crea la sala (pruebas y capturas). */
  estilo?: Estilo;
}

/** Lo que pueden hacer los espectadores: propina (+5 monedas), aplauso (+2 de reputación) o un cliente con prisa. */
export type Cheer = 'propina' | 'aplauso' | 'prisa';
export const CHEER_COOLDOWN: Record<Cheer, number> = { propina: 20, aplauso: 10, prisa: 40 };

/**
 * Reparto de puestos según el número de jugadores (en orden de llegada).
 * Con 1 no hay caja que valga: los clientes piden directamente.
 */
export const ROLE_PRESETS: Record<number, Role[][]> = {
  1: [['caja', 'plancha', 'montaje', 'freidora']],
  2: [
    ['caja', 'montaje'],
    ['plancha', 'freidora'],
  ],
  3: [['caja', 'montaje'], ['plancha'], ['freidora']],
  4: [['caja'], ['plancha'], ['montaje'], ['freidora']],
};

export function clampModo(n: unknown): number {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.max(1, Math.min(MAX_PLAYERS, v)) : 2;
}

export interface InputMessage {
  x: number;
  y: number;
  fx: number;
  fy: number;
  moving: boolean;
}

export type RoomPhase = 'lobby' | 'playing' | 'summary' | 'perks' | 'shop' | 'gestion' | 'cierre';

export type Juego = 'campana' | 'desafio' | 'versus';

/** Versus: los dos equipos. */
export const TEAMS = [
  { name: 'Mandarinas', color: 0xff8a3d, css: '#ff8a3d' },
  { name: 'Pepinillos', color: 0x5cc46a, css: '#5cc46a' },
] as const;

/** Versus: marcador de los dos equipos (se manda unas veces por segundo durante la ronda). */
export interface VersusScore {
  money: number;
  served: number;
  /** Clientes que este equipo le ha quitado al otro. */
  stolen: number;
}

export interface VersusSummary {
  teams: (VersusScore & { players: string[] })[];
  /** Equipo ganador de la ronda (-1: empate). */
  winner: number;
  /** Serie al mejor de 3: rondas ganadas por cada equipo y si ya hay ganador de la serie. */
  wins: number[];
  seriesOver: boolean;
  /** Segundos hasta que empieza sola la siguiente ronda (0: no empieza sola). */
  next: number;
}

/** Rondas que hay que ganar para llevarse la serie del versus. */
export const VERSUS_TO_WIN = 2;

export interface LobbyMember {
  id: string;
  name: string;
  color: number;
  roles: Role[];
  /** URL del avatar de Discord (null fuera de Discord o sin avatar). */
  avatar: string | null;
  /** Mini-habilidades conseguidas en esta partida. */
  perks: string[];
  /** Habilidades entre las que está eligiendo ahora (null si no le toca o ya ha elegido). */
  offer: string[] | null;
  /** En la tienda: ha pulsado «Listo». */
  ready: boolean;
  look: ChefLook;
  /** Campaña: clave de su formación (cuenta de Discord, o «web:nombre» en el navegador). */
  chefKey?: string;
  /** Logros conseguidos (perfil). */
  logros?: number;
  /** Versus: equipo (0 o 1). */
  team?: number;
}

export interface EmoteMessage {
  id: string;
  emote: number;
}

export interface RoomInfo {
  phase: RoomPhase;
  sala: string;
  /** Jugadores que se esperan para empezar (1-4). */
  modo: number;
  members: LobbyMember[];
  /** Nivel que se va a jugar. Al perder una ronda se vuelve al 1. */
  nivel: number;
  /** Dinero de la partida (se gasta en la tienda; se pierde al perder una ronda). */
  dinero: number;
  /** Mejoras de la tienda compradas en esta partida (también reformas y empleados). */
  mejoras: string[];
  /** Consumibles pedidos para la próxima ronda y cajas sorpresa abiertas en la partida. */
  consumibles: string[];
  sorpresas: number;
  /** Quién ha pausado la ronda (null si no está en pausa). */
  paused: string | null;
  /** Modo de juego de la partida: rol (puestos) o libre (todos lo hacen todo, sin caja). */
  estilo: Estilo;
  juego: Juego;
  /** Solo en la campaña: el restaurante del grupo. */
  campana: Campaign | null;
  /** Quién está mirando (espectadores) y si es una partida pública. */
  espectadores?: string[];
  publica?: boolean;
}

export interface RankingEntry {
  names: string[];
  /** Niveles superados. */
  level: number;
  served: number;
  players: number;
  /** Fecha ISO. */
  date: string;
  /** Modo en que se jugó (las partidas antiguas no lo tienen: eran de rol). */
  estilo?: Estilo;
}

/** Ranking del versus: por cocinero, series ganadas, rondas ganadas y jugadas. */
export interface VersusRankingEntry {
  name: string;
  series: number;
  wins: number;
  played: number;
}

/** Resumen de una partida entera (al perder, o al superar los 20 niveles). */
export interface RunSummary {
  levelsPassed: number;
  served: number;
  earned: number;
  perfect: number;
  seconds: number;
  players: (LobbyMember & { score: number })[];
  mvpId: string | null;
  mejoras: string[];
  /** Mejores partidas del grupo, y en qué puesto ha quedado esta (null si fuera del ranking). */
  ranking: RankingEntry[];
  position: number | null;
}

export interface SummaryPlayer extends LobbyMember {
  stats: PlayerStats;
  score: number;
}

export interface SummaryInfo {
  stats: TurnStats;
  money: number;
  reputation: number;
  endReason: EndReason;
  players: SummaryPlayer[];
  mvpId: string | null;
  level: number;
  goal: number;
  /** Se ha llegado al objetivo de pedidos sin perder toda la reputación. */
  passed: boolean;
  /** 0-3 (0 si no se ha pasado). */
  stars: number;
  /** Se han superado los 20 niveles. */
  won: boolean;
  /** Toca elegir habilidad al continuar. */
  perkNext: boolean;
  /** Dinero que se suma a la partida con esta ronda (si se ha superado). */
  earnedRound: number;
  /** Sueldos de los empleados que se han descontado de lo ganado. */
  wages: number;
  /** Solo cuando se acaba la partida. */
  run: RunSummary | null;
  /** Solo en el versus. */
  versus?: VersusSummary | null;
}
