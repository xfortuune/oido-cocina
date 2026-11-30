import Phaser from 'phaser';
import { TEAMS, ESTILO_NAMES, ESTILOS, formatDuration, getPerk, getRecipe, levelParams, LIBRE_RUSH, newRecipesAt, ROLE_NAMES, ROLES, type Role, type RoomInfo } from '@hora-punta/shared';
import { getIdentity, isInDiscord, openInvite } from '../discord';
import { audio } from '../audio';
import { net, saveName, savedName, savedRecord } from '../net';
import { CHEF_COLORS, chefKey } from '../pixel/sprites';
import { clamp, COLORS, drawBackground, pixelPanel, sceneAlive, txt } from '../theme';
import { addAvatar, loadAvatars } from '../ui/avatars';
import { Button } from '../ui/Button';
import { NameInput } from '../ui/NameInput';
import { shareText } from '../share';
import { apiUrl } from '../platform';

/** Textura del puesto que representa cada rol en su tarjeta. */
const ROLE_TILES: Record<Role, string> = {
  caja: 'tile_pase',
  plancha: 'tile_grill',
  montaje: 'tile_montaje',
  freidora: 'tile_fryer',
};

const ROLE_HELP: Record<Role, string> = {
  caja: 'Toma nota y entrega en el pase',
  plancha: 'Carne a la plancha',
  montaje: 'Monta las hamburguesas',
  freidora: 'Patatas y bebidas',
};

/**
 * Vestíbulo: quién está en la sala, quién lleva cada puesto, y empezar el turno.
 * En el modo de un jugador no se muestra: se empieza directamente.
 */
export class LobbyScene extends Phaser.Scene {
  private status = '';
  /** Modo elegido en el menú (solo cuenta al crear la sala). */
  private modo = 2;
  /** Cuadro para cambiar el nombre (null si está cerrado). */
  private nameInput: NameInput | null = null;
  /** Sala de versus (dos equipos). */
  private versus = false;
  /** Fuera de Discord: código de la sala y si es para unirse (no crear). */
  private sala = '';
  private joinOnly = false;
  private shareNote = '';
  /** Partida rápida con desconocidos. */
  private publica = false;

  constructor() {
    super('lobby');
  }

  init(data: { modo?: number; versus?: boolean; sala?: string; join?: boolean; publica?: boolean }): void {
    // Entrando de nuevo (desde el menú o los códigos) se decide si es pública; volviendo del resumen, se sigue igual.
    if (data && Object.keys(data).length) this.publica = !!data.publica;
    if (data?.publica) {
      this.sala = '';
      this.joinOnly = false;
    }
    if (data?.sala) {
      this.sala = data.sala;
      this.joinOnly = !!data.join;
    }
    this.shareNote = '';
    if (data?.modo) this.modo = data.modo;
    // Sin datos (volviendo del resumen), se sigue en la misma sala.
    this.versus = data?.versus ?? net.info?.juego === 'versus';
  }

  create(): void {
    audio.music('menu');
    const onRoom = (info: RoomInfo) => {
      if (info.phase === 'playing') this.scene.start('kitchen');
      else if (info.phase === 'summary' && net.summary) this.scene.start('summary');
      else if (info.phase === 'perks') this.scene.start('perks');
      else if (info.phase === 'shop') this.scene.start('shop');
      else if (info.modo === 1) {
        // Solo: nada que repartir ni esperar.
        this.status = 'Preparando la cocina…';
        this.build();
        net.start();
      } else this.build();
    };
    const onLeft = () => {
      this.status = 'Se ha perdido la conexión con el servidor.';
      this.build();
    };
    net.on('room', onRoom);
    net.on('left', onLeft);
    this.scale.on('resize', this.build, this);
    this.events.once('shutdown', () => {
      net.off('room', onRoom);
      net.off('left', onLeft);
      this.scale.off('resize', this.build, this);
      this.closeNameDialog();
    });

    const juego = this.versus ? 'versus' : 'desafio';
    if (net.connected && net.info?.juego === juego) {
      onRoom(net.info);
      return;
    }
    if (net.connected) {
      // Venimos de otra sala (por ejemplo, del Desafío al versus): se sale antes.
      this.status = 'Conectando con la cocina…';
      this.build();
      void net.leave().then(() => this.connect());
      return;
    }
    this.status = 'Conectando con la cocina…';
    this.build();
    this.connect();
  }

