import { Room, ServerError, type Client } from 'colyseus';
import {
  clampLevel,
  clampModo,
  ESTILOS,
  type Estilo,
  KitchenSim,
  levelParams,
  levelStars,
  MAX_LEVEL,
  perkCount,
  PERK_EVERY,
  rollPerkOffer,
  rollSurprise,
  wagesPerRound,
  kitchenFor,
  getPerk,
  cleanLook,
  EMOTES,
  getUpgrade,
  upgradePrice,
  type RunSummary,
  ROLE_PRESETS,
  MAX_PLAYERS,
  mvpScore,
  ROLES,
  TICK_MS,
  buyStock,
  buyLocalUpgrade,
  acceptMission,
  openPuerto,
  setLocal,
  afterClose,
  chefFor,
  checkChapterNow,
  contestParams,
  setContest,
  train,
  fire,
  hasStaff,
  hire,
  serviceUpgrades,
  serviceTipMult,
  qualityShare,
  closeDay,
  learnRecipe,
  newCampaign,
  repay,
  servicePrices,
  serviceParams,
  setMenuOn,
  setPrice,
  stockForService,
  takeLoan,
  type Campaign,
  type Juego,
  type StockId,
  type InputMessage,
  type JoinOptions,
  type LobbyMember,
  type Role,
  type RoomInfo,
  type RoomPhase,
  type SummaryInfo,
  holidayOf,
  weatherOf,
  weatherDay,
  decide,
  openFranchise,
  giveVacation,
  answerRaise,
  signSupplier,
  type RoundRecord,
  type VersusScore,
  type Cheer,
  CHEER_COOLDOWN,
  VERSUS_TO_WIN,
} from '@hora-punta/shared';
import { discordConfig, fetchUser, type DiscordUser } from './discord.ts';
import { campaignExists, loadCampaign, saveCampaign } from './campaignStore.ts';
import { addRanking, addVersusResult, cleanGroup, getRanking } from './ranking.ts';
import { getProfile, recordProfile } from './profiles.ts';

const NO_STATS = { taken: 0, delivered: 0, cooked: 0, assembled: 0, mistakes: 0 };

const GUEST = { guest: true } as const;

function discordUser(client: Client): DiscordUser | null {
  const auth = client.auth as DiscordUser | typeof GUEST | undefined;
  return auth && 'id' in auth ? auth : null;
}

/**
 * Una cocina compartida. El servidor es la autoridad: genera los pedidos, lleva los tiempos
 * de plancha, freidora y paciencia, decide qué pasa al pulsar el botón de acción y puntúa.
 * Los clientes solo mandan la posición de su cocinero (validada) y cuándo pulsan.
 */
export class KitchenRoom extends Room {
  // Hasta 4 cocineros y unos cuantos espectadores.
  maxClients = MAX_PLAYERS + 8;
  /** Espectadores: nombre y cuándo pueden volver a animar. */
  private spectators = new Map<string, { name: string; next: Record<string, number> }>();
  /** Partida rápida con desconocidos (la encuentra el buscador mientras esté en la sala y quede sitio). */
  private publica = false;

  private phase: RoomPhase = 'lobby';
  private sala = '';
  /** Jugadores que se esperan para empezar (1-4). */
  private modo = 2;
  /** Duración forzada de la ronda (solo para pruebas). */
  private turnDuration = 0;
  /** Nivel de la partida en curso: al perder una ronda se vuelve al 1. */
  private nivel = 1;
  /** Habilidades de la partida por jugador (id de Discord, o de sesión en el navegador), por si sale y vuelve a entrar. */
  private runPerks = new Map<string, string[]>();
  private memberKeys = new Map<string, string>();
  /** Clave del perfil (logros) de cada cliente. */
  private profileKeys = new Map<string, string>();
  /** Dinero y mejoras de la tienda de la partida en curso. */
  private dinero = 0;
  private mejoras: string[] = [];
  /** Consumibles pedidos para la próxima ronda y cajas sorpresa abiertas (cada una cuesta más). */
  private consumibles: string[] = [];
  private sorpresas = 0;
  /** Totales de la partida en curso, para el resumen final. */
  private run = newRun();
  /** Grupo del ranking (lo trae el primero que entra). */
  private grupo = '';
  private members = new Map<string, LobbyMember>();
  private sim: KitchenSim | null = null;
  /** Versus: la cocina del segundo equipo (la del primero es `sim`), cuándo llega el próximo cliente y clientes robados. */
  private simB: KitchenSim | null = null;
  private vsTimer = 0;
  private vsStolen = [0, 0];
  private vsSent = 0;
  /** Serie al mejor de 3: rondas ganadas por equipo y la cuenta atrás de la siguiente ronda. */
  private vsWins = [0, 0];
  private vsSeriesOver = false;
  private vsNext: { clear: () => void } | null = null;
  private summary: SummaryInfo | null = null;
  private lastInput = new Map<string, number>();
  private lastEmote = new Map<string, number>();
  /** Nombre de quien ha pausado la ronda (null si no está en pausa). La pausa es para todos. */
  private pausedBy: string | null = null;
  /** Modo rol (cada uno sus puestos) o libre (todos lo hacen todo, sin caja). */
  private estilo: Estilo = 'rol';
  /** Campaña (restaurante del grupo, con gestión y días) o Desafío (20 niveles). */
  private juego: Juego = 'desafio';
  private campana: Campaign | null = null;
  /** Parte de la despensa de calidad al abrir el servicio de hoy. */
  private serviceQuality = 0;

