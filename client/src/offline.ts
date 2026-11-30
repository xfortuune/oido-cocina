// Desafío en solitario sin conexión: una «sala» que corre en el propio dispositivo y habla igual que el
// servidor (mismos mensajes), así que el resto del juego no nota la diferencia. Hace lo mismo que
// KitchenRoom en el Desafío de un jugador: rondas, habilidades cada 2 niveles, tienda, caja sorpresa y ropa.
// Sin conexión cuentan el récord y la ropa comprada; los logros y el pase se ganan jugando conectado.
import {
  DEFAULT_LOOK,
  getPerk,
  getUpgrade,
  kitchenFor,
  KitchenSim,
  levelParams,
  levelStars,
  MAX_LEVEL,
  mvpScore,
  PERK_EVERY,
  perkCount,
  ROLES,
  rollPerkOffer,
  rollSurprise,
  TICK_MS,
  upgradePrice,
  wagesPerRound,
  type InputMessage,
  type JoinOptions,
  type LobbyMember,
  type RoomInfo,
  type RoomPhase,
  type RunSummary,
  type SummaryInfo,
} from '@hora-punta/shared';

type Handler = (payload: unknown) => void;

/** Lo mínimo de una sala de Colyseus que usa net.ts. */
export interface RoomLike {
  readonly sessionId: string;
  send(type: string, payload?: unknown): void;
  onMessage(type: string, cb: Handler): void;
  onLeave(cb: () => void): void;
  leave(consented?: boolean): Promise<unknown>;
}

const ME = 'local';

export class OfflineRoom implements RoomLike {
  readonly sessionId = ME;
  private handlers = new Map<string, Handler>();
  private timer: ReturnType<typeof setInterval>;
  private last = performance.now();

  private phase: RoomPhase = 'lobby';
  private nivel = 1;
  private dinero = 0;
  private mejoras: string[] = [];
  private consumibles: string[] = [];
  private sorpresas = 0;
  private paused = false;
  private sim: KitchenSim | null = null;
  private summary: SummaryInfo | null = null;
  private me: LobbyMember;
  private run = { levelsPassed: 0, served: 0, perfect: 0, earned: 0, seconds: 0, score: 0 };
  private turno: number;

