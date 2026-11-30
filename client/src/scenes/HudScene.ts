import Phaser from 'phaser';
import { CHEER_COOLDOWN, TEAMS, WEATHER, weatherOf, weatherDay, holidayOf, EMOTES, INCIDENTS, orderLayers, streakMult, formatDuration, getPerk, getRecipe, getStock, newRecipesAt, weekday, CRATE_STOCK, ROLE_NAMES, type EmoteMessage, type Order, type OrderPart, type SimEvent } from '@hora-punta/shared';
import { audio } from '../audio';
import { addSoundToggle } from '../ui/SoundToggle';
import { Button } from '../ui/Button';
import { markTutorial, stepsFor, tutorialDone, type TutorialStep } from '../tutorial';
import { setTelemetry, telemetryOn, track } from '../telemetry';
import type { SoundSetting } from '../audio';
import { computeLayout, isTouchDevice, type Rect, type ScreenLayout } from '../layout';
import { fillStack, stackPixelHeight } from '../pixel/items';
import { net } from '../net';
import { CHEF_COLORS, drinkKey } from '../pixel/sprites';
import { addAvatar } from '../ui/avatars';
import { clamp, COLORS, pixelPanel, txt } from '../theme';
import type { KitchenScene } from './KitchenScene';

interface TicketView {
  container: Phaser.GameObjects.Container;
  bar: Phaser.GameObjects.Graphics;
  /** Dibujo de cada parte, con una marca que aparece cuando se entrega. */
  parts: Partial<Record<OrderPart, { art: Phaser.GameObjects.Container | Phaser.GameObjects.Image; check: Phaser.GameObjects.Text }>>;
  w: number;
  h: number;
  /** Lo que enseña (El Glotón cambia de hamburguesa: se redibuja). */
  sig: string;
}

/** Interfaz por encima de la cocina: marcador, comandas, controles táctiles y avisos. */
export class HudScene extends Phaser.Scene {
  private kitchen!: KitchenScene;
  private L!: ScreenLayout;
  private hud!: { time: Phaser.GameObjects.Text; money: Phaser.GameObjects.Text; rep: Phaser.GameObjects.Text; served: Phaser.GameObjects.Text };
  private tickets = new Map<number, TicketView>();
  private actionLabel?: Phaser.GameObjects.Text;
  private hintText?: Phaser.GameObjects.Text;
  private rolesText?: Phaser.GameObjects.Text;
  /** Aviso a la caja cuando hay clientes esperando a que les tomen nota. */
  private cajaHint?: Phaser.GameObjects.Text;
  private rolesKey = '';
  private levelText?: Phaser.GameObjects.Text;
  /** Evento aleatorio en marcha: nombre y segundos que le quedan, arriba en el centro de la cocina. */
  private incidentText?: Phaser.GameObjects.Text;
  /** Racha: pedidos seguidos y su multiplicador, abajo a la izquierda de la cocina. */
  private streakText?: Phaser.GameObjects.Text;
  private shownStreak = 0;
  /** Tutorial: pasos que tocan, por cuál va, y su panel y flecha. */
  private tutorial: { steps: TutorialStep[]; i: number } | null = null;
  private tutorialChecked = false;
  private tutorialUi?: { text: Phaser.GameObjects.Text; panel: Phaser.GameObjects.Graphics; arrow: Phaser.GameObjects.Graphics; skip: Button };
  /** Tus habilidades, debajo de tus puestos. */
  private perksText?: Phaser.GameObjects.Text;
  private perksKey = '';
  private lastTick = -1;
  /** Bocadillos de gestos encima de cada cocinero. */
  private emotes = new Map<string, { text: Phaser.GameObjects.Text; until: number }>();
  /** Menú de gestos (móvil). */
  private emoteMenu: Phaser.GameObjects.Container | null = null;
  /** Menú de pausa: qué pantalla se ve, y si ya está dibujado para el estado actual. */
  private pauseMode: 'menu' | 'config' = 'menu';
  private shownPaused = false;
  /** El cartel de inicio de ronda solo sale una vez por ronda (no al girar el móvil). */
  private bannerShown = false;
  /** Nombre sobre cada cocinero. */
  private nameTags = new Map<string, Phaser.GameObjects.Text>();
  /** Avatar de Discord junto a cada nombre (si lo hay). */
  private tagAvatars = new Map<string, Phaser.GameObjects.Container>();

  private stick?: { base: Phaser.GameObjects.Graphics; knob: Phaser.GameObjects.Graphics; cx: number; cy: number; r: number; homeX: number; homeY: number };
  private actionBtn?: Phaser.GameObjects.Container;
  /** Espectador: cuándo puede volver a animar con cada cosa. */
  private cheerAt: Record<string, number> = {};
  private stickPointer: number | null = null;

  constructor() {
    super('hud');
  }

  create(): void {
    this.kitchen = this.scene.get('kitchen') as KitchenScene;
    this.bannerShown = false;
    this.tutorial = null;
    this.tutorialChecked = false;
    this.shownPaused = net.paused;
    this.pauseMode = 'menu';
    this.build();

    // Pausa: Escape (o el botón) la pide; el servidor la confirma para todos con 'room'.
    const onEscape = () => this.onEscape();
    const onRoom = () => this.syncPause();
    this.kitchen.events.on('escape', onEscape);
    net.on('room', onRoom);
    this.events.once('shutdown', () => {
      this.kitchen.events.off('escape', onEscape);
      net.off('room', onRoom);
    });

    const onSim = (ev: SimEvent) => this.onSimEvent(ev);
    this.kitchen.events.on('sim', onSim);
    const onEmote = (msg: EmoteMessage) => this.showEmote(msg);
    net.on('emote', onEmote);
    this.events.once('shutdown', () => net.off('emote', onEmote));
    this.scale.on('resize', this.build, this);
    this.events.once('shutdown', () => {
      this.kitchen.events.off('sim', onSim);
      this.scale.off('resize', this.build, this);
    });

    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('pointerupoutside', this.onPointerUp, this);
  }