  onCreate(options: JoinOptions): void {
    // Los espectadores solo pueden saludar y animar: el resto de mensajes suyos se ignoran.
    const on = this.onMessage.bind(this) as (type: string, cb: (client: Client, message: unknown) => void) => void;
    this.onMessage = ((type: string, cb: (client: Client, message: unknown) => void) =>
      on(type, (client, message) => {
        if (this.spectators.has(client.sessionId) && type !== 'hello' && type !== 'animo') return;
        cb(client, message);
      })) as unknown as typeof this.onMessage;
    this.publica = !!options.publica && options.juego !== 'campana';
    this.sala = String(options.sala ?? 'local');
    this.modo = clampModo(options.modo);
    const turno = Number(options.turno);
    if (turno > 0) this.turnDuration = Math.max(10, Math.min(300, turno));
    if (options.nivel) this.nivel = clampLevel(options.nivel);
    // Para pruebas y capturas: el modo de juego desde que se crea la sala.
    if (options.estilo === 'libre') this.estilo = 'libre';
    this.grupo = cleanGroup(options.grupo);
    if (options.juego === 'campana') {
      this.juego = 'campana';
      // Un restaurante nuevo se guarda ya, para que los amigos puedan unirse con su código.
      const fresh = !campaignExists(this.grupo);
      this.campana = loadCampaign(this.grupo);
      if (fresh) saveCampaign(this.campana);
      this.phase = 'gestion';
      this.registerCampaignMessages();
    }
    if (options.juego === 'versus') {
      // Versus: dos equipos, todos lo hacen todo.
      this.juego = 'versus';
      this.estilo = 'libre';
    }
    this.onMessage('team', (client) => {
      const m = this.members.get(client.sessionId);
      if (this.juego !== 'versus' || this.phase === 'playing' || !m) return;
      m.team = m.team === 1 ? 0 : 1;
      this.broadcastRoom();
    });

    this.onMessage('input', (client, msg: InputMessage) => this.applyInput(client.sessionId, msg));
    // Modo de juego: se elige en la sala antes de empezar la partida (nivel 1) y se mantiene hasta perder.
    this.onMessage('estilo', (_client, value: string) => {
      const estilo = ESTILOS.find((e) => e === value);
      const allowed = this.juego === 'campana' ? this.phase === 'gestion' : this.phase === 'lobby' && this.nivel === 1;
      if (!estilo || !allowed || estilo === this.estilo) return;
      this.estilo = estilo;
      this.assignRoles();
      this.broadcastRoom();
    });
    this.onMessage('pause', (client, on: boolean) => {
      if (this.phase !== 'playing') return;
      const name = this.members.get(client.sessionId)?.name ?? '?';
      const next = on ? (this.pausedBy ?? name) : null;
      if (next === this.pausedBy) return;
      this.pausedBy = next;
      // Al pausar, que nadie se quede andando solo.
      for (const s of [this.sim, this.simB]) if (s) for (const p of s.players.values()) p.inputX = p.inputY = 0;
      this.broadcastRoom();
    });
    this.onMessage('interact', (client, msg: InputMessage) => {
      const sim = this.simOf(client.sessionId);
      if (this.phase !== 'playing' || !sim || this.pausedBy) return;
      this.applyInput(client.sessionId, msg);
      sim.interact(client.sessionId);
    });
    this.onMessage('hello', (client) => {
      client.send('room', this.roomInfo());
      if (this.summary) client.send('summary', this.summary);
    });
    this.onMessage('rename', (client, name: string) => {
      // En Discord el nombre es el de tu cuenta.
      if (discordUser(client)) return;
      const member = this.members.get(client.sessionId);
      const clean = String(name ?? '').trim().slice(0, 20);
      if (!member || !clean) return;
      member.name = clean;
      const p = this.simOf(client.sessionId)?.players.get(client.sessionId);
      if (p) p.name = clean;
      this.broadcastRoom();
    });
    this.onMessage('claim', (client, role: Role) => this.claim(client.sessionId, role));
    this.onMessage('modo', (_client, n: number) => {
      const modo = clampModo(n);
      if (this.juego === 'campana' || this.phase === 'playing' || this.modo === 1 || modo < 2) return;
      this.modo = modo;
      this.assignRoles();
      this.broadcastRoom();
    });
    this.onMessage('start', () => (this.juego === 'versus' ? this.startVersus() : this.juego === 'desafio' && this.startTurn()));
    // Tras el resumen: habilidades (cada 2 niveles), tienda y sala. Si se ha acabado la partida, a la sala.
    this.onMessage('lobby', () => {
      if (this.phase !== 'summary') return;
      if (this.juego === 'versus') {
        // A la sala (para cambiar de equipo): la serie empieza de nuevo.
        this.vsNext?.clear();
        this.vsNext = null;
        this.vsWins = [0, 0];
        this.vsSeriesOver = false;
        this.summary = null;
        this.phase = 'lobby';
        this.broadcastRoom();
        return;
      }
      const { perkNext = false, passed = false, won = false } = this.summary ?? {};
      this.summary = null;
      if (perkNext) this.offerPerks();
      else if (passed && !won) this.openShop();
      else this.phase = 'lobby';
      this.broadcastRoom();
    });
    this.onMessage('perk', (client, id: string) => this.pickPerk(client.sessionId, String(id)));
    // Gestos rápidos, como mucho uno por segundo y medio por cocinero.
    this.onMessage('emote', (client, n: number) => {
      const emote = Math.round(Number(n));
      const now = Date.now();
      if (this.phase !== 'playing' || !(emote >= 0 && emote < EMOTES.length)) return;
      if (now - (this.lastEmote.get(client.sessionId) ?? 0) < 1500) return;
      this.lastEmote.set(client.sessionId, now);
      this.broadcast('emote', { id: client.sessionId, emote });
    });
    this.onMessage('buy', (client, id: string) => this.buy(client, String(id)));
    this.onMessage('ready', (client) => {
      const m = this.members.get(client.sessionId);
      if ((this.phase !== 'shop' && this.phase !== 'gestion') || !m) return;
      m.ready = !m.ready;
      this.checkShopDone();
      this.checkOpenRestaurant();
      this.broadcastRoom();
    });

    // Espectadores: propina, aplauso o un cliente con prisa (cada cosa con su espera).
    this.onMessage('animo', (client, kind: Cheer) => {
      const sp = this.spectators.get(client.sessionId);
      if (!sp || this.phase !== 'playing' || !(kind in CHEER_COOLDOWN)) return;
      const now = Date.now();
      if ((sp.next[kind] ?? 0) > now) return;
      sp.next[kind] = now + CHEER_COOLDOWN[kind] * 1000;
      // En el versus, a la cocina de un equipo al azar.
      const sim = this.juego === 'versus' && this.simB && Math.random() < 0.5 ? this.simB : this.sim;
      sim?.cheer(kind, sp.name);
    });

    this.setSimulationInterval((dt) => this.tick(dt), TICK_MS);
  }

