// Conexión con el servidor Colyseus. Una sola por pestaña, compartida por todas las escenas.
import Phaser from 'phaser';
import { Client, type Room } from '@colyseus/sdk';
import {
  cleanLook,
  DEFAULT_LOOK,
  ROOM_NAME,
  type ChefLook,
  type EmoteMessage,
  type Estilo,
  type InputMessage,
  type JoinOptions,
  type LobbyMember,
  type Role,
  type RoomInfo,
  type SimEvent,
  type SimSnapshot,
  type SummaryInfo,
  type Profile,
  type VersusScore,
} from '@hora-punta/shared';
import { deviceId, SERVER_URL } from './platform';
import { OfflineRoom, type RoomLike } from './offline';
import { track } from './telemetry';

/**
 * Eventos que emite:
 *   'room'    RoomInfo     (vestíbulo o fase cambiados)
 *   'snap'    SimSnapshot  (estado de la cocina, ~20/s)
 *   'events'  SimEvent[]
 *   'summary' SummaryInfo
 *   'left'               (conexión perdida del todo)
 */
class Net extends Phaser.Events.EventEmitter {
  private room: Room | RoomLike | null = null;
  /** Jugando sin conexión (Desafío en solitario en el propio dispositivo). */
  offline = false;
  /** Solo mirando (espectador). */
  spectator = false;
  info: RoomInfo | null = null;
  snapshot: SimSnapshot | null = null;
  summary: SummaryInfo | null = null;
  /** Tu perfil (el último que mandó el servidor, o el guardado de otra vez). */
  profile: Profile | null = loadProfile();
  /** Versus: marcador de los dos equipos durante la ronda. */
  vs: VersusScore[] | null = null;

  get connected(): boolean {
    return this.room !== null;
  }

  get id(): string {
    return this.room?.sessionId ?? '';
  }

  get me(): LobbyMember | undefined {
    return this.info?.members.find((m) => m.id === this.id);
  }

  /** Con `onlyJoin`, solo a una sala que ya exista (unirse con un código): si no, error 404. */
  async connect(options: JoinOptions, onlyJoin = false): Promise<void> {
    if (this.room) return;
    // Mismo origen que la página (en Discord, el URL mapping lo lleva a nuestro servidor).
    // En desarrollo Vite reenvía /colyseus al servidor; en producción el servidor sirve todo en la raíz.
    // Versiones para tiendas (Android, itch.io): el servidor está en una dirección fija.
    const secure = location.protocol === 'https:';
    const client = SERVER_URL
      ? new Client(SERVER_URL)
      : new Client({
          hostname: location.hostname,
          port: Number(location.port) || (secure ? 443 : 80),
          secure,
          pathname: import.meta.env.DEV ? '/colyseus' : '',
        });
    const opts = { ...options, look: options.look ?? savedLook(), deviceId: deviceId() };
    const room = onlyJoin ? await client.join(ROOM_NAME, opts) : await client.joinOrCreate(ROOM_NAME, opts);
    // Mientras se esperaba, se ha empezado a jugar sin conexión: esta sala ya no hace falta.
    if (this.room) {
      void room.leave(true);
      return;
    }
    this.offline = false;
    this.spectator = !!options.espectador;
    this.wire(room);
  }