  private async connect(): Promise<void> {
    try {
      const { join } = await getIdentity(savedName);
      // Una partida de un jugador es privada: sala propia aunque estés en un canal de voz con más gente.
      // Partida rápida: el servidor dice a qué sala pública ir (una con sitio, o una nueva).
      const publicSala = this.publica ? await findPublicRoom(this.versus, this.modo) : '';
      const sala = this.publica
        ? publicSala
        : this.modo === 1 && !this.versus
          ? `${join.sala}-solo-${Math.random().toString(36).slice(2, 8)}`
          : this.sala || join.sala;
      // En solitario se puede jugar sin conexión (si el servidor no responde, la partida va en el dispositivo).
      if (this.modo === 1 && !this.versus && !isInDiscord()) {
        await net.connectSolo({ ...join, sala, modo: 1 });
        this.status = '';
        return;
      }
      await net.connect({ ...join, sala, modo: this.versus ? 2 : this.modo, publica: this.publica, ...(this.versus ? { juego: 'versus' as const } : {}) }, this.joinOnly && this.modo !== 1);
      this.status = '';
    } catch (err) {
      console.error(err);
      const code = (err as { code?: number })?.code;
      this.status =
        this.joinOnly && (code === 4212 || code === 404 || /not found|no rooms/i.test(String((err as Error)?.message)))
          ? `No hay ninguna sala con el código ${this.sala}. Revisa las letras.`
          : `No se pudo conectar.\n${explainError(err)}`;
      this.build();
    }
  }