  /**
   * Desde Discord se entra con un token que verificamos con la API de Discord.
   * Sin token (modo navegador) se entra como invitado, salvo con REQUIRE_DISCORD=1.
   */
  async onAuth(_client: Client, options: JoinOptions): Promise<DiscordUser | typeof GUEST> {
    if (options?.accessToken) {
      try {
        return await fetchUser(options.accessToken);
      } catch {
        throw new ServerError(401, 'No se pudo verificar tu cuenta de Discord');
      }
    }
    if (discordConfig().requireDiscord) throw new ServerError(401, 'Abre ¡Oído, Cocina! desde Discord');
    // Colyseus trata un valor vacío como "no autorizado": a los invitados les damos un marcador.
    return GUEST;
  }

  onJoin(client: Client, options: JoinOptions): void {
    // Espectador: mira y anima, sin cocinar (no en la campaña).
    if (options.espectador && this.juego !== 'campana') {
      const name = (discordUser(client)?.name ?? String(options.name ?? '').trim().slice(0, 20)) || 'Espectador';
      this.spectators.set(client.sessionId, { name, next: {} });
      this.broadcastRoom();
      if (this.summary) client.send('summary', this.summary);
      return;
    }
    if (this.members.size >= MAX_PLAYERS) throw new ServerError(4002, 'La sala está llena');
    const used = new Set([...this.members.values()].map((m) => m.color));
    const color = [0, 1, 2, 3].find((c) => !used.has(c)) ?? 0;
    const user = discordUser(client);
    const name = user?.name ?? (String(options.name ?? '').trim().slice(0, 20) || `Cocinero ${color + 1}`);
    // En la campaña, la formación se guarda por cuenta de Discord o, en el navegador, por nombre.
    // Sin Discord, el dispositivo (Android, itch.io, navegador) identifica al jugador; si no lo manda, el nombre.
    const device = typeof options.deviceId === 'string' && /^[a-z0-9]{16,40}$/.test(options.deviceId) ? `dev:${options.deviceId}` : null;
    const key = user?.id ?? device ?? (this.juego === 'campana' ? `web:${name}` : client.sessionId);
    this.memberKeys.set(client.sessionId, key);
    const perks = this.runPerks.get(key) ?? [];
    this.runPerks.set(key, perks);
    const member: LobbyMember = {
      id: client.sessionId,
      name,
      color,
      roles: [],
      avatar: user?.avatar ?? null,
      perks,
      offer: null,
      ready: false,
      look: cleanLook(options.look, color),
    };
    if (this.campana) {
      member.perks = [...chefFor(this.campana, key, name).perks];
      member.chefKey = key;
    }
    // Perfil y logros: por cuenta de Discord o, en el navegador, por nombre.
    const profileKey = user?.id ?? device ?? `web:${name}`;
    this.profileKeys.set(client.sessionId, profileKey);
    const profile = getProfile(profileKey, name, user?.avatar ?? null);
    member.logros = Object.keys(profile.achievements).length;
    client.send('perfil', profile);
    // Versus: al equipo con menos gente.
    if (this.juego === 'versus') {
      const n1 = [...this.members.values()].filter((m) => m.team === 1).length;
      member.team = n1 < this.members.size - n1 ? 1 : 0;
    }
    this.members.set(client.sessionId, member);
    if (this.juego === 'campana') this.modo = Math.max(1, Math.min(MAX_PLAYERS, this.members.size));
    if (this.phase !== 'playing') this.assignRoles();
    // En el modo libre, quien entra a mitad de ronda también puede hacerlo todo.
    else if (this.estilo === 'libre') member.roles = [...ROLES];

    // Quien entra a mitad de turno ayuda llevando cosas hasta el siguiente turno.
    this.simOf(member.id)?.addPlayer(member.id, member.name, member.color, member.roles, member.perks, member.look);
    this.broadcastRoom();
    if (this.summary) client.send('summary', this.summary);
  }

  /** En el móvil la conexión se corta a menudo: guardamos el sitio unos segundos. */
  async onDrop(client: Client): Promise<void> {
    await this.allowReconnection(client, 20);
  }

  onLeave(client: Client): void {
    if (this.spectators.delete(client.sessionId)) {
      this.broadcastRoom();
      return;
    }
    const leaving = this.members.get(client.sessionId);
    this.members.delete(client.sessionId);
    this.sim?.removePlayer(client.sessionId);
    this.simB?.removePlayer(client.sessionId);
    this.lastInput.delete(client.sessionId);
    this.memberKeys.delete(client.sessionId);
    this.profileKeys.delete(client.sessionId);
    if (this.juego === 'campana') this.modo = Math.max(1, Math.min(MAX_PLAYERS, this.members.size));
    if (this.phase === 'gestion' || this.phase === 'cierre') {
      this.assignRoles();
      this.checkOpenRestaurant();
      this.broadcastRoom();
      return;
    }
    if (this.phase === 'perks' || this.phase === 'shop') {
      this.checkPerksDone();
      this.checkShopDone();
      this.broadcastRoom();
      return;
    }
    if (this.phase !== 'playing') {
      this.assignRoles();
      this.broadcastRoom();
      return;
    }
    // A mitad de turno, sus puestos pasan a quien tenga menos, para que la cocina no se quede sin plancha.
    for (const role of leaving?.roles ?? []) {
      const heir = [...this.members.values()].sort((a, b) => a.roles.length - b.roles.length)[0];
      if (!heir) break;
      if (heir.roles.includes(role)) continue;
      heir.roles.push(role);
      const p = this.sim?.players.get(heir.id);
      if (p) p.roles = [...heir.roles];
    }
    this.broadcastRoom();
  }