  /**
   * Desafío en solitario: con el servidor si responde a tiempo; si no (sin internet, servidor caído), en el
   * propio dispositivo. Devuelve si se juega sin conexión.
   */
  async connectSolo(options: JoinOptions, waitMs = 6000): Promise<boolean> {
    if (this.room) return this.offline;
    const online = this.connect(options).then(() => true);
    const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), waitMs));
    const ok = await Promise.race([online.catch(() => false), timeout]);
    if (ok && this.room) return false;
    this.offline = true;
    this.wire(new OfflineRoom({ ...options, look: options.look ?? savedLook() }));
    return true;
  }

  private wire(room: Room | RoomLike): void {
    this.room = room;
    room.onMessage('room', (info: unknown) => this.onRoomInfo(info as RoomInfo));
    room.onMessage('snap', (snap: unknown) => {
      this.snapshot = snap as SimSnapshot;
      this.emit('snap', snap);
    });
    this.wireRest(room);
  }

  private onRoomInfo(info: RoomInfo): void {
    this.info = info;
    // Fuera de la cocina la última instantánea ya no vale (sería de la ronda anterior).
    if (info.phase !== 'playing') this.snapshot = null;
    this.emit('room', info);
  }

  /** El resto de mensajes de la sala (igual con el servidor o sin conexión). */
  private wireRest(room: Room | RoomLike): void {
    const on = <T>(type: string, cb: (payload: T) => void) => room.onMessage(type, (p: unknown) => cb(p as T));
    on('events', (events: SimEvent[]) => this.emit('events', events));
    on('bought', (id: string) => this.emit('bought', id));
    on('sorpresa', (text: string) => this.emit('sorpresa', text));
    // Ropa especial comprada en la tienda: se guarda para siempre en este navegador.
    on('unlock', (hat: string) => {
      saveOwnedHat(hat);
      this.emit('unlock', hat);
    });
    // Perfil y logros: se guarda una copia para enseñarlo desde el menú sin conexión.
    on('perfil', (p: Profile) => {
      this.profile = p;
      try {
        localStorage.setItem('horaPunta.perfil', JSON.stringify(p));
      } catch {
        /* sin almacenamiento */
      }
      this.emit('perfil', p);
    });
    on('vs', (vs: VersusScore[]) => {
      this.vs = vs;
      this.emit('vs', vs);
    });
    on('logro', (list: { id: string; name: string; description: string }[]) => this.emit('logro', list));
    on('emote', (msg: EmoteMessage) => this.emit('emote', msg));
    on('summary', (summary: SummaryInfo) => {
      this.summary = summary;
      saveRecord(summary.passed ? summary.level : summary.level - 1);
      track('ronda', {
        nivel: summary.level,
        superada: summary.passed,
        servidos: summary.stats.served,
        objetivo: summary.goal,
        juego: this.info?.juego ?? 'desafio',
        jugadores: summary.players.length,
        sin_conexion: this.offline,
      });
      this.emit('summary', summary);
    });
    room.onLeave(() => {
      this.room = null;
      this.info = null;
      this.snapshot = null;
      this.emit('left');
    });
    // Pedimos el estado ahora que ya escuchamos (lo que llegó durante la unión se habría perdido).
    room.send('hello');
  }

  async leave(): Promise<void> {
    const room = this.room;
    this.room = null;
    this.offline = false;
    this.spectator = false;
    this.info = null;
    this.snapshot = null;
    this.summary = null;
    await room?.leave(true);
  }

  sendInput(msg: InputMessage): void {
    this.room?.send('input', msg);
  }

  interact(msg: InputMessage): void {
    this.room?.send('interact', msg);
  }

  /** Campaña: órdenes de gestión ('c:buy', 'c:price'…), ver protocol.ts. */
  campaign(type: string, payload?: unknown): void {
    this.room?.send(type, payload);
  }

  claim(role: Role): void {
    this.room?.send('claim', role);
  }

  rename(name: string): void {
    this.room?.send('rename', name);
  }

  setModo(modo: number): void {
    this.room?.send('modo', modo);
  }

  /** Espectador: propina, aplauso o un cliente con prisa. */
  cheer(kind: string): void {
    this.room?.send('animo', kind);
  }

  /** Versus: cambiarse al otro equipo. */
  switchTeam(): void {
    this.room?.send('team');
  }

  start(): void {
    this.room?.send('start');
  }

  /** Del resumen al vestíbulo (o a elegir habilidad, si toca). En solitario se sigue jugando directamente. */
  backToLobby(): void {
    this.room?.send('lobby');
  }

  pickPerk(id: string): void {
    this.room?.send('perk', id);
  }

  buy(id: string): void {
    this.room?.send('buy', id);
  }

  toggleReady(): void {
    this.room?.send('ready');
  }

  /** Modo rol o libre (solo en la sala, en el nivel 1). */
  setEstilo(estilo: Estilo): void {
    this.room?.send('estilo', estilo);
  }

  /** Pausa o reanuda la ronda (para todo el grupo). */
  pause(on: boolean): void {
    this.room?.send('pause', on);
  }

  get paused(): boolean {
    return !!this.info?.paused && this.info.phase === 'playing';
  }

  emote(n: number): void {
    this.room?.send('emote', n);
  }
}

export const net = new Net();

/** Nombre guardado en este navegador (en la fase 3 vendrá de Discord). */
export function savedName(): string {
  try {
    const stored = localStorage.getItem('horaPunta.name');
    if (stored) return stored;
  } catch {
    // Almacenamiento bloqueado: usamos un nombre aleatorio.
  }
  return `Cocinero ${Math.floor(100 + Math.random() * 900)}`;
}

export function saveName(name: string): void {
  try {
    localStorage.setItem('horaPunta.name', name);
  } catch {
    // Sin almacenamiento: el nombre dura solo esta sesión.
  }
}

/** Récord: el nivel más alto superado en este navegador. */
export function savedRecord(): number {
  try {
    return Math.max(0, Number(localStorage.getItem('horaPunta.record')) || 0);
  } catch {
    return 0;
  }
}

function saveRecord(nivel: number): void {
  try {
    if (nivel > savedRecord()) localStorage.setItem('horaPunta.record', String(nivel));
  } catch {
    // Sin almacenamiento: el progreso dura solo esta sesión.
  }
}

/** Delantal y accesorio elegidos en este navegador. */
export function savedLook(): ChefLook {
  try {
    const raw = localStorage.getItem('horaPunta.look');
    if (raw) return cleanLook(JSON.parse(raw));
  } catch {
    // sin almacenamiento o dato corrupto
  }
  return { ...DEFAULT_LOOK };
}

export function saveLook(look: ChefLook): void {
  try {
    localStorage.setItem('horaPunta.look', JSON.stringify(look));
  } catch {
    // sin almacenamiento
  }
}

/** Gorros especiales comprados en la tienda del Desafío (para siempre). */
export function ownedHats(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem('horaPunta.armario') ?? '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveOwnedHat(hat: string): void {
  try {
    const all = new Set(ownedHats());
    all.add(hat);
    localStorage.setItem('horaPunta.armario', JSON.stringify([...all]));
  } catch {
    // sin almacenamiento
  }
}

function loadProfile(): Profile | null {
  try {
    const raw = localStorage.getItem('horaPunta.perfil');
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}