  private build(): void {
    if (!sceneAlive(this)) return;
    this.children.removeAll(true);
    const { width: W, height: H } = this.scale;
    drawBackground(this);
    const s = clamp(Math.min(W / 480, H / 760), 0.7, 1.3);
    const info = net.info;

    let y = 16 * s;
    txt(this, W / 2, y, 'Sala de cocina', 34 * s, { color: '#ff8a3d', stroke: '#2b1d14', strokeThickness: 7 * s }).setOrigin(0.5, 0);
    y += 46 * s;

    if (!info || info.modo === 1) {
      // Sin sala no hay nombre que cambiar.
      this.nameInput?.destroy();
      this.nameInput = null;
      txt(this, W / 2, H / 2, this.status, 18 * s, { color: '#fff4dc', align: 'center', wordWrap: { width: W - 40 } }).setOrigin(0.5);
      if (!net.connected && !this.status.startsWith('Conectando')) {
        new Button(this, W / 2, H / 2 + 70 * s, {
          w: 220 * s,
          h: 56 * s,
          color: COLORS.orange,
          label: 'Reintentar',
          onPress: () => {
            this.status = 'Conectando con la cocina…';
            this.build();
            this.connect();
          },
        });
        new Button(this, W / 2, H / 2 + 140 * s, {
          w: 220 * s,
          h: 50 * s,
          color: COLORS.blue,
          label: 'Volver al menú',
          fontSize: 18 * s,
          onPress: () => this.scene.start('menu'),
        });
      }
      return;
    }

    loadAvatars(this, info.members, () => this.build());
    y = this.roomCode(info, W, y, s);
    if (info.juego === 'versus') {
      this.buildVersus(info, W, H, s, y);
      return;
    }
    const salaLabel = isInDiscord() ? 'Canal de voz' : this.sala ? 'Partida con amigos' : `Sala «${info.sala}»`;
    txt(this, W / 2, y, `${salaLabel} · partida de ${info.modo} jugadores`, 15 * s, { color: '#fff4dcbb' }).setOrigin(0.5, 0);
    y += 26 * s;

    // Cambiar cuántos jugadores se esperan (por si en Discord lo eligió otro)
    const modeW = 64 * s;
    [2, 3, 4].forEach((n, i) => {
      new Button(this, W / 2 + (i - 1) * (modeW + 8), y + 18 * s, {
        w: modeW,
        h: 38 * s,
        color: n === info.modo ? COLORS.orange : 0x6b5a4a,
        label: String(n),
        fontSize: 18 * s,
        onPress: () => net.setModo(n),
      });
    });
    y += 46 * s;

    // Modo de juego: rol (cada uno sus puestos) o libre (todos lo hacen todo). Solo se cambia en el nivel 1.
    const libre = info.estilo === 'libre';
    const canChange = info.nivel === 1;
    const estW = Math.min(150 * s, (W - 40) / 2);
    ESTILOS.forEach((e, i) => {
      const selected = info.estilo === e;
      new Button(this, W / 2 + (i - 0.5) * (estW + 8), y + 18 * s, {
        w: estW,
        h: 38 * s,
        color: selected ? (e === 'libre' ? COLORS.blue : COLORS.green) : canChange ? 0x6b5a4a : 0x4a3e34,
        textColor: selected || canChange ? '#ffffff' : '#9a8a7a',
        label: ESTILO_NAMES[e],
        fontSize: 16 * s,
        onPress: () => canChange && net.setEstilo(e),
      });
    });
    y += 42 * s;
    if (!canChange) {
      txt(this, W / 2, y, 'El modo se elige al empezar la partida (nivel 1)', 11 * s, { color: '#fff4dc88' }).setOrigin(0.5, 0);
      y += 16 * s;
    }

    // Nivel de la partida: se sube ganando rondas y se vuelve al 1 al perder una.
    const lp = levelParams(info.nivel, info.modo, info.estilo);
    const lvY = y + 20 * s;
    txt(this, W / 2, lvY, `Nivel ${info.nivel}`, 26 * s, { color: '#ffc93c', stroke: '#2b1d14', strokeThickness: 5 * s }).setOrigin(0.5);
    y += 44 * s;
    const fresh = newRecipesAt(info.nivel).map((id) => getRecipe(id).name);
    const record = savedRecord();
    const lvInfo =
      `Objetivo: ${lp.goal} pedidos en ${formatDuration(lp.duration)}${fresh.length ? ` · nueva: ${fresh.join(', ')}` : ''}` +
      (info.nivel === 1 && record ? `\nTu récord: nivel ${record} superado` : '') +
      (info.nivel > 1 ? `\nDinero ${info.dinero} · ${info.mejoras.length} ${info.mejoras.length === 1 ? 'mejora' : 'mejoras'}` : '');
    txt(this, W / 2, y, lvInfo, 13 * s, { color: '#fff4dcbb', align: 'center', wordWrap: { width: W - 30 } }).setOrigin(0.5, 0);
    y += (info.nivel > 1 || record ? 40 : 24) * s;

    const missing = info.modo - info.members.length;
    if (missing > 0) {
      txt(this, W / 2, y, `Esperando a ${missing} ${missing === 1 ? 'jugador' : 'jugadores'} más…`, 15 * s, { color: '#ffc93c' }).setOrigin(0.5, 0);
      y += 24 * s;
    }

    // Cocineros en la sala
    const boxW = Math.min(W - 24, W >= 900 ? 860 : 560);
    const anyPerks = info.members.some((m) => m.perks.length);
    const rowH = (anyPerks ? 46 : 30) * s;
    const listH = info.members.length * rowH + 16;
    const g = this.add.graphics();
    pixelPanel(g, W / 2 - boxW / 2, y, boxW, listH);
    info.members.forEach((m, i) => {
      const ry = y + 8 + i * rowH + (anyPerks ? 15 * s : rowH / 2);
      this.add.image(W / 2 - boxW / 2 + 22, ry + 8 * s, chefKey(m.look ?? m.color, 'down', 0)).setScale(Math.max(1, Math.round(1.6 * s))).setOrigin(0.5, 1);
      const roles = libre ? 'Toda la cocina' : m.roles.length ? m.roles.map((r) => ROLE_NAMES[r]).join(', ') : 'sin puesto';
      const label = `${m.name}${m.id === net.id ? ' (tú)' : ''}${m.logros ? ` · ${m.logros} logros` : ''}`;
      const avatarSize = Math.round(22 * s);
      const avatar = addAvatar(this, m, W / 2 - boxW / 2 + 44 + avatarSize / 2, ry, avatarSize);
      const nameX = W / 2 - boxW / 2 + 44 + (avatar ? avatarSize + 8 : 0);
      txt(this, nameX, ry, label, 17 * s, { color: CHEF_COLORS[m.color][1] }).setOrigin(0, 0.5);
      const r = txt(this, W / 2 + boxW / 2 - 12, ry, roles, 13 * s).setOrigin(1, 0.5);
      if (r.width > boxW * 0.5) r.setScale((boxW * 0.5) / r.width);
      if (m.perks.length) {
        const names = m.perks.map((id) => getPerk(id)?.name ?? id);
        const pt = txt(this, nameX, ry + 14 * s, names.join(' · '), 11 * s, { color: '#ffc93c' });
        if (pt.width > boxW - (nameX - (W / 2 - boxW / 2)) - 10) pt.setScale((boxW - (nameX - (W / 2 - boxW / 2)) - 10) / pt.width);
      }
    });
    y += listH + 14 * s;

    if (libre) {
      // Modo libre: no hay puestos que repartir.
      const panelH = 96 * s;
      pixelPanel(g, W / 2 - boxW / 2, y, boxW, panelH, 0xdcecf8);
      const iconScale = Math.max(1, Math.round(1.6 * s));
      const step = 16 * iconScale + 4;
      ROLES.forEach((role, i) => {
        this.add.image(W / 2 - boxW / 2 + 14 + step / 2 + i * step, y + panelH / 2, ROLE_TILES[role]).setScale(iconScale);
      });
      const textX = W / 2 - boxW / 2 + 14 + 4 * step + 12;
      const explain = [
        'Todos podéis usar toda la cocina: plancha, montaje, freidora y bebidas.',
        `Sin caja: los clientes piden directamente, pero llegan un ${Math.round((LIBRE_RUSH - 1) * 100)} % más rápido.`,
      ].join('\n');
      txt(this, textX, y + panelH / 2, explain, 13 * s, {
        wordWrap: { width: W / 2 + boxW / 2 - textX - 14 },
        lineSpacing: 4,
      }).setOrigin(0, 0.5);
      y += panelH + 14 * s;
    } else {
      // Puestos: toca uno para quedártelo
      txt(this, W / 2, y, 'Toca un puesto para quedártelo', 15 * s, { color: '#fff4dc' }).setOrigin(0.5, 0);
      y += 24 * s;
      const cols = W >= 900 ? 4 : 2;
      const gap = 10;
      const cardW = (boxW - gap * (cols - 1)) / cols;
      const cardH = 92 * s;
      ROLES.forEach((role, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const cx = W / 2 - boxW / 2 + col * (cardW + gap);
        const cy = y + row * (cardH + gap);
        const owner = info.members.find((m) => m.roles.includes(role));
        const mine = owner?.id === net.id;
        const cg = this.add.graphics();
        pixelPanel(cg, cx, cy, cardW, cardH, mine ? 0xffe2b8 : COLORS.panel);
        this.add.image(cx + 26 * s, cy + cardH / 2, ROLE_TILES[role]).setScale(Math.max(2, Math.round(2.5 * s)));
        txt(this, cx + 50 * s, cy + 10 * s, ROLE_NAMES[role], 16 * s).setOrigin(0, 0);
        const help = txt(this, cx + 50 * s, cy + 32 * s, ROLE_HELP[role], 12 * s, { wordWrap: { width: cardW - 58 * s } });
        help.setAlpha(0.8);
        txt(this, cx + 50 * s, cy + cardH - 10 * s, owner ? owner.name : 'Libre', 14 * s, {
          color: owner ? CHEF_COLORS[owner.color][1] : '#999999',
        }).setOrigin(0, 1);
        const zone = this.add.zone(cx + cardW / 2, cy + cardH / 2, cardW, cardH).setInteractive({ useHandCursor: true });
        zone.on('pointerdown', () => net.claim(role));
      });
      y += Math.ceil(ROLES.length / cols) * (cardH + gap) + 10 * s;
    }

    const covered = ROLES.every((r) => info.members.some((m) => m.roles.includes(r)));
    const ready = covered && info.members.length >= info.modo;
    // En Discord el nombre es el de tu cuenta y la sala es el canal de voz: en vez de «Cambiar nombre», «Invitar».
    const discord = isInDiscord();
    const buttons = 3;
    const btnW = Math.min((boxW - 10 * (buttons - 1)) / buttons, 220);
    const btnY = Math.min(H - 40 * s, y + 34 * s);
    const bx = (i: number) => W / 2 + (i - (buttons - 1) / 2) * (btnW + 10);
    new Button(this, bx(0), btnY, {
      w: btnW,
      h: 56 * s,
      color: COLORS.orange,
      label: 'Salir',
      fontSize: 18 * s,
      onPress: () => this.scene.start('menu'),
    });
    if (discord) new Button(this, bx(1), btnY, {
      w: btnW,
      h: 56 * s,
      color: 0x5865f2,
      label: 'Invitar',
      fontSize: 18 * s,
      onPress: () => void openInvite(),
    });
    else new Button(this, bx(1), btnY, {
      w: btnW,
      h: 56 * s,
      color: COLORS.blue,
      label: 'Cambiar nombre',
      fontSize: 18 * s,
      onPress: () => this.openNameDialog(),
    });
    new Button(this, bx(buttons - 1), btnY, {
      w: btnW,
      h: 56 * s,
      color: ready ? COLORS.green : 0x8a8a8a,
      label: `¡Empezar nivel ${info.nivel}!`,
      fontSize: 20 * s,
      onPress: () => ready && net.start(),
    });
    if (missing > 0) {
      const hint = discord
        ? 'Pulsa «Invitar» para llamar a tus amigos: entrarán al canal de voz y a esta cocina.'
        : this.sala
          ? `Tus amigos: «Desafío» → ${info.modo} jugadores → «Unirse con un código» → ${this.sala}`
          : `Para que entren tus amigos, que abran este mismo enlace (sala «${info.sala}»).`;
      txt(this, W / 2, btnY + 40 * s, hint, 13 * s, {
        color: '#fff4dc99',
        align: 'center',
        wordWrap: { width: W - 30 },
      }).setOrigin(0.5, 0);
    }
    if (this.nameInput) this.drawNameDialog(W, H, s);
  }