  constructor(options: JoinOptions) {
    this.me = {
      id: ME,
      name: options.name || 'Cocinero',
      color: 0,
      roles: [...ROLES],
      avatar: null,
      perks: [],
      offer: null,
      ready: false,
      look: options.look ?? DEFAULT_LOOK,
    };
    this.turno = Number(options.turno) > 0 ? Number(options.turno) : 0;
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  // ---------------------------------------------------------------- como una sala de Colyseus

  onMessage(type: string, cb: Handler): void {
    this.handlers.set(type, cb);
  }

  /** Sin servidor no se pierde la conexión: no hace falta avisar. */
  onLeave(_cb: () => void): void {}

  async leave(): Promise<void> {
    clearInterval(this.timer);
    this.handlers.clear();
  }

  send(type: string, payload?: unknown): void {
    // Como en la red, la respuesta llega «después» (no dentro de la misma llamada).
    queueMicrotask(() => this.receive(type, payload));
  }

  private emit(type: string, payload?: unknown): void {
    this.handlers.get(type)?.(payload);
  }

  private broadcastRoom(): void {
    this.emit('room', this.roomInfo());
  }

  private receive(type: string, p: unknown): void {
    switch (type) {
      case 'hello':
        this.broadcastRoom();
        if (this.summary) this.emit('summary', this.summary);
        break;
      case 'start':
        this.startTurn();
        break;
      case 'input':
        this.applyInput(p as InputMessage);
        break;
      case 'interact':
        if (this.phase !== 'playing' || !this.sim || this.paused) return;
        this.applyInput(p as InputMessage);
        this.sim.interact(ME);
        break;
      case 'pause':
        if (this.phase !== 'playing') return;
        this.paused = !!p;
        if (this.sim) for (const pl of this.sim.players.values()) pl.inputX = pl.inputY = 0;
        this.broadcastRoom();
        break;
      case 'lobby':
        this.afterSummary();
        break;
      case 'perk':
        this.pickPerk(String(p));
        break;
      case 'buy':
        this.buy(String(p));
        break;
      case 'ready':
        if (this.phase !== 'shop') return;
        this.phase = 'lobby';
        this.broadcastRoom();
        break;
      case 'emote':
        if (this.phase === 'playing') this.emit('emote', { id: ME, emote: Number(p) });
        break;
      case 'rename':
        if (typeof p === 'string' && p.trim()) this.me.name = p.trim().slice(0, 20);
        this.broadcastRoom();
        break;
    }
  }

  // ---------------------------------------------------------------- partida

  private startTurn(): void {
    if (this.phase === 'playing') return;
    const sim = new KitchenSim(levelParams(this.nivel, 1, 'rol'), Math.random, [...this.mejoras, ...this.consumibles], kitchenFor(this.mejoras));
    // Aquí la simulación también mueve al cocinero a partir de su posición (como el servidor).
    sim.moveOnTick = false;
    sim.needsCaja = false;
    if (this.turno) sim.turnDuration = this.turno;
    const coffee = this.consumibles.includes('c_cafe') ? ['zapatillas'] : [];
    sim.addPlayer(ME, this.me.name, this.me.color, this.me.roles, [...this.me.perks, ...coffee], this.me.look);
    sim.reputation += 10 * perkCount(this.me.perks, 'clientela') + (this.mejoras.includes('resenas') ? 15 : 0);
    this.sim = sim;
    this.summary = null;
    this.paused = false;
    this.phase = 'playing';
    this.last = performance.now();
    this.broadcastRoom();
  }

  private lastInput = 0;

  private applyInput(msg: InputMessage): void {
    if (!this.sim || !msg || this.paused) return;
    const now = performance.now();
    const dt = (now - (this.lastInput || now - TICK_MS)) / 1000;
    this.lastInput = now;
    this.sim.setPose(ME, Number(msg.x), Number(msg.y), Number(msg.fx), Number(msg.fy), !!msg.moving, dt);
  }

  private tick(): void {
    const now = performance.now();
    const dt = Math.min(now - this.last, 200) / 1000;
    this.last = now;
    const sim = this.sim;
    if (this.phase !== 'playing' || !sim || this.paused) return;
    sim.tick(dt);
    const events = sim.drainEvents();
    if (events.length) this.emit('events', events);
    this.emit('snap', sim.snapshot());
    if (sim.ended) this.finishTurn(sim);
  }

  private finishTurn(sim: KitchenSim): void {
    const passed = sim.endReason !== 'reputation' && sim.stats.served >= sim.goal;
    const won = passed && sim.level >= MAX_LEVEL;
    const perkNext = passed && !won && sim.level % PERK_EVERY === 0;
    const stats = sim.playerStats[ME] ?? { taken: 0, delivered: 0, cooked: 0, assembled: 0, mistakes: 0 };
    const player = { ...this.me, perks: [...this.me.perks], stats, score: mvpScore(stats) };
    const run = this.run;
    run.served += sim.stats.served;
    run.perfect += sim.stats.perfect;
    run.earned += Math.max(0, sim.money);
    run.seconds += sim.time;
    run.score += player.score;
    if (passed) run.levelsPassed = sim.level;
    const wages = wagesPerRound(this.mejoras);
    const earnedRound = passed && !won ? Math.max(0, sim.money) : 0;
    this.consumibles = [];
    let runSummary: RunSummary | null = null;
    if (passed && !won) {
      this.nivel = sim.level + 1;
      this.dinero = Math.max(0, this.dinero + earnedRound - wages);
    } else {
      runSummary = {
        levelsPassed: run.levelsPassed,
        served: run.served,
        earned: run.earned,
        perfect: run.perfect,
        seconds: Math.round(run.seconds),
        players: [{ ...this.me, perks: [...this.me.perks], score: run.score }],
        mvpId: null,
        mejoras: [...this.mejoras],
        // Sin conexión no hay ranking del grupo.
        ranking: [],
        position: null,
      };
      this.resetRun();
    }
    this.summary = {
      stats: sim.stats,
      money: sim.money,
      reputation: Math.max(0, sim.reputation),
      endReason: sim.endReason ?? 'time',
      players: [player],
      mvpId: ME,
      level: sim.level,
      goal: sim.goal,
      passed,
      stars: passed ? levelStars(sim.stats.served, sim.goal) : 0,
      won,
      perkNext,
      earnedRound,
      wages: passed && !won ? wages : 0,
      run: runSummary,
    };
    this.sim = null;
    this.phase = 'summary';
    this.emit('summary', this.summary);
    this.broadcastRoom();
  }

  private resetRun(): void {
    this.run = { levelsPassed: 0, served: 0, perfect: 0, earned: 0, seconds: 0, score: 0 };
    this.dinero = 0;
    this.mejoras = [];
    this.consumibles = [];
    this.sorpresas = 0;
    this.nivel = 1;
    this.me.perks = [];
  }

  private afterSummary(): void {
    if (this.phase !== 'summary') return;
    const { perkNext = false, passed = false, won = false } = this.summary ?? {};
    this.summary = null;
    if (perkNext) {
      const offer = rollPerkOffer(this.me.perks, this.me.roles, true);
      this.me.offer = offer.length ? offer : null;
      this.phase = this.me.offer ? 'perks' : 'shop';
    } else if (passed && !won) this.phase = 'shop';
    else this.phase = 'lobby';
    this.me.ready = false;
    this.broadcastRoom();
  }

  private pickPerk(perk: string): void {
    if (this.phase !== 'perks' || !this.me.offer?.includes(perk)) return;
    this.me.perks.push(perk);
    this.me.offer = null;
    this.phase = 'shop';
    this.broadcastRoom();
  }

  private buy(id: string): void {
    const u = getUpgrade(id);
    if (this.phase !== 'shop' || !u) return;
    const once = u.kind === 'mejora' || u.kind === 'reforma' || u.kind === 'empleado';
    if (once && this.mejoras.includes(u.id)) return;
    if (u.minLevel && this.nivel < u.minLevel) return;
    if (u.requires && !this.mejoras.includes(u.requires)) return;
    if (u.kind === 'consumible' && this.consumibles.includes(u.id)) return;
    const price = upgradePrice(u, 1, this.sorpresas);
    if (this.dinero < price) return;
    this.dinero -= price;
    if (once) this.mejoras.push(u.id);
    else if (u.kind === 'consumible') this.consumibles.push(u.id);
    else if (u.kind === 'ropa' && u.hat) this.emit('unlock', u.hat);
    else if (u.kind === 'sorpresa') {
      this.sorpresas++;
      const res = rollSurprise(this.mejoras, this.consumibles, price);
      let text = res.text;
      if (res.kind === 'mejora') this.mejoras.push(res.id);
      else if (res.kind === 'consumible') this.consumibles.push(res.id);
      else if (res.kind === 'dinero') this.dinero += res.amount;
      else if (res.kind === 'habilidad') {
        const offer = rollPerkOffer(this.me.perks, this.me.roles, true);
        if (offer.length) {
          this.me.perks.push(offer[0]);
          text = `¡Aprendes ${getPerk(offer[0])?.name ?? offer[0]}!`;
        } else text = 'Una habilidad… que ya tenías toda. Mala suerte.';
      }
      this.emit('sorpresa', text);
    }
    this.emit('bought', u.id);
    this.broadcastRoom();
  }

  private roomInfo(): RoomInfo {
    return {
      phase: this.phase,
      sala: 'sin-conexion',
      modo: 1,
      members: [this.me],
      nivel: this.nivel,
      dinero: this.dinero,
      mejoras: this.mejoras,
      consumibles: this.consumibles,
      sorpresas: this.sorpresas,
      paused: this.paused ? this.me.name : null,
      estilo: 'rol',
      juego: 'desafio',
      campana: null,
    };
  }
}