  update(): void {
    const sim = this.kitchen.sim;
    const t = Math.ceil(sim.timeLeft);
    this.hud.time.setText(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`).setColor(t <= 15 ? '#ff6b5b' : '#fff4dc');
    // Cuenta atrás de los últimos 10 segundos.
    if (t <= 10 && t > 0 && t !== this.lastTick && !sim.ended) {
      this.lastTick = t;
      audio.sfx('tick');
      this.tweens.add({ targets: this.hud.time, scale: { from: 1.3, to: 1 }, duration: 250 });
    }
    this.hud.money.setText(String(sim.money)).setColor(sim.money < 0 ? '#ff6b5b' : '#fff4dc');
    this.hud.rep.setText(String(Math.max(0, sim.reputation))).setColor(sim.reputation <= 15 ? '#ff6b5b' : '#fff4dc');
    if (net.info?.juego === 'versus') {
      // Versus: el marcador de los dos equipos (el tuyo primero).
      this.hud.served.setText(String(sim.stats.served)).setColor('#fff4dc');
      const vs = net.vs;
      const mine = net.me?.team === 1 ? 1 : 0;
      if (vs) {
        const lead = vs[mine].money - vs[1 - mine].money;
        this.levelText
          ?.setText(`${TEAMS[mine].name} ${vs[mine].money} · ${TEAMS[1 - mine].name} ${vs[1 - mine].money}${lead > 0 ? ' · ¡ganáis!' : lead < 0 ? ' · ¡os ganan!' : ''}`)
          .setColor(lead >= 0 ? '#7ee081' : '#ff8a73');
      }
    } else if (sim.contest) {
      // Campaña, domingo de concurso: objetivo de pedidos, como el Desafío.
      const reached = sim.stats.served >= sim.goal;
      this.hud.served.setText(`${sim.stats.served}/${sim.goal}`).setColor(reached ? '#7ee081' : '#fff4dc');
      this.levelText?.setText(`Concurso · día ${sim.day}${reached ? ' · ¡objetivo cumplido!' : ''}`);
    } else if (sim.day > 0) {
      // Campaña: no hay objetivo, el dinero es lo que cuenta.
      this.hud.served.setText(String(sim.stats.served)).setColor('#fff4dc');
      const wd = weatherDay({ day: sim.day, city: net.info?.campana?.city ?? 'mandarina' });
      this.levelText?.setText(`Día ${sim.day} · ${weekday(sim.day)} · ${sim.night ? 'Noche' : WEATHER[weatherOf(wd)].name}${holidayOf(wd) ? ' · ¡Festivo!' : ''}`);
    } else {
      const reached = sim.stats.served >= sim.goal;
      this.hud.served.setText(`${sim.stats.served}/${sim.goal}`).setColor(reached ? '#7ee081' : '#fff4dc');
      this.levelText?.setText(`Nivel ${sim.level}${sim.night ? ' · Turno de noche' : ''}${reached ? ' · ¡objetivo cumplido!' : ''}${net.offline ? ' · sin conexión' : ''}`);
    }
    const perks = this.kitchen.localPlayer?.perks ?? [];
    const perksKey = perks.join(',');
    if (this.perksText && perksKey !== this.perksKey) {
      this.perksKey = perksKey;
      // Agrupadas: «Zapatillas ×2 · Termómetro».
      const counts = new Map<string, number>();
      for (const id of perks) counts.set(id, (counts.get(id) ?? 0) + 1);
      const label = [...counts].map(([id, n]) => `${getPerk(id)?.short ?? id}${n > 1 ? ` ×${n}` : ''}`).join(' · ');
      this.perksText.setText(label ? `Habilidades: ${label}` : '').setVisible(!!label);
    }
    // En pantallas estrechas, el nivel va debajo de los puestos y habilidades para que no se pisen.
    if (this.levelText && this.rolesText && this.perksText) {
      const k = this.L.kitchen;
      const leftW = Math.max(this.rolesText.visible ? this.rolesText.width : 0, this.perksText.visible ? this.perksText.width : 0);
      const crowded = leftW + this.levelText.width + 16 > k.w;
      const below = this.perksText.visible ? this.perksText.y + this.perksText.height + 2 : k.y + 4 + this.rolesText.height + 2;
      this.levelText.setY(crowded ? below : k.y + 4);
    }
    if (!this.bannerShown && sim.goal > 0 && net.snapshot) this.showBanner();
    // La cocina solo ve las comandas de los pedidos a los que la caja ya ha tomado nota.
    this.syncTickets(sim.orders.filter((o) => o.taken));
    this.syncNameTags();
    this.syncEmotes();
    this.updateTutorial();
    // Racha (desde 2 pedidos seguidos): crece al subir.
    if (this.streakText && sim.streak !== this.shownStreak) {
      const grew = sim.streak > this.shownStreak && this.shownStreak >= 0;
      this.shownStreak = sim.streak;
      const m = streakMult(sim.streak);
      this.streakText.setText(`Racha ${sim.streak}${m > 1 ? ` · ×${m}` : ''}`).setVisible(sim.streak >= 2);
      this.streakText.setBackgroundColor(m >= 3 ? '#8e44addd' : m >= 2 ? '#e67e22dd' : m > 1 ? '#c0392bdd' : '#2b1d14cc');
      if (grew) this.tweens.add({ targets: this.streakText, scale: { from: 1.35, to: 1 }, duration: 220, ease: 'Back.Out' });
    }
    const inc = sim.incident;
    if (this.incidentText) {
      if (inc && !net.paused) {
        const left = Math.max(0, Math.ceil(inc.until - sim.time));
        const extra = inc.kind === 'averia' ? ` · faltan ${3 - (inc.repairs ?? 0)} arreglos` : '';
        this.incidentText.setText(`${INCIDENTS[inc.kind].name} · ${left} s${extra}`).setVisible(true);
      } else this.incidentText.setVisible(false);
    }

    const waiting = sim.orders.some((o) => !o.taken);
    const isCaja = this.kitchen.localPlayer?.roles.includes('caja') ?? false;
    this.cajaHint?.setVisible(waiting && isCaja);
    this.rolesText?.setVisible(!(waiting && isCaja));

    const me = this.kitchen.localPlayer;
    const rolesKey = me?.roles.join(',') ?? '';
    if (this.rolesText && rolesKey !== this.rolesKey) {
      this.rolesKey = rolesKey;
      const names = me?.roles.map((r) => ROLE_NAMES[r]).join(' · ');
      const all = me?.roles.length === 4;
      const team = net.info?.juego === 'versus' ? TEAMS[net.me?.team === 1 ? 1 : 0].name : null;
      const label = team
        ? `Equipo ${team}`
        : all
        ? net.info?.estilo === 'libre' && (net.info?.modo ?? 1) > 1
          ? 'Modo libre: toda la cocina para todos'
          : 'Toda la cocina es tuya'
        : names
          ? `Tus puestos: ${names}`
          : 'Sin puesto: ayuda llevando cosas';
      this.rolesText.setText(label);
    }

    const hint = this.kitchen.actionHint();
    this.actionLabel?.setText(hint);
    this.hintText?.setText(`WASD / flechas: moverse   ·   Espacio / E: ${hint === '—' ? 'acción' : hint.toLowerCase()}   ·   1-5: gestos   ·   Esc / P: pausa`);
  }

  // ---------------------------------------------------------------- construcción

  private build(): void {
    this.children.removeAll(true);
    this.tutorialUi = undefined;
    this.tickets.clear();
    this.stick = undefined;
    this.stickPointer = null;
    this.kitchen.touch.x = this.kitchen.touch.y = 0;
    this.actionLabel = undefined;
    this.hintText = undefined;
    this.nameTags.clear();
    this.tagAvatars.clear();
    this.emotes.clear();
    this.emoteMenu = null;
    this.rolesKey = '';

    const L = (this.L = computeLayout(this.scale.width, this.scale.height, isTouchDevice()));
    this.buildTopBar(L.topBar);
    const g = this.add.graphics();
    pixelPanel(g, L.tickets.x, L.tickets.y, L.tickets.w, L.tickets.h, 0x4a3628);
    this.rolesText = txt(this, L.kitchen.x + 6, L.kitchen.y + 4, '', 13, {
      color: '#fff4dc',
      backgroundColor: '#2b1d14aa',
      padding: { x: 4, y: 2 },
    }).setDepth(5);
    this.cajaHint = txt(this, L.W / 2, L.kitchen.y + 4, '¡Clientes esperando! Ve al pase rojo y pulsa acción para tomar nota', 14, {
      color: '#2b1d14',
      backgroundColor: '#ffc93c',
      padding: { x: 6, y: 3 },
      align: 'center',
      wordWrap: { width: Math.min(L.W - 20, 420) },
    })
      .setOrigin(0.5, 0)
      .setDepth(6)
      .setVisible(false);

    this.perksKey = '';
    this.perksText = txt(this, L.kitchen.x + 6, L.kitchen.y + 4 + this.rolesText.height + 2, '', 12, {
      color: '#ffc93c',
      backgroundColor: '#2b1d14aa',
      padding: { x: 4, y: 2 },
    })
      .setDepth(5)
      .setVisible(false);
    // Pausa: en el móvil, arriba a la izquierda de los controles; en el PC, abajo a la derecha de la cocina.
    const pauseBtn = this.add
      .image(L.controls ? L.controls.x + 22 : L.kitchen.x + L.kitchen.w - 48, L.controls ? L.controls.y + 20 : L.kitchen.y + L.kitchen.h - 14, 'icon_pause')
      .setScale(L.controls ? 3 : 2)
      .setDepth(30)
      .setData('ui', true)
      .setInteractive({ useHandCursor: true });
    pauseBtn.on('pointerdown', () => this.onEscape());
    // Los espectadores no pausan ni hacen gestos: solo el altavoz, a la izquierda de su barra.
    if (net.spectator) {
      pauseBtn.destroy();
      if (L.controls) addSoundToggle(this, L.controls.x + 22, L.controls.y + 20, 3, 30).setData('ui', true);
      else addSoundToggle(this, L.kitchen.x + L.kitchen.w - 18, L.kitchen.y + L.kitchen.h - 14, 2, 30);
    }
    // Altavoz: en el móvil, entre el joystick y el botón; en el PC, abajo a la derecha de la cocina.
    else if (L.controls) {
      // En horizontal los controles tapan la cocina: los iconos van en columna, bajo la pausa.
      const [sx, sy, cx2, cy2] = L.portrait
        ? [L.controls.x + L.controls.w / 2 + 24, L.controls.y + 20, L.controls.x + L.controls.w / 2 - 24, L.controls.y + 20]
        : [L.controls.x + 22, L.controls.y + 100, L.controls.x + 22, L.controls.y + 60];
      addSoundToggle(this, sx, sy, 3, 30).setData('ui', true);
      const chat = this.add
        .image(cx2, cy2, 'icon_chat')
        .setScale(3)
        .setDepth(30)
        .setData('ui', true)
        .setInteractive({ useHandCursor: true });
      chat.on('pointerdown', () => this.toggleEmoteMenu());
    }
    else addSoundToggle(this, L.kitchen.x + L.kitchen.w - 18, L.kitchen.y + L.kitchen.h - 14, 2, 30);
    this.shownStreak = -1;
    this.streakText = txt(this, L.kitchen.x + 6, L.kitchen.y + L.kitchen.h - 6, '', 15, {
      color: '#fff4dc',
      backgroundColor: '#c0392bdd',
      padding: { x: 5, y: 2 },
    })
      .setOrigin(0, 1)
      .setDepth(7)
      .setVisible(false);
    this.incidentText = txt(this, L.kitchen.x + L.kitchen.w / 2, L.kitchen.y + L.kitchen.h - 6, '', 14, {
      color: '#2b1d14',
      backgroundColor: '#ffc93c',
      padding: { x: 6, y: 3 },
    })
      .setOrigin(0.5, 1)
      .setDepth(7)
      .setVisible(false);
    this.levelText = txt(this, L.kitchen.x + L.kitchen.w - 6, L.kitchen.y + 4, '', 13, {
      color: '#ffc93c',
      backgroundColor: '#2b1d14aa',
      padding: { x: 4, y: 2 },
    })
      .setOrigin(1, 0)
      .setDepth(5);

    // ?captura (capturas para las tiendas): el espectador ve la cocina como un jugador, con los controles dibujados.
    const capture = net.spectator && new URLSearchParams(location.search).has('captura');
    if (net.spectator && !capture) this.buildSpectatorBar(L);
    else if (L.controls) this.buildControls(L.controls, L.portrait);
    else {
      this.hintText = txt(this, L.W / 2, L.H - 4, '', 14, { color: '#fff4dcaa' }).setOrigin(0.5, 1);
    }
    if (this.tutorial) this.buildTutorial();
    if (net.paused) this.buildPause();
  }

  // ---------------------------------------------------------------- pausa

  private onEscape(): void {
    if (this.kitchen.sim.ended) return;
    if (!net.paused) {
      audio.sfx('click');
      net.pause(true);
    } else if (this.pauseMode === 'config') {
      this.pauseMode = 'menu';
      this.build();
    } else net.pause(false);
  }

  /** El servidor ha pausado o reanudado (lo pida quien lo pida). */
  private syncPause(): void {
    const paused = net.paused;
    if (paused === this.shownPaused) {
      if (paused) this.build(); // por si cambia quién la pausó
      return;
    }
    this.shownPaused = paused;
    this.pauseMode = 'menu';
    audio.music(paused ? 'menu' : 'kitchen');
    if (!paused) audio.sfx('start');
    this.build();
  }

  private buildPause(): void {
    const { W, H } = this.L;
    const depth = 100;
    // Fondo oscuro que se traga los toques.
    this.add.rectangle(0, 0, W, H, 0x1a110b, 0.72).setOrigin(0).setDepth(depth).setInteractive().setData('ui', true);
    const s = clamp(Math.min(W / 480, H / 760), 0.75, 1.25);
    const boxW = Math.min(W - 32, 380);
    const solo = net.info?.modo === 1;
    const g = this.add.graphics().setDepth(depth);
    const btn = (y: number, label: string, color: number, onPress: () => void, w = boxW - 40) =>
      new Button(this, W / 2, y, { w, h: 50 * s, color, label, fontSize: 18 * s, onPress }).setDepth(depth + 1);

    if (this.pauseMode === 'menu') {
      const desk = !this.L.controls;
      const boxH = (solo ? 270 : 296) * s + (desk ? 22 * s : 0);
      let y = H / 2 - boxH / 2;
      pixelPanel(g, W / 2 - boxW / 2, y, boxW, boxH);
      y += 18 * s;
      txt(this, W / 2, y, 'Pausa', 32 * s, { color: '#ff8a3d', stroke: '#2b1d14', strokeThickness: 6 }).setOrigin(0.5, 0).setDepth(depth + 1);
      y += 44 * s;
      if (!solo) {
        txt(this, W / 2, y, `Pausada por ${net.info?.paused} · para todos`, 13 * s, { color: '#6b5a4a' }).setOrigin(0.5, 0).setDepth(depth + 1);
        y += 26 * s;
      }
      y += 34 * s;
      btn(y, 'Reanudar', COLORS.green, () => net.pause(false));
      y += 62 * s;
      btn(y, 'Configuración', COLORS.blue, () => {
        this.pauseMode = 'config';
        this.build();
      });
      y += 62 * s;
      btn(y, 'Salir al menú principal', COLORS.orange, () => this.kitchen.quitToMenu());
      if (desk) txt(this, W / 2, y + 36 * s, 'Esc para reanudar', 12 * s, { color: '#6b5a4a' }).setOrigin(0.5, 0).setDepth(depth + 1);
      return;
    }

    // Configuración: sonido, volumen y pantalla completa
    const fullscreen = this.scale.fullscreen.available;
    const boxH = (fullscreen ? 400 : 330) * s + 124 * s;
    let y = H / 2 - boxH / 2;
    pixelPanel(g, W / 2 - boxW / 2, y, boxW, boxH);
    y += 16 * s;
    txt(this, W / 2, y, 'Configuración', 26 * s, { color: '#4fa3e0', stroke: '#2b1d14', strokeThickness: 5 }).setOrigin(0.5, 0).setDepth(depth + 1);
    y += 44 * s;

    txt(this, W / 2, y, 'Sonido', 15 * s).setOrigin(0.5, 0).setDepth(depth + 1);
    y += 34 * s;
    const opts: [SoundSetting, string][] = [['todo', 'Todo'], ['efectos', 'Efectos'], ['nada', 'Nada']];
    const ow = (boxW - 40 - 16) / 3;
    opts.forEach(([v, label], i) => {
      new Button(this, W / 2 + (i - 1) * (ow + 8), y, {
        w: ow,
        h: 40 * s,
        color: audio.setting === v ? COLORS.orange : 0x8a7a6a,
        label,
        fontSize: 15 * s,
        onPress: () => {
          audio.setSetting(v);
          this.build();
        },
      }).setDepth(depth + 1);
    });
    y += 46 * s;

    txt(this, W / 2, y, 'Volumen', 15 * s).setOrigin(0.5, 0).setDepth(depth + 1);
    y += 34 * s;
    const vol = Math.round(audio.volume * 100);
    txt(this, W / 2, y, `${vol} %`, 20 * s).setOrigin(0.5).setDepth(depth + 1);
    const step = (d: number) => {
      audio.setVolume(audio.volume + d);
      audio.sfx('click');
      this.build();
    };
    new Button(this, W / 2 - 90 * s, y, { w: 56 * s, h: 40 * s, color: COLORS.blue, label: '−', fontSize: 22 * s, onPress: () => step(-0.1) }).setDepth(depth + 1);
    new Button(this, W / 2 + 90 * s, y, { w: 56 * s, h: 40 * s, color: COLORS.blue, label: '+', fontSize: 22 * s, onPress: () => step(0.1) }).setDepth(depth + 1);
    y += 52 * s;

    if (fullscreen) {
      const on = this.scale.isFullscreen;
      btn(y, on ? 'Salir de pantalla completa' : 'Pantalla completa', 0x8d6e63, () => {
        try {
          this.scale.toggleFullscreen();
        } catch {
          // En algunos iframes (Discord) no se permite.
        }
        this.time.delayedCall(300, () => this.build());
      });
      y += 62 * s;
    }
    btn(y, `Estadísticas anónimas: ${telemetryOn() ? 'sí' : 'no'}`, telemetryOn() ? 0x6d8a3c : 0x8a7a6a, () => {
      setTelemetry(!telemetryOn());
      this.build();
    });
    y += 62 * s;
    btn(y, 'Repetir el tutorial', 0xd4a017, () => {
      markTutorial(false);
      this.startTutorial();
      this.pauseMode = 'menu';
      net.pause(false);
    });
    y += 62 * s;
    btn(y, 'Volver', COLORS.green, () => {
      this.pauseMode = 'menu';
      this.build();
    });
  }

  private buildTopBar(r: Rect): void {
    const g = this.add.graphics();
    g.fillStyle(COLORS.ink).fillRect(r.x, r.y, r.w, r.h);
    g.fillStyle(COLORS.orange).fillRect(r.x, r.y + r.h - 3, r.w, 3);
    const fs = clamp(r.h * 0.55, 16, 26);
    const iconScale = Math.max(2, Math.round(r.h / 14));
    const cell = r.w / 4;
    const mk = (i: number, icon: string) => {
      const cx = cell * i + cell / 2;
      this.add.image(cx - 8, r.h / 2 - 1, icon).setScale(iconScale).setOrigin(1, 0.5);
      return txt(this, cx - 2, r.h / 2 - 2, '', fs, { color: '#fff4dc' }).setOrigin(0, 0.5);
    };
    this.hud = { time: mk(0, 'icon_clock'), money: mk(1, 'icon_coin'), rep: mk(2, 'icon_star'), served: mk(3, 'icon_burger') };
  }

  // ---------------------------------------------------------------- tutorial

  private startTutorial(): void {
    const me = this.kitchen.localPlayer;
    if (!me) return;
    const sim = this.kitchen.sim;
    const steps = stepsFor(me.roles, sim.needsCaja && sim.players.size > 1);
    if (!steps.length) return;
    this.tutorial = { steps, i: 0 };
    this.build();
  }

  /** La primera vez que se juega (salvo en un concurso), el tutorial empieza solo. */
  private updateTutorial(): void {
    const sim = this.kitchen.sim;
    const me = this.kitchen.localPlayer;
    if (!this.tutorialChecked && me && net.snapshot) {
      this.tutorialChecked = true;
      if (!tutorialDone() && !sim.contest) this.startTutorial();
    }
    const tut = this.tutorial;
    if (!tut || !me || !this.tutorialUi) return;
    let changed = false;
    while (tut.i < tut.steps.length && tut.steps[tut.i].done(sim, me)) {
      track('tutorial', { paso: tut.steps[tut.i].id, n: tut.i + 1 });
      tut.i++;
      changed = true;
    }
    if (tut.i >= tut.steps.length) {
      this.finishTutorial(true);
      return;
    }
    if (changed) {
      audio.sfx('perk');
      this.build();
      return;
    }
    // La flecha rebota encima de la casilla de destino más cercana.
    const step = tut.steps[tut.i];
    const arrow = this.tutorialUi.arrow.clear();
    if (step.target && !net.paused) {
      let best: { x: number; y: number } | null = null;
      let bestD = Infinity;
      for (const row of sim.kitchen.tiles) {
        for (const t of row) {
          if (t.kind !== step.target.kind || (step.target.crate && t.crate !== step.target.crate)) continue;
          const d = Math.hypot(t.x + 0.5 - me.x, t.y + 0.5 - me.y);
          if (d < bestD) {
            bestD = d;
            best = { x: t.x, y: t.y };
          }
        }
      }
      if (best) {
        const at = this.kitchen.worldToScreen(best.x + 0.5, best.y);
        const bob = Math.sin(this.time.now / 160) * 5;
        const y = at.y - 6 + bob;
        arrow.fillStyle(0x2b1d14).fillTriangle(at.x - 13, y - 22, at.x + 13, y - 22, at.x, y + 2);
        arrow.fillStyle(0xffc93c).fillTriangle(at.x - 9, y - 20, at.x + 9, y - 20, at.x, y - 3);
      }
    }
  }

  private finishTutorial(completed: boolean): void {
    track('tutorial_fin', { completo: completed, pasos: this.tutorial?.i ?? 0 });
    this.tutorial = null;
    markTutorial(true);
    this.build();
    if (completed) {
      audio.sfx('levelUp');
      const L = this.L;
      this.popup(L.kitchen.x + L.kitchen.w / 2, L.kitchen.y + L.kitchen.h * 0.45, '¡Ya sabes lo básico! A cocinar', '#7ee081');
    }
  }

  private buildTutorial(): void {
    const tut = this.tutorial!;
    const L = this.L;
    const step = tut.steps[Math.min(tut.i, tut.steps.length - 1)];
    const w = Math.min(L.kitchen.w - 12, 520);
    const x0 = L.kitchen.x + (L.kitchen.w - w) / 2;
    const y0 = L.kitchen.y + 50;
    const text = txt(this, x0 + 12, y0 + 10, `Tutorial · paso ${tut.i + 1} de ${tut.steps.length}\n${step.text}`, 14, {
      wordWrap: { width: w - 110 },
      lineSpacing: 3,
    }).setDepth(41);
    const h = Math.max(text.height + 20, 56);
    const panel = this.add.graphics().setDepth(40);
    pixelPanel(panel, x0, y0, w, h, 0xfff0c8, 2);
    const skip = new Button(this, x0 + w - 50, y0 + h / 2, {
      w: 84,
      h: 34,
      color: 0x8a7a6a,
      label: 'Saltar',
      fontSize: 13,
      onPress: () => this.finishTutorial(false),
    }).setDepth(41);
    skip.setData('ui', true);
    const arrow = this.add.graphics().setDepth(39);
    this.tutorialUi = { text, panel, arrow, skip };
  }

  /** Cartel de un evento aleatorio (aviso o comienzo), en el centro de la cocina. */
  private incidentBanner(title: string, sub: string, color: string): void {
    const L = this.L;
    const cx = L.kitchen.x + L.kitchen.w / 2;
    const cy = L.kitchen.y + L.kitchen.h * 0.32;
    const t = txt(this, cx, cy, title, clamp(L.kitchen.w * 0.06, 22, 40), { color, stroke: '#2b1d14', strokeThickness: 7, align: 'center', wordWrap: { width: L.kitchen.w - 20 } })
      .setOrigin(0.5, 1)
      .setDepth(21);
    const d = txt(this, cx, cy + 4, sub, clamp(L.kitchen.w * 0.03, 15, 20), { color: '#fff4dc', stroke: '#2b1d14', strokeThickness: 5, align: 'center', wordWrap: { width: L.kitchen.w - 20 } })
      .setOrigin(0.5, 0)
      .setDepth(21);
    this.tweens.add({ targets: t, scale: { from: 0.5, to: 1 }, duration: 260, ease: 'Back.Out' });
    this.tweens.add({ targets: [t, d], alpha: 0, delay: 2400, duration: 400, onComplete: () => { t.destroy(); d.destroy(); } });
  }

  /** Cartel al empezar la ronda: nivel, objetivo y receta nueva si la hay. */
  private showBanner(): void {
    this.bannerShown = true;
    const sim = this.kitchen.sim;
    const L = this.L;
    const campaign = sim.day > 0 && !sim.contest;
    const versus = net.info?.juego === 'versus';
    const fresh = campaign || versus ? [] : newRecipesAt(sim.level).map((id) => getRecipe(id).name);
    const lines = versus
      ? [`Equipo ${TEAMS[net.me?.team === 1 ? 1 : 0].name}: servid antes que el rival`, 'Gana quien más dinero haga']
      : campaign
      ? [`${weekday(sim.day)} · unos ${sim.goal} clientes en ${formatDuration(sim.turnDuration)}`]
      : [`Servid ${sim.goal} pedidos en ${formatDuration(sim.turnDuration)}`];
    if (fresh.length) lines.push(`¡Receta nueva: ${fresh.join(', ')}!`);
    if (sim.night) lines.push('Turno de noche: poca luz y noctámbulos con mucha propina');
    if (campaign && net.info?.campana?.inspection?.next === sim.day) lines.push('¡Sorpresa! Hoy viene el inspector de sanidad: os pondrá nota');
    if (!campaign && !sim.contest && sim.level === 3) lines.push('¡Nuevo! Pedidos para llevar: se entregan en la ventanilla');
    if (!campaign && !sim.contest && sim.level === 4) lines.push('¡Nuevo! Manchas en el suelo: ponte delante y friega');
    if (!campaign && !sim.contest && !versus && sim.level === 6) lines.push('¡Nuevo! Las cajas se acaban: repón desde el almacén');
    if (!campaign && !sim.contest && !versus && sim.level === 7) lines.push('¡Nuevo! Mesas de 3 o 4: pagan cuando está toda la mesa');
    if (!campaign && !sim.contest && !versus && sim.level === 20) lines.push('Hoy viene El Glotón…');
    const cx = L.kitchen.x + L.kitchen.w / 2;
    const cy = L.kitchen.y + L.kitchen.h * 0.4;
    const title = txt(this, cx, cy, sim.contest ? 'CONCURSO' : versus ? 'VERSUS' : campaign ? `DÍA ${sim.day}` : `NIVEL ${sim.level}`, clamp(L.kitchen.w * 0.09, 30, 56), {
      color: '#ff8a3d',
      stroke: '#2b1d14',
      strokeThickness: 8,
    }).setOrigin(0.5, 1);
    const sub = txt(this, cx, cy + 6, lines.join('\n'), clamp(L.kitchen.w * 0.035, 15, 22), {
      color: '#fff4dc',
      stroke: '#2b1d14',
      strokeThickness: 5,
      align: 'center',
      wordWrap: { width: L.kitchen.w - 20 },
    }).setOrigin(0.5, 0);
    for (const t of [title, sub]) t.setDepth(20);
    audio.sfx('start');
    this.tweens.add({ targets: title, scale: { from: 0.4, to: 1 }, duration: 350, ease: 'Back.Out' });
    this.tweens.add({ targets: [title, sub], alpha: 0, delay: 3200, duration: 500, onComplete: () => { title.destroy(); sub.destroy(); } });
  }

  /** Espectador: en vez de joystick, tres botones para animar (cada uno con su espera). */
  private buildSpectatorBar(L: ScreenLayout): void {
    const area = L.controls ?? { x: 0, y: L.H - 70, w: L.W, h: 70 };
    const g = this.add.graphics();
    g.fillStyle(0x2b1d14, 0.75).fillRect(area.x, area.y, area.w, area.h);
    const s = clamp(Math.min(L.W / 480, L.H / 760), 0.7, 1.3);
    txt(this, L.W / 2, area.y + 8, `Estás mirando${net.info?.espectadores?.length ? ` (${net.info.espectadores.length} mirando)` : ''}`, 14 * s, { color: '#fff4dc' }).setOrigin(0.5, 0);
    const opts: [string, string, number, number][] = [
      ['propina', 'Propina +5', COLORS.green, CHEER_COOLDOWN.propina],
      ['aplauso', 'Aplauso', COLORS.blue, CHEER_COOLDOWN.aplauso],
      ['prisa', 'Cliente con prisa', COLORS.red, CHEER_COOLDOWN.prisa],
    ];
    const bw = Math.min((area.w - 40) / 3, 170);
    const by = area.y + Math.min(area.h * 0.55, 60 * s);
    opts.forEach(([kind, label, color, wait], i) => {
      const x = L.W / 2 + (i - 1) * (bw + 10);
      const left = Math.max(0, Math.ceil(((this.cheerAt[kind] ?? 0) - this.time.now) / 1000));
      new Button(this, x, by, {
        w: bw,
        h: 44 * s,
        color: left ? 0x6b5a4a : color,
        label: left ? `${label} (${left})` : label,
        fontSize: 14 * s,
        onPress: () => {
          if ((this.cheerAt[kind] ?? 0) > this.time.now) return;
          this.cheerAt[kind] = this.time.now + wait * 1000;
          net.cheer(kind);
          this.build();
          // Volver a dibujar cuando se acabe la espera.
          this.time.delayedCall(wait * 1000 + 50, () => this.build());
        },
      }).setData('ui', true);
    });
    new Button(this, L.W - 70, area.y + 18, { w: 120, h: 28, color: COLORS.orange, label: 'Dejar de mirar', fontSize: 13, onPress: () => this.kitchen.quitToMenu() }).setData('ui', true);
  }

  /**
   * Controles táctiles al estilo de los juegos de acción del móvil: el joystick aparece donde pones el pulgar
   * en la mitad izquierda (y se mueve contigo si te pasas), y toda la mitad derecha es el botón de acción.
   */
  private buildControls(c: Rect, portrait: boolean): void {
    if (portrait) {
      const g = this.add.graphics();
      g.fillStyle(0x2b1d14, 0.6).fillRect(c.x, c.y, c.w, c.h);
    }
    const r = Math.round(clamp(Math.min(c.h * 0.36, c.w * 0.2), 44, 80));
    // En horizontal, algo más a la derecha para dejar sitio a los iconos de la izquierda.
    const cx = c.x + r + (portrait ? 28 : 70);
    const cy = c.y + c.h / 2;
    const base = this.add.graphics();
    base.fillStyle(0x000000, 0.35).fillCircle(0, 4, r);
    base.fillStyle(0xfff4dc, 0.25).fillCircle(0, 0, r);
    base.lineStyle(4, 0x2b1d14, 0.8).strokeCircle(0, 0, r);
    base.setPosition(cx, cy).setAlpha(0.55);
    const knob = this.add.graphics();
    this.drawKnob(knob, r);
    knob.setPosition(cx, cy).setAlpha(0.55);
    this.stick = { base, knob, cx, cy, r, homeX: cx, homeY: cy };

    const br = Math.round(r * 1.05);
    const bx = c.x + c.w - br - 28;
    const btn = this.add.container(bx, cy);
    const bg = this.add.graphics();
    bg.fillStyle(0x000000, 0.35).fillCircle(0, 5, br);
    bg.fillStyle(COLORS.orange).fillCircle(0, 0, br);
    bg.fillStyle(0xffffff, 0.3).fillCircle(-br * 0.25, -br * 0.3, br * 0.35);
    bg.lineStyle(4, 0x2b1d14).strokeCircle(0, 0, br);
    btn.add(bg);
    this.actionLabel = txt(this, bx, cy, '', clamp(br * 0.36, 14, 26), {
      color: '#ffffff',
      stroke: '#2b1d14',
      strokeThickness: 4,
    }).setOrigin(0.5);
    this.actionBtn = btn;
  }

  private drawKnob(g: Phaser.GameObjects.Graphics, r: number): void {
    const kr = r * 0.45;
    g.clear();
    g.fillStyle(0x000000, 0.3).fillCircle(0, 4, kr);
    g.fillStyle(0xfff4dc).fillCircle(0, 0, kr);
    g.lineStyle(4, 0x2b1d14).strokeCircle(0, 0, kr);
  }

  // ---------------------------------------------------------------- joystick

  /** Zona de los controles: la de abajo en vertical; en horizontal, todo lo que hay bajo las comandas. */
  private controlZone(): Rect | null {
    const c = this.L.controls;
    if (!c) return null;
    if (this.L.portrait) return c;
    const top = this.L.tickets.y + this.L.tickets.h;
    return { x: 0, y: top, w: this.L.W, h: this.L.H - top };
  }

  private onPointerDown(p: Phaser.Input.Pointer): void {
    const s = this.stick;
    const z = this.controlZone();
    if (!s || !z || p.y < z.y || net.paused) return;
    // Si se toca un botón o icono del HUD (pausa, gestos, sonido, tutorial…), no es el joystick ni la acción.
    if (this.input.hitTestPointer(p).length) return;
    if (p.x > z.x + z.w / 2) {
      // Mitad derecha: acción.
      this.kitchen.interact();
      if (this.actionBtn) this.tweens.add({ targets: [this.actionBtn, this.actionLabel], scale: { from: 0.88, to: 1 }, duration: 120 });
      return;
    }
    if (this.stickPointer !== null) return;
    // Mitad izquierda: el joystick aparece bajo el pulgar.
    this.stickPointer = p.id;
    s.cx = clamp(p.x, z.x + s.r, z.x + z.w / 2 - s.r * 0.5);
    s.cy = clamp(p.y, z.y + s.r, z.y + z.h - s.r);
    s.base.setPosition(s.cx, s.cy).setAlpha(1);
    s.knob.setPosition(s.cx, s.cy).setAlpha(1);
    this.onPointerMove(p);
  }

  private onPointerMove(p: Phaser.Input.Pointer): void {
    const s = this.stick;
    if (!s || p.id !== this.stickPointer) return;
    let dx = p.x - s.cx;
    let dy = p.y - s.cy;
    const len = Math.hypot(dx, dy);
    if (len > s.r) {
      // Si el pulgar se pasa del borde, la base le sigue (no hay que volver al centro).
      const over = len - s.r;
      s.cx += (dx / len) * over;
      s.cy += (dy / len) * over;
      s.base.setPosition(s.cx, s.cy);
      dx = (dx / len) * s.r;
      dy = (dy / len) * s.r;
    }
    s.knob.setPosition(s.cx + dx, s.cy + dy);
    // Zona muerta pequeña para no andar sin querer.
    const mag = Math.min(1, len / s.r);
    this.kitchen.touch.x = mag < 0.2 ? 0 : dx / s.r;
    this.kitchen.touch.y = mag < 0.2 ? 0 : dy / s.r;
  }

  private onPointerUp(p: Phaser.Input.Pointer): void {
    const s = this.stick;
    if (!s || p.id !== this.stickPointer) return;
    this.stickPointer = null;
    // Vuelve a su sitio, medio transparente.
    s.cx = s.homeX;
    s.cy = s.homeY;
    s.base.setPosition(s.cx, s.cy).setAlpha(0.55);
    s.knob.setPosition(s.cx, s.cy).setAlpha(0.55);
    this.kitchen.touch.x = this.kitchen.touch.y = 0;
  }

  // ---------------------------------------------------------------- nombres

  private syncNameTags(): void {
    const players = this.kitchen.sim.players;
    for (const [id, tag] of this.nameTags) {
      if (players.has(id)) continue;
      tag.destroy();
      this.nameTags.delete(id);
      this.tagAvatars.get(id)?.destroy();
      this.tagAvatars.delete(id);
    }
    // Con una sola persona no hace falta etiqueta.
    const show = players.size > 1;
    for (const p of players.values()) {
      let tag = this.nameTags.get(p.id);
      if (!tag) {
        tag = txt(this, 0, 0, p.name, 12, {
          color: '#ffffff',
          backgroundColor: CHEF_COLORS[p.color % CHEF_COLORS.length][1],
          padding: { x: 3, y: 1 },
        }).setOrigin(0.5, 1);
        this.nameTags.set(p.id, tag);
        const avatar = addAvatar(this, p, 0, 0, 14);
        if (avatar) this.tagAvatars.set(p.id, avatar);
      }
      const avatar = this.tagAvatars.get(p.id);
      if (tag.text !== p.name) tag.setText(p.name);
      const pos = this.kitchen.renderedPosition(p.id);
      if (!pos || !show) {
        tag.setVisible(false);
        avatar?.setVisible(false);
        continue;
      }
      const at = this.kitchen.worldToScreen(pos.x, pos.y - 1.45);
      // Por debajo de las comandas y de los controles, nunca encima.
      const hidden = at.y < this.L.kitchen.y + 4 || (this.L.controls?.y ?? Infinity) < at.y;
      const shift = avatar ? 9 : 0;
      tag.setPosition(Math.round(at.x + shift), Math.round(at.y)).setVisible(!hidden);
      avatar?.setPosition(Math.round(at.x + shift - tag.width / 2 - 9), Math.round(at.y - tag.height / 2)).setVisible(!hidden);
    }
  }

  // ---------------------------------------------------------------- comandas

  private syncTickets(orders: Order[]): void {
    const L = this.L;
    const pad = 6;
    const inner: Rect = { x: L.tickets.x + 8, y: L.tickets.y + 7, w: L.tickets.w - 16, h: L.tickets.h - 16 };
    const n = this.kitchen.sim.slots.length;
    const w = Math.min((inner.w - pad * (n - 1)) / n, 150);

    for (const [id, view] of this.tickets) {
      if (!orders.some((o) => o.id === id)) {
        this.tickets.delete(id);
        this.tweens.add({ targets: view.container, alpha: 0, y: view.container.y - 12, duration: 200, onComplete: () => view.container.destroy() });
      }
    }
    // Ordenadas por hueco, igual que los clientes en la calle.
    const sorted = [...orders].sort((a, b) => (a.slot < 0 ? 99 : a.slot) - (b.slot < 0 ? 99 : b.slot));
    sorted.forEach((order, i) => {
      const x = Math.round(inner.x + i * (w + pad));
      let view = this.tickets.get(order.id);
      if (view && view.sig !== `${order.recipeId}:${order.queue?.length ?? 0}`) {
        view.container.destroy();
        this.tickets.delete(order.id);
        view = this.createTicket(order, w, inner.h);
        view.container.setPosition(x, inner.y);
        this.tickets.set(order.id, view);
      }
      if (!view) {
        view = this.createTicket(order, w, inner.h);
        view.container.setPosition(x, inner.y - 10).setAlpha(0);
        this.tweens.add({ targets: view.container, alpha: 1, y: inner.y, duration: 220 });
        this.tickets.set(order.id, view);
      } else if (view.container.x !== x && !this.tweens.isTweening(view.container)) {
        this.tweens.add({ targets: view.container, x, duration: 200 });
      }
      for (const [part, v] of Object.entries(view.parts)) {
        const done = order.done[part as OrderPart];
        v.art.setAlpha(done ? 0.3 : 1);
        v.check.setVisible(done);
      }
      const ratio = Math.max(0, order.patience / order.maxPatience);
      const color = ratio > 0.5 ? COLORS.green : ratio > 0.25 ? 0xffa726 : COLORS.red;
      // Las comandas a punto de perderse tiemblan.
      view.container.angle = ratio < 0.2 ? Math.sin(this.time.now / 40) * 2 : 0;
      view.bar.clear().fillStyle(COLORS.ink).fillRect(4, view.h - 10, view.w - 8, 7).fillStyle(color).fillRect(6, view.h - 8, Math.max(2, (view.w - 12) * ratio), 3);
    });
  }

  private createTicket(order: Order, w: number, h: number): TicketView {
    const recipe = getRecipe(order.recipeId);
    const layers = orderLayers(order);
    const container = this.add.container(0, 0);
    const g = this.add.graphics();
    pixelPanel(g, 0, 0, w, h, COLORS.panel, 2);
    // Crítico (dorado) y cumpleaños (rosa) se distinguen en la comanda.
    const head =
      order.special === 'gloton' ? 0x8e2a2a : order.group ? 0x2f74b0 : order.special === 'critico' ? 0xd4a017 : order.special === 'cumple' ? 0xf28ac0 : order.takeaway ? 0x16a085 : order.mood === 'noctambulo' ? 0x34495e : order.mood === 'prisa' ? COLORS.red : order.note ? 0x8e44ad : COLORS.orange;
    g.fillStyle(head).fillRect(4, 2, w - 8, 15);
    container.add(g);
    // Mismo número que el bocadillo del cliente en la calle.
    g.fillStyle(0xffffff).fillRect(4, 2, 12, 15);
    container.add(this.add.image(order.takeaway ? 5 : 7, order.takeaway ? 3 : 4, order.takeaway ? 'icon_bag' : `digit_${order.slot + 1}`).setOrigin(0).setScale(order.takeaway ? 1.5 : 2));
    // Cómo la quiere: «La Chispa · sin queso»; y quién es: con prisa, niño, habitual.
    const base = order.note ? `${recipe.name} · ${order.note}` : recipe.name;
    const label =
      order.special === 'gloton'
        ? `El Glotón · quedan ${(order.queue?.length ?? 0) + 1} · ${base}`
        : order.group
          ? `Mesa de ${order.groupSize} · ${base}`
          : order.special === 'critico'
        ? `Crítico ×3 · ${base}`
        : order.special === 'cumple'
          ? `Cumple ×3 · ${base}`
          : order.takeaway
            ? `Para llevar · ${base}`
            : order.mood === 'noctambulo'
              ? `Noctámbulo · ${base}`
          : order.mood === 'prisa'
            ? `¡Prisa! · ${base}`
            : order.mood === 'habitual'
              ? `Habitual · ${base}`
              : order.mood === 'nino'
                ? `Niño · ${base}`
                : base;
    const name = txt(this, w / 2 + 8, 9, label, 12, { color: '#ffffff' }).setOrigin(0.5);
    if (name.width > w - 26) name.setScale((w - 26) / name.width);
    container.add(name);

    // Hamburguesa y acompañamientos en pixel art a escala entera (se ven las capas en orden).
    const areaTop = 20;
    const areaH = h - areaTop - 13;
    const burgerH = stackPixelHeight(layers);
    const sides = (order.fries ? 1 : 0) + (order.drink ? 1 : 0);
    const columns = 1 + (sides > 0 ? 1 : 0);
    const scale = Math.max(1, Math.floor(Math.min(areaH / burgerH, (w - 10) / (12 * columns + 2))));
    const colW = (w - 4) / columns;
    const parts: TicketView['parts'] = {};
    const check = (x: number, y: number) => {
      const t = txt(this, x, y, '✓', 16, { color: '#2e8a34', stroke: '#ffffff', strokeThickness: 3 }).setOrigin(0.5).setVisible(false);
      container.add(t);
      return t;
    };

    const burger = this.add.container(2 + colW / 2, areaTop + (areaH + burgerH * scale) / 2).setScale(scale);
    fillStack(burger, layers);
    container.add(burger);
    parts.burger = { art: burger, check: check(burger.x, areaTop + areaH / 2) };

    // Patatas y bebida, una encima de otra en la segunda columna.
    const sideKeys: [OrderPart, string][] = [];
    if (order.fries) sideKeys.push(['fries', 'side_fritas']);
    if (order.drink) sideKeys.push(['drink', drinkKey(order.drink)]);
    const sideScale = Math.max(1, Math.floor(Math.min(scale, areaH / (11 * sideKeys.length))));
    sideKeys.forEach(([part, key], i) => {
      const cy = areaTop + (areaH / sideKeys.length) * (i + 0.5);
      const art = this.add.image(2 + colW * 1.5, cy, key).setScale(sideScale);
      container.add(art);
      parts[part] = { art, check: check(art.x, cy) };
    });

    const bar = this.add.graphics();
    container.add(bar);
    return { container, bar, parts, w, h, sig: `${order.recipeId}:${order.queue?.length ?? 0}` };
  }

  // ---------------------------------------------------------------- avisos

  private onSimEvent(ev: SimEvent): void {
    switch (ev.type) {
      case 'cheer': {
        const L = this.L;
        const msg = ev.kind === 'propina' ? `¡${ev.name} os da una propina! +5` : ev.kind === 'aplauso' ? `¡${ev.name} aplaude! +2 de reputación` : `¡${ev.name} os manda un cliente con prisa!`;
        this.popup(L.kitchen.x + L.kitchen.w / 2, L.kitchen.y + 40, msg, ev.kind === 'prisa' ? '#ff8a73' : '#ffc93c');
        audio.sfx(ev.kind === 'prisa' ? 'alarm' : 'coin');
        break;
      }
      case 'stolen': {
        const at = this.kitchen.worldToScreen(...this.kitchen.slotPos(ev.slot));
        this.popup(at.x, at.y, '¡Se lo lleva el otro equipo!', '#ff8a73');
        audio.sfx('lost');
        break;
      }
      case 'group': {
        const at = this.kitchen.worldToScreen(...this.kitchen.slotPos(ev.slot));
        if (ev.ok) {
          this.popup(at.x, at.y - 20, `¡Mesa de ${ev.size} servida! +${ev.money}`, '#ffc93c');
          audio.sfx('coin');
        } else this.popup(at.x, at.y - 20, `La mesa de ${ev.size} se va sin pagar`, '#ff6b5b');
        break;
      }
      case 'restock': {
        const at = this.kitchen.worldToScreen(ev.x + 0.5, ev.y);
        this.popup(at.x, at.y, `+${ev.n}`, '#7dff8a');
        break;
      }
      case 'boss': {
        const L = this.L;
        if (ev.phase === 'start') this.incidentBanner('¡Llega El Glotón!', 'Cinco hamburguesas distintas, una detrás de otra. Paga como diez.', '#e5483a');
        else this.popup(L.kitchen.x + L.kitchen.w / 2, L.kitchen.y + L.kitchen.h * 0.45, ev.ok ? '¡El Glotón está satisfecho! +10 de reputación' : 'El Glotón se va con hambre…', ev.ok ? '#ffc93c' : '#ff6b5b');
        break;
      }
      case 'served': {
        const at = this.kitchen.worldToScreen(...this.kitchen.slotPos(ev.slot));
        if (ev.group) {
          this.popup(at.x, at.y, 'A la cuenta de la mesa', '#9cc8f0');
          break;
        }
        this.popup(at.x, at.y, `+${ev.earned}`, '#7dff8a');
        if (ev.perfect) this.popup(at.x, at.y + 22, `¡Perfecto! +${ev.tip}`, '#ffc93c', 150);
        if (ev.bonus) this.popup(at.x, at.y + 44, `Racha ×${streakMult(ev.streak)} +${ev.bonus}`, '#ff9f43', 300);
        break;
      }
      case 'streak': {
        const L = this.L;
        if (ev.broken) {
          this.popup(L.kitchen.x + L.kitchen.w / 2, L.kitchen.y + L.kitchen.h * 0.55, `¡Racha rota! (${ev.n} seguidos)`, '#ff6b5b');
          audio.sfx('denied');
        } else {
          this.popup(L.kitchen.x + L.kitchen.w / 2, L.kitchen.y + L.kitchen.h * 0.55, `¡Racha de ${ev.n}! Extra ×${ev.mult}`, '#ff9f43');
          audio.sfx('streak', ev.mult);
        }
        break;
      }
      case 'wrong': {
        const at = this.kitchen.worldToScreen(ev.x + 0.5, ev.y);
        this.popup(at.x, at.y, ev.penalty ? `¡Receta incorrecta! -${ev.penalty}` : '¡Incorrecta! (disculpado)', '#ff6b5b');
        break;
      }
      case 'lost': {
        const at = this.kitchen.worldToScreen(...this.kitchen.slotPos(ev.slot));
        this.popup(at.x, at.y, `¡Se ha ido! -${ev.penalty}★`, '#ff6b5b');
        break;
      }
      case 'trash': {
        const at = this.kitchen.worldToScreen(ev.x + 0.5, ev.y);
        this.popup(at.x, at.y, `-${ev.cost}`, '#ffb36b');
        break;
      }
      case 'burnt': {
        const at = this.kitchen.worldToScreen(ev.x + 0.5, ev.y);
        this.popup(at.x, at.y, `¡${ev.what === 'carne' ? 'Carne quemada' : 'Patatas quemadas'}!${ev.cost ? ` -${ev.cost}` : ''}`, '#ff6b5b');
        break;
      }
      case 'cooked':
      case 'filled': {
        const at = this.kitchen.worldToScreen(ev.x + 0.5, ev.y);
        this.popup(at.x, at.y, '¡Listo!', '#ffffff');
        break;
      }
      case 'taken': {
        const at = this.kitchen.worldToScreen(...this.kitchen.slotPos(ev.slot));
        this.popup(at.x, at.y, '¡Nota tomada!', '#ffffff');
        break;
      }
      case 'incident': {
        const def = INCIDENTS[ev.kind];
        if (ev.phase === 'soon') {
          audio.sfx('alarm');
          this.incidentBanner(`¡Atención! ${def.name}`, 'En unos segundos…', '#ffc93c');
        } else if (ev.phase === 'start') {
          this.incidentBanner(def.name, def.description, '#ff8a3d');
        } else {
          const L = this.L;
          const msg =
            ev.kind === 'inspeccion'
              ? ev.ok
                ? `¡Inspección superada! +${ev.bonus} y +5 de reputación`
                : 'Inspección con fallos: sin premio'
              : ev.kind === 'averia'
                ? ev.ok
                  ? '¡Freidora arreglada!'
                  : 'Ha venido el técnico: freidora arreglada'
                : `Fin: ${def.name.toLowerCase()}`;
          this.popup(L.kitchen.x + L.kitchen.w / 2, L.kitchen.y + L.kitchen.h * 0.5, msg, ev.ok === false ? '#ff6b5b' : '#7ee081');
          if (ev.ok) audio.sfx('coin');
        }
        break;
      }
      case 'repair': {
        const at = this.kitchen.worldToScreen(ev.x + 0.5, ev.y);
        this.popup(at.x, at.y, ev.left ? `¡Arreglando! Faltan ${ev.left}` : '¡Arreglada!', '#ffffff');
        audio.sfx(ev.left ? 'drop' : 'cooked');
        break;
      }
      case 'blocked':
        if (ev.playerId === net.id) {
          const me = this.kitchen.localPlayer;
          const at = me ? this.kitchen.worldToScreen(me.x, me.y - 1.2) : { x: this.L.W / 2, y: this.L.H / 2 };
          this.popup(at.x, at.y, '¡Apagón! Las bebidas no funcionan', '#ff6b5b');
          audio.sfx('denied');
        }
        break;
      case 'empty':
        if (ev.playerId === net.id) {
          const me = this.kitchen.localPlayer;
          const at = me ? this.kitchen.worldToScreen(me.x, me.y - 1.2) : { x: this.L.W / 2, y: this.L.H / 2 };
          if (ev.item === 'almacen') {
            this.popup(at.x, at.y, 'En la campaña, la despensa se compra por la mañana', '#ffc93c');
            break;
          }
          const name = ev.item === 'refresco' ? 'refresco' : (getStock(CRATE_STOCK[ev.item] ?? ev.item)?.name.toLowerCase() ?? ev.item);
          this.popup(at.x, at.y, `¡No queda ${name}!`, '#ff6b5b');
          audio.sfx('denied');
        }
        break;
      case 'denied':
        if (ev.playerId === net.id) {
          const me = this.kitchen.localPlayer;
          const at = me ? this.kitchen.worldToScreen(me.x, me.y - 1.2) : { x: this.L.W / 2, y: this.L.H / 2 };
          this.popup(at.x, at.y, `Eso es de ${ROLE_NAMES[ev.role]}`, '#ffb36b');
        }
        break;
      case 'given':
        if (ev.to === net.id || ev.from === net.id) {
          const me = this.kitchen.localPlayer;
          const at = me ? this.kitchen.worldToScreen(me.x, me.y - 1.2) : { x: this.L.W / 2, y: this.L.H / 2 };
          this.popup(at.x, at.y, ev.to === net.id ? '¡Te lo han pasado!' : '¡Pasado!', '#ffffff');
        }
        break;
      case 'part': {
        const at = this.kitchen.worldToScreen(...this.kitchen.slotPos(ev.slot));
        const label = ev.part === 'burger' ? 'Hamburguesa' : ev.part === 'fries' ? 'Patatas' : 'Bebida';
        this.popup(at.x, at.y + 20, `${label} ✓`, '#ffffff');
        break;
      }
    }
  }

  // ---------------------------------------------------------------- gestos

  private showEmote({ id, emote }: EmoteMessage): void {
    const label = EMOTES[emote];
    if (!label) return;
    audio.sfx('emote', emote);
    this.emotes.get(id)?.text.destroy();
    const colors = ['#ffffff', '#ffb36b', '#7ee081', '#ffc93c', '#9fd3ff'];
    const text = txt(this, 0, 0, label, 16, {
      color: '#2b1d14',
      backgroundColor: colors[emote % colors.length],
      padding: { x: 6, y: 3 },
    })
      .setOrigin(0.5, 1)
      .setDepth(25);
    this.tweens.add({ targets: text, scale: { from: 0.4, to: 1 }, duration: 180, ease: 'Back.Out' });
    this.emotes.set(id, { text, until: this.time.now + 2200 });
  }

  private syncEmotes(): void {
    for (const [id, e] of this.emotes) {
      const pos = this.kitchen.renderedPosition(id);
      if (!pos || this.time.now > e.until) {
        e.text.destroy();
        this.emotes.delete(id);
        continue;
      }
      // Justo encima de la cabeza (por debajo del nombre, si lo hay).
      const at = this.kitchen.worldToScreen(pos.x, pos.y - 0.8);
      e.text.setPosition(Math.round(at.x), Math.round(at.y - 2));
      e.text.setAlpha(Math.min(1, (e.until - this.time.now) / 300));
    }
  }

  /** Móvil: los cuatro gestos encima de los controles. */
  private toggleEmoteMenu(): void {
    if (this.emoteMenu) {
      this.emoteMenu.destroy();
      this.emoteMenu = null;
      return;
    }
    const c = this.L.controls!;
    const menu = this.add.container(0, 0).setDepth(40);
    const n = EMOTES.length;
    const w = Math.min(92, (c.w - 12 - 6 * (n - 1)) / n);
    EMOTES.forEach((label, i) => {
      const x = c.x + c.w / 2 + (i - (n - 1) / 2) * (w + 6);
      const y = c.y - 24;
      const g = this.add.graphics();
      pixelPanel(g, x - w / 2, y - 18, w, 36, COLORS.panel, 2);
      const t = txt(this, x, y, label, 13).setOrigin(0.5);
      if (t.width > w - 8) t.setScale((w - 8) / t.width);
      const zone = this.add.zone(x, y, w, 36).setInteractive({ useHandCursor: true }).setData('ui', true);
      zone.on('pointerdown', () => {
        net.emote(i);
        menu.destroy();
        this.emoteMenu = null;
      });
      menu.add([g, t, zone]);
    });
    this.emoteMenu = menu;
    this.time.delayedCall(4000, () => {
      if (this.emoteMenu === menu) {
        menu.destroy();
        this.emoteMenu = null;
      }
    });
  }

  private popup(x: number, y: number, text: string, color: string, delay = 0): void {
    const t = txt(this, x, y, text, 18, { color, stroke: '#2b1d14', strokeThickness: 5 }).setOrigin(0.5).setAlpha(0);
    t.x = clamp(t.x, t.width / 2 + 4, this.scale.width - t.width / 2 - 4);
    this.tweens.add({
      targets: t,
      alpha: { from: 1, to: 0 },
      y: y - 36,
      delay,
      duration: 1400,
      ease: 'Quad.Out',
      onStart: () => t.setAlpha(1),
      onComplete: () => t.destroy(),
    });
  }
}