  /** Fuera de Discord: el código de la sala, grande, para dictarlo o compartirlo. */
  private roomCode(info: RoomInfo, W: number, y: number, s: number): number {
    if (info.publica) {
      txt(this, W / 2, y, 'Partida rápida: cocineros de cualquier sitio', 17 * s, { color: '#7ee081' }).setOrigin(0.5, 0);
      return y + 26 * s;
    }
    if (isInDiscord() || !this.sala || info.sala !== this.sala) return y;
    const t = txt(this, W / 2 - 60 * s, y, `Código: ${this.sala}`, 24 * s, { color: '#ffc93c', stroke: '#2b1d14', strokeThickness: 5 }).setOrigin(0.5, 0);
    new Button(this, W / 2 - 60 * s + t.width / 2 + 70 * s, y + t.height / 2, {
      w: 116 * s,
      h: 34 * s,
      color: COLORS.blue,
      label: 'Compartir',
      fontSize: 15 * s,
      onPress: async () => {
        const r = await shareText('¡Oído, Cocina!', `¡Ven a cocinar conmigo en ¡Oído, Cocina! Código de sala: ${this.sala}`);
        this.shareNote = r === 'copiado' ? 'Código copiado' : '';
        this.build();
      },
    });
    y += t.height + 4;
    if (this.shareNote) {
      txt(this, W / 2, y, this.shareNote, 12 * s, { color: '#7ee081' }).setOrigin(0.5, 0);
      y += 16 * s;
    }
    return y + 6 * s;
  }