  /**
   * Reparte los puestos según el modo y el orden de llegada. Mientras falte gente,
   * los puestos libres los lleva el primero, para que siempre estén todos cubiertos.
   */
  private assignRoles(): void {
    const members = [...this.members.values()];
    if (members.length === 0) return;
    for (const m of members) m.roles = [];
    // Modo libre: todos los puestos para todos.
    if (this.estilo === 'libre') {
      for (const m of members) m.roles = [...ROLES];
      return;
    }
    ROLE_PRESETS[this.modo].forEach((group, i) => {
      const owner = members[i] ?? members[0];
      owner.roles.push(...group);
    });
    for (const m of members) m.roles.sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));
  }

  private claim(id: string, role: Role): void {
    if (this.phase === 'playing' || this.estilo === 'libre' || !ROLES.includes(role)) return;
    const me = this.members.get(id);
    if (!me || me.roles.includes(role)) return;
    for (const m of this.members.values()) m.roles = m.roles.filter((r) => r !== role);
    me.roles.push(role);
    me.roles.sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));
    this.broadcastRoom();
  }

  private startTurn(): void {
    if (this.phase === 'playing') return;
    const covered = new Set([...this.members.values()].flatMap((m) => m.roles));
    if (!ROLES.every((r) => covered.has(r)) || this.members.size < this.modo) return;

    // Mejoras y reformas (la cocina crece) más los consumibles de esta ronda.
    const sim = new KitchenSim(levelParams(this.nivel, this.modo, this.estilo), Math.random, [...this.mejoras, ...this.consumibles], kitchenFor(this.mejoras));
    sim.moveOnTick = false;
    // En el modo libre no hay que tomar nota: los clientes piden directamente.
    sim.needsCaja = this.modo > 1 && this.estilo === 'rol' && !this.mejoras.includes('emp_camarero');
    if (this.turnDuration) sim.turnDuration = this.turnDuration;
    // Café cargado: esta ronda, todos con unas Zapatillas rápidas de más.
    const coffee = this.consumibles.includes('c_cafe') ? ['zapatillas'] : [];
    for (const m of this.members.values()) sim.addPlayer(m.id, m.name, m.color, m.roles, [...m.perks, ...coffee], m.look);
    // Clientela fiel: más reputación al empezar.
    const fans = [...this.members.values()].reduce((n, m) => n + perkCount(m.perks, 'clientela'), 0);
    sim.reputation += 10 * fans + (this.mejoras.includes('resenas') ? 15 : 0);
    this.sim = sim;
    this.summary = null;
    this.pausedBy = null;
    this.phase = 'playing';
    this.broadcastRoom();
  }

  private applyInput(id: string, msg: InputMessage): void {
    const sim = this.simOf(id);
    if (!sim || !msg || this.pausedBy) return;
    const now = Date.now();
    const dt = (now - (this.lastInput.get(id) ?? now - TICK_MS)) / 1000;
    this.lastInput.set(id, now);
    sim.setPose(id, Number(msg.x), Number(msg.y), Number(msg.fx), Number(msg.fy), !!msg.moving, dt);
  }

  /** La cocina de cada jugador (en el versus, la de su equipo). */
  private simOf(id: string): KitchenSim | null {
    return this.juego === 'versus' && this.members.get(id)?.team === 1 ? this.simB : this.sim;
  }

  private tick(deltaMs: number): void {
    if (this.juego === 'versus') {
      this.tickVersus(deltaMs);
      return;
    }
    const sim = this.sim;
    if (this.phase !== 'playing' || !sim || this.pausedBy) return;
    sim.tick(Math.min(deltaMs, 200) / 1000);
    const events = sim.drainEvents();
    if (events.length) this.broadcast('events', events);
    this.broadcast('snap', sim.snapshot());
    if (sim.ended) {
      if (this.juego === 'campana') this.finishService(sim);
      else this.finishTurn(sim);
    }
  }

  // ---------------------------------------------------------------- campaña

  private registerCampaignMessages(): void {
    // Cualquier cambio de gestión: solo por la mañana; se guarda y se enseña a todos.
    const manage = (fn: (c: Campaign) => boolean) => {
      const c = this.campana;
      if (!c || this.phase !== 'gestion' || !fn(c)) return;
      // Algunos objetivos se cumplen en la gestión (por ejemplo, devolver la deuda).
      const done = checkChapterNow(c);
      if (done) this.broadcast('c:chapter', done);
      saveCampaign(c);
      this.broadcastRoom();
    };
    this.onMessage('c:buy', (_cl, id: string) => manage((c) => buyStock(c, String(id) as StockId)));
    this.onMessage('c:vacation', (_cl, id: string) => manage((c) => giveVacation(c, String(id))));
    this.onMessage('c:raise', (_cl, m: { id: string; yes: boolean }) => manage((c) => answerRaise(c, String(m?.id), !!m?.yes)));
    this.onMessage('c:supplier', (_cl, id: string) => manage((c) => signSupplier(c, String(id))));
    this.onMessage('c:decide', (_cl, n: number) => manage((c) => decide(c, Number(n))));
    // Franquicia: con la campaña completada, se abre un restaurante nuevo en otra ciudad.
    this.onMessage('c:franquicia', (_cl, city: string) => {
      const c = this.campana;
      if (!c || this.phase !== 'gestion') return;
      const f = openFranchise(c, String(city));
      if (!f) return;
      this.campana = f;
      saveCampaign(f);
      this.broadcastRoom();
    });
    this.onMessage('c:buyq', (_cl, id: string) => manage((c) => buyStock(c, String(id) as StockId, true)));
    this.onMessage('c:price', (_cl, m: { id: string; price: number }) => manage((c) => setPrice(c, String(m?.id), Number(m?.price))));
    this.onMessage('c:menu', (_cl, m: { id: string; on: boolean }) => manage((c) => setMenuOn(c, String(m?.id), !!m?.on)));
    this.onMessage('c:learn', (_cl, id: string) => manage((c) => learnRecipe(c, String(id))));
    this.onMessage('c:loan', (_cl, n: number) => manage((c) => takeLoan(c, n)));
    this.onMessage('c:repay', (_cl, n: number) => manage((c) => repay(c, n)));
    this.onMessage('c:hire', (_cl, id: string) => manage((c) => hire(c, String(id))));
    this.onMessage('c:fire', (_cl, id: string) => manage((c) => fire(c, String(id))));
    this.onMessage('c:upgrade', (_cl, id: string) => manage((c) => buyLocalUpgrade(c, String(id))));
    this.onMessage('c:mission', (_cl, id: string) => manage((c) => acceptMission(c, String(id))));
    this.onMessage('c:contest', (_cl, on: boolean) => manage((c) => setContest(c, !!on)));
    this.onMessage('c:open', () => manage((c) => openPuerto(c)));
    this.onMessage('c:local', (_cl, id: string) => manage((c) => setLocal(c, String(id))));
    // Formación: cada uno entrena a su propio cocinero.
    this.onMessage('c:train', (client, perk: string) =>
      manage((c) => {
        const key = this.memberKeys.get(client.sessionId) ?? client.sessionId;
        if (!train(c, key, String(perk))) return false;
        const m = this.members.get(client.sessionId);
        if (m) m.perks = [...c.chefs[key].perks];
        return true;
      }),
    );
    // Del cierre a la mañana siguiente (cualquiera).
    this.onMessage('c:next', () => {
      if (this.phase !== 'cierre') return;
      this.phase = 'gestion';
      for (const m of this.members.values()) m.ready = false;
      this.broadcastRoom();
    });
  }

  /** Cuando todos han pulsado «Listo» en la gestión, se abre el restaurante. */
  private checkOpenRestaurant(): void {
    if (this.phase !== 'gestion' || this.members.size === 0) return;
    if ([...this.members.values()].every((m) => m.ready)) this.startService();
  }

  private startService(): void {
    const c = this.campana;
    if (!c) return;
    this.modo = Math.max(1, Math.min(MAX_PLAYERS, this.members.size));
    this.assignRoles();
    // Domingo de concurso: reglas del Desafío (objetivo de pedidos, ingredientes del patrocinador).
    const contest = c.contestToday;
    const params = contest ? contestParams(c, this.modo, this.estilo) : serviceParams(c, this.modo, this.estilo);
    const sim = new KitchenSim(params, Math.random, serviceUpgrades(c), kitchenFor(c.upgrades, c.localHoy));
    sim.moveOnTick = false;
    // Con camarero, nadie tiene que tomar nota.
    sim.needsCaja = this.modo > 1 && this.estilo === 'rol' && !hasStaff(c, 'camarero');
    sim.day = c.day;
    sim.contest = contest;
    sim.stock = contest ? null : stockForService(c);
    sim.prices = contest ? null : servicePrices(c);
    sim.reputation = Math.max(10, c.reputation);
    if (!contest) {
      sim.tipMult = serviceTipMult(c);
      this.serviceQuality = qualityShare(c);
    }
    if (this.turnDuration) sim.turnDuration = this.turnDuration;
    for (const m of this.members.values()) sim.addPlayer(m.id, m.name, m.color, m.roles, m.perks, m.look);
    for (const m of this.members.values()) m.ready = false;
    this.sim = sim;
    this.pausedBy = null;
    this.phase = 'playing';
    this.broadcastRoom();
  }

  /** Fin del servicio: cuentas del día, se guarda y se enseña el cierre. */
  private finishService(sim: KitchenSim): void {
    const c = this.campana;
    if (!c) return;
    // En el concurso no se cobran ventas (el premio va aparte) ni se gasta la despensa.
    const contest = sim.contest;
    const report = closeDay(c, {
      money: contest ? 0 : sim.money,
      served: sim.stats.served,
      lost: sim.stats.lost,
      perfect: sim.stats.perfect,
      earned: contest ? 0 : sim.stats.earned,
      tips: contest ? 0 : sim.stats.tips,
      reputation: Math.max(0, sim.reputation),
      remaining: contest ? stockForService(c) : (sim.stock ?? {}),
      quality: contest ? 0 : this.serviceQuality,
    });
    // Experiencia: lo que ha aportado cada uno (como el MVP), con un mínimo por estar.
    const xp = [...this.members.values()].map((m) => {
      const st = sim.playerStats[m.id] ?? { taken: 0, delivered: 0, cooked: 0, assembled: 0, mistakes: 0 };
      return { key: this.memberKeys.get(m.id) ?? m.id, name: m.name, gained: Math.max(5, mvpScore(st)) };
    });
    afterClose(c, report, { stats: sim.stats, contest: contest ? { served: sim.stats.served, goal: sim.goal } : null, xp, quality: this.serviceQuality });
    const mvp = [...this.members.values()].sort((a, b) => mvpScore(sim.playerStats[b.id] ?? NO_STATS) - mvpScore(sim.playerStats[a.id] ?? NO_STATS))[0];
    this.recordProfiles(sim, mvp?.id ?? null, {
      money: contest ? 0 : sim.money,
      campaignDay: true,
      contestWon: !!report.contest?.won,
      holiday: !contest && !!holidayOf(weatherDay({ day: report.day, city: c.city })),
      snow: !contest && weatherOf(weatherDay({ day: report.day, city: c.city })) === 'nieve',
    });
    for (const m of this.members.values()) {
      const t = c.chefs[this.memberKeys.get(m.id) ?? m.id];
      if (t) m.perks = [...t.perks];
    }
    if (report.bankrupt) {
      // Bancarrota: se empieza de nuevo, pero queda el salón de la fama y lo que han aprendido los cocineros.
      const fresh = newCampaign(c.key, { ...c.fame, quiebras: c.fame.quiebras + 1 });
      fresh.lastReport = report;
      fresh.chefs = c.chefs;
      // Una franquicia que quiebra sigue en su ciudad.
      fresh.city = c.city;
      fresh.generation = c.generation;
      this.campana = fresh;
    }
    saveCampaign(this.campana!);
    this.sim = null;
    this.pausedBy = null;
    this.phase = 'cierre';
    this.broadcastRoom();
  }

  private finishTurn(sim: KitchenSim): void {
    const passed = sim.endReason !== 'reputation' && sim.stats.served >= sim.goal;
    const won = passed && sim.level >= MAX_LEVEL;
    const perkNext = passed && !won && sim.level % PERK_EVERY === 0;
    // El resumen muestra las habilidades que se tenían en esta ronda.
    const summaryPlayers = [...this.members.values()].map((m) => {
      const stats = sim.playerStats[m.id] ?? { taken: 0, delivered: 0, cooked: 0, assembled: 0, mistakes: 0 };
      return { ...m, perks: [...m.perks], stats, score: mvpScore(stats) };
    });
    const best = [...summaryPlayers].sort((a, b) => b.score - a.score)[0];
    this.recordProfiles(sim, best?.id ?? null, { levelPassed: passed ? sim.level : 0 });

    // Totales de la partida
    const run = this.run;
    run.served += sim.stats.served;
    run.perfect += sim.stats.perfect;
    run.earned += Math.max(0, sim.money);
    run.seconds += sim.time;
    if (passed) run.levelsPassed = sim.level;
    for (const p of summaryPlayers) {
      const key = this.memberKeys.get(p.id) ?? p.id;
      const prev = run.players.get(key);
      run.players.set(key, { ...p, score: (prev?.score ?? 0) + p.score });
    }
    // Los empleados cobran de lo ganado en la ronda; los consumibles se gastan.
    const wages = wagesPerRound(this.mejoras);
    const earnedRound = passed && !won ? Math.max(0, sim.money) : 0;
    this.consumibles = [];
    let runSummary: RunSummary | null = null;
    if (passed && !won) {
      this.nivel = sim.level + 1;
      this.dinero = Math.max(0, this.dinero + earnedRound - wages);
    } else {
      runSummary = this.finishRun();
      this.resetRun();
    }
    this.summary = {
      stats: sim.stats,
      money: sim.money,
      reputation: Math.max(0, sim.reputation),
      endReason: sim.endReason ?? 'time',
      players: summaryPlayers,
      mvpId: best?.id ?? null,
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
    this.pausedBy = null;
    this.phase = 'summary';
    this.broadcast('summary', this.summary);
    this.broadcastRoom();
  }

  /** Apunta la ronda en el perfil de cada cocinero y avisa de los logros nuevos. */
  private recordProfiles(sim: KitchenSim, mvpId: string | null, extra: Partial<RoundRecord>, only?: (m: LobbyMember) => boolean): void {
    const st = sim.stats;
    for (const m of this.members.values()) {
      if (only && !only(m)) continue;
      const key = this.profileKeys.get(m.id);
      if (!key) continue;
      const { profile, fresh, rewards, daily } = recordProfile(key, m.name, {
        served: st.served,
        perfect: st.perfect,
        money: sim.money,
        burnt: st.burnt,
        wrong: st.wrong,
        lost: st.lost,
        bestStreak: st.bestStreak ?? 0,
        critics: st.critics ?? 0,
        players: this.members.size,
        mvp: m.id === mvpId,
        levelPassed: 0,
        ...extra,
      });
      m.logros = Object.keys(profile.achievements).length;
      const client = this.clients.find((c) => c.sessionId === m.id);
      client?.send('perfil', profile);
      const news = [
        ...fresh.map((a) => ({ id: a.id, name: a.name, description: a.description })),
        ...rewards.map((r) => ({ id: r.unlock, name: `Pase · nivel ${r.level}`, description: `${r.name}: ya lo tienes en «Tu cocinero».` })),
        ...(daily
          ? [{ id: 'racha', name: daily.streak > 1 ? `Racha de ${daily.streak} días` : 'Primera ronda del día', description: `+${daily.bonus} de experiencia del pase. ¡Vuelve mañana para más!` }]
          : []),
      ];
      if (news.length) client?.send('logro', news);
    }
  }

  // ---------------------------------------------------------------- versus

  /** Dos cocinas iguales, una por equipo, con los mismos clientes. Hace falta al menos uno en cada equipo. */
  private startVersus(): void {
    if (this.phase === 'playing') return;
    this.vsNext?.clear();
    this.vsNext = null;
    const teams = [0, 1].map((t) => [...this.members.values()].filter((m) => (m.team ?? 0) === t));
    if (teams.some((t) => t.length === 0)) {
      // Se ha ido todo un equipo: a la sala a reorganizarse.
      if (this.phase === 'summary') {
        this.summary = null;
        this.phase = 'lobby';
        this.vsWins = [0, 0];
        this.vsSeriesOver = false;
        this.broadcastRoom();
      }
      return;
    }
    // Serie terminada: la siguiente es una serie nueva.
    if (this.vsSeriesOver) {
      this.vsWins = [0, 0];
      this.vsSeriesOver = false;
    }
    const size = Math.max(teams[0].length, teams[1].length);
    const params = { ...levelParams(6, size, 'libre'), incidents: 0, duration: 150, night: false };
    const make = (team: LobbyMember[]) => {
      const s = new KitchenSim(params, Math.random, [], 'barrio');
      s.moveOnTick = false;
      s.needsCaja = false;
      s.externalOrders = true;
      if (this.turnDuration) s.turnDuration = this.turnDuration;
      for (const m of team) s.addPlayer(m.id, m.name, m.color, [...ROLES], [], m.look);
      return s;
    };
    for (const m of this.members.values()) m.roles = [...ROLES];
    this.sim = make(teams[0]);
    this.simB = make(teams[1]);
    this.vsTimer = 2;
    this.vsStolen = [0, 0];
    this.summary = null;
    this.pausedBy = null;
    this.phase = 'playing';
    this.broadcastRoom();
  }

  private tickVersus(deltaMs: number): void {
    const a = this.sim;
    const b = this.simB;
    if (this.phase !== 'playing' || !a || !b || this.pausedBy) return;
    const dt = Math.min(deltaMs, 200) / 1000;
    a.tick(dt);
    b.tick(dt);
    // Los clientes llegan a las dos cocinas a la vez, al mismo hueco.
    if (!a.orders.length && !b.orders.length) this.vsTimer = Math.min(this.vsTimer, 2);
    this.vsTimer -= dt;
    if (this.vsTimer <= 0 && !a.ended && !b.ended) {
      const p = a.params;
      if (a.orders.length < p.maxOrders && b.orders.length < p.maxOrders) {
        const o = a.spawnOrder(new Set(b.orders.map((x) => x.slot)), false);
        if (o) {
          a.injectOrder(o);
          b.injectOrder(o);
        }
      }
      this.vsTimer = p.spawnStart + (p.spawnEnd - p.spawnStart) * a.progress;
    }
    // Quien sirve primero se queda el cliente: en la otra cocina se va.
    const evA = a.drainEvents();
    const evB = b.drainEvents();
    for (const ev of evA) if (ev.type === 'served' && b.removeOrder(ev.orderId)) this.vsStolen[0]++;
    for (const ev of evB) if (ev.type === 'served' && a.removeOrder(ev.orderId)) this.vsStolen[1]++;
    evA.push(...a.drainEvents());
    evB.push(...b.drainEvents());
    const snaps = [a.snapshot(), b.snapshot()];
    for (const client of this.clients) {
      const t = this.members.get(client.sessionId)?.team === 1 ? 1 : 0;
      const ev = t ? evB : evA;
      if (ev.length) client.send('events', ev);
      client.send('snap', snaps[t]);
    }
    this.vsSent -= deltaMs;
    if (this.vsSent <= 0) {
      this.vsSent = 250;
      this.broadcast('vs', this.versusScores());
    }
    if (a.ended && b.ended) this.finishVersus();
  }

  private versusScores(): VersusScore[] {
    return [this.sim, this.simB].map((s, i) => ({ money: s?.money ?? 0, served: s?.stats.served ?? 0, stolen: this.vsStolen[i] }));
  }

  private finishVersus(): void {
    const a = this.sim!;
    const b = this.simB!;
    const scores = this.versusScores();
    const diff = scores[0].money - scores[1].money || scores[0].served - scores[1].served;
    const winner = diff > 0 ? 0 : diff < 0 ? 1 : -1;
    if (winner >= 0) this.vsWins[winner]++;
    this.vsSeriesOver = this.vsWins.some((w) => w >= VERSUS_TO_WIN);
    // Si la serie sigue, la siguiente ronda empieza sola (con los mismos equipos).
    const next = this.vsSeriesOver ? 0 : 10;
    if (next) this.vsNext = this.clock.setTimeout(() => this.phase === 'summary' && this.startVersus(), next * 1000);
    const teams = scores.map((sc, t) => ({ ...sc, players: [...this.members.values()].filter((m) => (m.team ?? 0) === t).map((m) => m.name) }));
    // Ranking del versus del grupo: rondas jugadas y ganadas, y series ganadas.
    const seriesWinner = this.vsSeriesOver ? (this.vsWins[0] > this.vsWins[1] ? 0 : 1) : -1;
    for (const m of this.members.values()) addVersusResult(this.grupo, m.name, winner === (m.team ?? 0), seriesWinner === (m.team ?? 0));
    [a, b].forEach((sim, t) => {
      const mine = [...this.members.values()].filter((m) => (m.team ?? 0) === t);
      const mvp = [...mine].sort((x, y) => mvpScore(sim.playerStats[y.id] ?? NO_STATS) - mvpScore(sim.playerStats[x.id] ?? NO_STATS))[0];
      this.recordProfiles(sim, mvp?.id ?? null, { versusWin: winner === t }, (m) => (m.team ?? 0) === t);
    });
    const players = [...this.members.values()].map((m) => {
      const stats = this.simOf(m.id)?.playerStats[m.id] ?? NO_STATS;
      return { ...m, perks: [], stats, score: mvpScore(stats) };
    });
    this.summary = {
      stats: a.stats,
      money: a.money,
      reputation: Math.max(0, a.reputation),
      endReason: a.endReason ?? 'time',
      players,
      mvpId: [...players].sort((x, y) => y.score - x.score)[0]?.id ?? null,
      level: a.level,
      goal: 0,
      passed: false,
      stars: 0,
      won: false,
      perkNext: false,
      earnedRound: 0,
      wages: 0,
      run: null,
      versus: { teams, winner, wins: [...this.vsWins], seriesOver: this.vsSeriesOver, next },
    };
    this.sim = null;
    this.simB = null;
    this.pausedBy = null;
    this.phase = 'summary';
    this.broadcast('summary', this.summary);
    this.broadcastRoom();
  }

  /** Al cerrarse la sala (se han ido todos) con una partida del Desafío a medias, también cuenta para el ranking. */
  onDispose(): void {
    this.vsNext?.clear();
    if (this.juego !== 'desafio' || this.run.levelsPassed <= 0) return;
    const players = [...this.run.players.values()];
    if (!players.length) return;
    addRanking(this.grupo, {
      names: players.map((p) => p.name),
      level: this.run.levelsPassed,
      served: this.run.served,
      players: players.length,
      estilo: this.estilo,
      date: new Date().toISOString(),
    });
  }

  /** Resumen de la partida entera y entrada en el ranking del grupo. */
  private finishRun(): RunSummary {
    const run = this.run;
    const players = [...run.players.values()];
    const mvp = [...players].sort((a, b) => b.score - a.score)[0];
    const position =
      run.levelsPassed > 0
        ? addRanking(this.grupo, {
            names: players.map((p) => p.name),
            level: run.levelsPassed,
            served: run.served,
            players: this.modo,
            estilo: this.estilo,
            date: new Date().toISOString(),
          })
        : null;
    return {
      levelsPassed: run.levelsPassed,
      served: run.served,
      earned: run.earned,
      perfect: run.perfect,
      seconds: Math.round(run.seconds),
      players,
      mvpId: players.length > 1 ? (mvp?.id ?? null) : null,
      mejoras: [...this.mejoras],
      ranking: getRanking(this.grupo).slice(0, 5),
      position,
    };
  }

  /** Partida perdida (o ganada): vuelta al nivel 1 sin habilidades, dinero ni mejoras. */
  private resetRun(): void {
    this.run = newRun();
    this.dinero = 0;
    this.mejoras = [];
    this.consumibles = [];
    this.sorpresas = 0;
    this.nivel = 1;
    this.runPerks.clear();
    for (const [id, m] of this.members) {
      m.perks = [];
      this.runPerks.set(this.memberKeys.get(id) ?? id, m.perks);
    }
  }

  /** Cada cocinero recibe tres habilidades para elegir una. */
  private offerPerks(): void {
    this.phase = 'perks';
    for (const m of this.members.values()) {
      // Sin caja (solo o modo libre), Labia no sirve.
      const offer = rollPerkOffer(m.perks, m.roles, this.modo === 1 || this.estilo === 'libre');
      m.offer = offer.length ? offer : null;
    }
    this.checkPerksDone();
  }

  private pickPerk(id: string, perk: string): void {
    const m = this.members.get(id);
    if (this.phase !== 'perks' || !m?.offer?.includes(perk)) return;
    // Se modifica la misma lista que guarda runPerks.
    m.perks.push(perk);
    m.offer = null;
    this.checkPerksDone();
    this.broadcastRoom();
  }

  /** Cuando todos han elegido, a la tienda. */
  private checkPerksDone(): void {
    if (this.phase !== 'perks') return;
    if ([...this.members.values()].every((m) => !m.offer)) this.openShop();
  }

  private openShop(): void {
    this.phase = 'shop';
    for (const m of this.members.values()) m.ready = false;
  }

  private buy(client: Client, id: string): void {
    const u = getUpgrade(id);
    if (this.phase !== 'shop' || !u) return;
    // Mejoras, reformas y empleados: una vez; con su nivel mínimo y, si toca, lo anterior comprado.
    const once = u.kind === 'mejora' || u.kind === 'reforma' || u.kind === 'empleado';
    if (once && this.mejoras.includes(u.id)) return;
    if (u.minLevel && this.nivel < u.minLevel) return;
    if (u.requires && !this.mejoras.includes(u.requires)) return;
    if (u.kind === 'consumible' && this.consumibles.includes(u.id)) return;
    const price = upgradePrice(u, this.modo, this.sorpresas);
    if (this.dinero < price) return;
    this.dinero -= price;
    if (once) this.mejoras.push(u.id);
    else if (u.kind === 'consumible') this.consumibles.push(u.id);
    else if (u.kind === 'ropa' && u.hat) client.send('unlock', u.hat);
    else if (u.kind === 'sorpresa') this.openSurprise(price);
    this.broadcast('bought', u.id);
    this.broadcastRoom();
  }

  /** Caja sorpresa: se aplica lo que toque y se cuenta a todos. */
  private openSurprise(price: number): void {
    this.sorpresas++;
    const res = rollSurprise(this.mejoras, this.consumibles, price);
    let text = res.text;
    if (res.kind === 'mejora') this.mejoras.push(res.id);
    else if (res.kind === 'consumible') this.consumibles.push(res.id);
    else if (res.kind === 'dinero') this.dinero += res.amount;
    else if (res.kind === 'habilidad') {
      // A un cocinero al azar, una habilidad que pueda tener.
      const members = [...this.members.values()];
      const m = members[Math.floor(Math.random() * members.length)];
      const offer = m ? rollPerkOffer(m.perks, m.roles, this.modo === 1 || this.estilo === 'libre') : [];
      if (m && offer.length) {
        m.perks.push(offer[0]);
        text = `¡${m.name} aprende ${getPerk(offer[0])?.name ?? offer[0]}!`;
      } else text = 'Una habilidad… que ya teníais toda. Mala suerte.';
    }
    this.broadcast('sorpresa', text);
  }

  /** Cuando todos están listos, a la sala (en solitario, a la cocina directamente). */
  private checkShopDone(): void {
    if (this.phase !== 'shop') return;
    if ([...this.members.values()].every((m) => m.ready)) this.phase = 'lobby';
  }

  private roomInfo(): RoomInfo {
    return {
      phase: this.phase,
      sala: this.sala,
      modo: this.modo,
      members: [...this.members.values()],
      nivel: this.nivel,
      dinero: this.dinero,
      mejoras: this.mejoras,
      consumibles: this.consumibles,
      sorpresas: this.sorpresas,
      paused: this.pausedBy,
      estilo: this.estilo,
      juego: this.juego,
      campana: this.campana,
      espectadores: [...this.spectators.values()].map((s) => s.name),
      publica: this.publica,
    };
  }

  private broadcastRoom(): void {
    // Partida pública: el buscador (/api/buscar) mira si está en la sala y si queda sitio.
    if (this.publica) {
      void this.setMetadata({
        publica: true,
        sala: this.sala,
        juego: this.juego,
        modo: this.modo,
        abierta: this.phase === 'lobby' && this.members.size < (this.juego === 'versus' ? MAX_PLAYERS : this.modo),
      });
    }
    this.broadcast('room', this.roomInfo());
  }
}

function newRun() {
  return {
    levelsPassed: 0,
    served: 0,
    perfect: 0,
    earned: 0,
    seconds: 0,
    /** Por jugador (clave de Discord o sesión): sus datos y la suma de sus puntuaciones. */
    players: new Map<string, LobbyMember & { score: number }>(),
  };
}