  /** Sala del versus: dos equipos (toca para cambiarte) y a cocinar. */
  private buildVersus(info: RoomInfo, W: number, H: number, s: number, y: number): void {
    txt(this, W / 2, y, 'Versus: dos cocinas, los mismos clientes. Quien sirve antes se queda el cliente; gana quien más dinero haga en 2:30.', 14 * s, {
      color: '#fff4dccc',
      align: 'center',
      wordWrap: { width: Math.min(W - 30, 560) },
    }).setOrigin(0.5, 0);
    y += 52 * s;
    const boxW = Math.min(W - 24, 620);
    const colW = (boxW - 12) / 2;
    const x0 = W / 2 - boxW / 2;
    const rowH = 34 * s;
    const panelH = 50 * s + 2 * rowH + 10;
    TEAMS.forEach((team, t) => {
      const x = x0 + t * (colW + 12);
      const g = this.add.graphics();
      pixelPanel(g, x, y, colW, panelH, COLORS.panel);
      g.fillStyle(team.color).fillRect(x + 4, y + 4, colW - 8, 30 * s);
      txt(this, x + colW / 2, y + 4 + 15 * s, team.name, 18 * s, { color: '#ffffff', stroke: '#2b1d14', strokeThickness: 4 }).setOrigin(0.5);
      info.members
        .filter((m) => (m.team ?? 0) === t)
        .forEach((m, i) => {
          const ry = y + 44 * s + i * rowH + rowH / 2;
          this.add.image(x + 18, ry + 8 * s, chefKey(m.look ?? m.color, 'down', 0)).setScale(Math.max(1, Math.round(1.4 * s))).setOrigin(0.5, 1);
          const nt = txt(this, x + 34, ry, `${m.name}${m.id === net.id ? ' (tú)' : ''}`, 15 * s, { color: CHEF_COLORS[m.color][1] }).setOrigin(0, 0.5);
          if (nt.width > colW - 40) nt.setScale((colW - 40) / nt.width);
        });
    });
    y += panelH + 12 * s;
    new Button(this, W / 2, y + 22 * s, {
      w: Math.min(boxW, 280),
      h: 42 * s,
      color: COLORS.blue,
      label: 'Cambiarme de equipo',
      fontSize: 16 * s,
      onPress: () => net.switchTeam(),
    });
    y += 54 * s;
    const ready = TEAMS.every((_, t) => info.members.some((m) => (m.team ?? 0) === t));
    if (!ready) {
      txt(this, W / 2, y, 'Hace falta al menos un cocinero en cada equipo.', 15 * s, { color: '#ffc93c' }).setOrigin(0.5, 0);
      y += 24 * s;
    }
    const discord = isInDiscord();
    const btnW = Math.min((boxW - 20) / 3, 220);
    const btnY = Math.min(H - 40 * s, y + 40 * s);
    const bx = (i: number) => W / 2 + (i - 1) * (btnW + 10);
    new Button(this, bx(0), btnY, { w: btnW, h: 56 * s, color: COLORS.orange, label: 'Salir', fontSize: 18 * s, onPress: () => this.scene.start('menu') });
    new Button(this, bx(1), btnY, {
      w: btnW,
      h: 56 * s,
      color: discord ? 0x5865f2 : COLORS.blue,
      label: discord ? 'Invitar' : 'Cambiar nombre',
      fontSize: 18 * s,
      onPress: () => (discord ? void openInvite() : this.openNameDialog()),
    });
    new Button(this, bx(2), btnY, {
      w: btnW,
      h: 56 * s,
      color: ready ? COLORS.green : 0x8a8a8a,
      label: '¡A cocinar!',
      fontSize: 20 * s,
      onPress: () => ready && net.start(),
    });
    if (this.nameInput) this.drawNameDialog(W, H, s);
  }

  // ---------------------------------------------------------------- cambiar nombre

  private openNameDialog(): void {
    if (this.nameInput) return;
    this.nameInput = new NameInput(net.me?.name ?? '', () => this.saveName(), () => this.closeNameDialog());
    this.build();
  }

  private closeNameDialog(): void {
    if (!this.nameInput) return;
    this.nameInput.destroy();
    this.nameInput = null;
    if (sceneAlive(this)) this.build();
  }

  private saveName(): void {
    const name = this.nameInput?.value.slice(0, 20);
    if (!name) {
      // Vacío: que lo vea y siga escribiendo.
      this.nameInput?.el.focus();
      return;
    }
    saveName(name);
    net.rename(name);
    this.closeNameDialog();
  }

  /** Panel del juego con el campo de texto encima (se vuelve a dibujar con cada cambio de la sala). */
  private drawNameDialog(W: number, H: number, s: number): void {
    const depth = 100;
    this.add
      .rectangle(0, 0, W, H, 0x1a110b, 0.72)
      .setOrigin(0)
      .setDepth(depth)
      .setInteractive()
      .on('pointerdown', () => this.nameInput?.el.focus());
    const boxW = Math.min(W - 32, 380);
    const boxH = 230 * s;
    const x0 = W / 2 - boxW / 2;
    const y0 = Math.max(16, H * 0.3 - boxH / 2);
    const g = this.add.graphics().setDepth(depth);
    pixelPanel(g, x0, y0, boxW, boxH);
    this.add.image(x0 + 30 * s, y0 + 36 * s, chefKey(net.me?.look ?? net.me?.color ?? 0, 'down', 0)).setScale(Math.max(2, Math.round(2.5 * s))).setDepth(depth + 1);
    txt(this, W / 2 + 14 * s, y0 + 18 * s, '¿Cómo te llamas?', 22 * s, { color: '#ff8a3d', stroke: '#2b1d14', strokeThickness: 5 })
      .setOrigin(0.5, 0)
      .setDepth(depth + 1);
    const fieldH = 48 * s;
    this.nameInput!.place(this, x0 + 20, y0 + 70 * s, boxW - 40, fieldH, 20 * s);
    txt(this, W / 2, y0 + 70 * s + fieldH + 6, 'Máximo 20 letras · Enter para guardar', 11 * s, { color: '#6b5a4a' })
      .setOrigin(0.5, 0)
      .setDepth(depth + 1);
    const bw = (boxW - 52) / 2;
    const by = y0 + boxH - 36 * s;
    new Button(this, W / 2 - bw / 2 - 6, by, { w: bw, h: 46 * s, color: 0x8a7a6a, label: 'Cancelar', fontSize: 17 * s, onPress: () => this.closeNameDialog() }).setDepth(depth + 1);
    new Button(this, W / 2 + bw / 2 + 6, by, { w: bw, h: 46 * s, color: COLORS.green, label: 'Guardar', fontSize: 17 * s, onPress: () => this.saveName() }).setDepth(depth + 1);
  }
}

/**
 * Explica un fallo de conexión. Por HTTP/2 (Railway, Cloudflare…) el mensaje de error suele llegar vacío,
 * así que nos fijamos en el código.
 */
function explainError(err: unknown): string {
  const e = err as { code?: number | string; message?: string; name?: string };
  const code = e?.code;
  const msg = (e?.message ?? String(err ?? '')).trim();
  if (code === 404 || code === 405) {
    return `Error ${code}: en esta dirección está la página del juego, pero no el servidor multijugador. ` +
      'En el hosting hay que arrancarlo con «npm start» (mira «Publicarlo en Railway» en el README).';
  }
  if (code === 502 || code === 503 || code === 504) {
    return `Error ${code}: el servidor no responde (¿se está desplegando o se ha caído?). Prueba en un minuto.`;
  }
  if (code === 401) return msg || 'Error 401: no se pudo verificar tu cuenta de Discord.';
  if (typeof code === 'number' && code >= 4000) return `La conexión en tiempo real se cerró (código ${code}). ${msg}`;
  if (code === 1006 || /websocket/i.test(msg)) {
    return 'No se pudo abrir la conexión en tiempo real (WebSocket). Revisa que el hosting permita WebSockets.';
  }
  if (/fetch|network|ECONNREFUSED/i.test(msg)) return 'No se llega al servidor. Revisa la conexión o la dirección.';
  return `${msg || 'Error desconocido'}${code !== undefined ? ` (código ${code})` : ''}`;
}

async function findPublicRoom(versus: boolean, modo: number): Promise<string> {
  const res = await fetch(apiUrl(`/api/buscar?juego=${versus ? 'versus' : 'desafio'}&modo=${modo}`));
  const { sala } = (await res.json()) as { sala: string };
  return sala;
}
