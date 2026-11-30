import Phaser from 'phaser';
import { getRecipe } from '@hora-punta/shared';
import { audio } from '../audio';
import { net, savedLook, savedRecord } from '../net';
import { menuPresence } from '../presence';
import { apiUrl, needsRoomCode } from '../platform';
import { track } from '../telemetry';
import { tutorialDone } from '../tutorial';
import { addSoundToggle } from '../ui/SoundToggle';
import { fillStack } from '../pixel/items';
import { chefKey, generateTextures } from '../pixel/sprites';
import { clamp, COLORS, drawBackground, txt } from '../theme';
import { Button } from '../ui/Button';

export class MenuScene extends Phaser.Scene {
  /** En el Desafío, después de elegirlo, se pregunta cuántos vais a cocinar. */
  private pickPlayers = false;

  constructor() {
    super('menu');
  }

  init(data: { desafio?: boolean }): void {
    this.pickPlayers = !!data?.desafio;
  }

  create(): void {
    generateTextures(this);
    audio.music('menu');
    // Al volver al menú se sale de la partida anterior: el modo se elige de nuevo.
    if (net.connected) void net.leave();
    menuPresence();
    const { width: W, height: H } = this.scale;
    drawBackground(this);
    const s = clamp(Math.min(W / 480, H / 760), 0.7, 1.5);

    // Cocinero y hamburguesa gigantes en pixel art.
    const px = Math.max(3, Math.round(6 * s));
    const heroY = Math.round(H * 0.26);
    // Tu cocinero (tócalo para cambiarle el delantal o el accesorio).
    const hero = this.add.image(W / 2 - 14 * px, heroY, chefKey(savedLook(), 'down', 0)).setScale(px).setOrigin(0.5, 1);
    hero.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.scene.start('look'));
    const burger = this.add.container(W / 2 + 10 * px, heroY).setScale(px);
    fillStack(burger, getRecipe('chispa').layers);
    this.tweens.add({ targets: burger, y: heroY - px * 2, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.InOut' });

    const title = txt(this, W / 2, heroY + 14 * s, '¡OÍDO, COCINA!', 64 * s, {
      color: '#ff8a3d',
      stroke: '#2b1d14',
      strokeThickness: 10 * s,
    }).setOrigin(0.5, 0);
    if (title.width > W - 24) title.setScale((W - 24) / title.width);
    txt(this, W / 2, heroY + 92 * s, 'en Mordiscos Mandarina', 22 * s, { color: '#fff4dc' }).setOrigin(0.5, 0);
    // Racha de días (si se jugó ayer u hoy): un recordatorio para no perderla.
    const daily = net.profile?.daily;
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (daily && daily.streak > 1 && (daily.last === today || daily.last === yesterday)) {
      txt(this, W / 2, heroY + 122 * s, daily.last === today ? `Racha: ${daily.streak} días seguidos` : `¡Juega hoy para seguir tu racha de ${daily.streak} días!`, 15 * s, {
        color: '#ffc93c',
        stroke: '#2b1d14',
        strokeThickness: 4,
      }).setOrigin(0.5, 0);
    }

    // Debajo del logo, directamente los botones.
    let y = heroY + 150 * s;
    const gap = 10;
    const cols = W >= 640 ? 4 : 2;
    const bh = 60 * s;
    // Fuera de Discord, para jugar con amigos hace falta un código de sala (en solitario, no).
    const play = (modo: number) => (modo > 1 && needsRoomCode() ? this.scene.start('sala', { target: 'desafio', modo }) : this.scene.start('lobby', { modo }));
    let rows: number;
    if (this.pickPlayers) {
      // Desafío: ¿cuántos jugadores? 4 botones en fila si cabe; si no, en 2x2.
      txt(this, W / 2, y, '¿Cuántos vais a cocinar?', 20 * s, { color: '#fff4dc' }).setOrigin(0.5, 0);
      y += 34 * s;
      const bw = Math.min((Math.min(W - 32, 560) - gap * (cols - 1)) / cols, 200);
      const colors = [COLORS.orange, COLORS.green, COLORS.blue, 0xc77de0];
      [1, 2, 3, 4].forEach((n, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = W / 2 + (col - (cols - 1) / 2) * (bw + gap);
        new Button(this, x, y + bh / 2 + row * (bh + gap), {
          w: bw,
          h: bh,
          color: colors[i],
          label: n === 1 ? '1 jugador' : `${n} jugadores`,
          fontSize: 20 * s,
          onPress: () => play(n),
        });
      });
      rows = Math.ceil(4 / cols);
    } else {
      // Campaña (lo principal) y Desafío.
      const bw = Math.min(W - 32, 420);
      // La primera vez: un botón grande para empezar ya, con el tutorial (sin elegir modo ni jugadores).
      if (!tutorialDone() && !savedRecord()) {
        const quick = new Button(this, W / 2, y + bh / 2, {
          w: bw,
          h: bh * 1.1,
          color: 0xd4a017,
          label: '¡Jugar ya! (aprende en 1 minuto)',
          fontSize: 21 * s,
          onPress: () => {
            track('modo', { modo: 'rapida' });
            this.scene.start('lobby', { modo: 1 });
          },
        });
        this.tweens.add({ targets: quick, scale: { from: 1, to: 1.04 }, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
        y += bh * 1.1 + gap;
      }
      new Button(this, W / 2, y + bh / 2, {
        w: bw,
        h: bh * 1.1,
        color: COLORS.green,
        label: 'Campaña',
        fontSize: 24 * s,
        onPress: () => {
          track('modo', { modo: 'campana' });
          if (needsRoomCode()) this.scene.start('sala', { target: 'campana' });
          else this.scene.start('campaign');
        },
      });
      new Button(this, W / 2, y + bh * 1.6 + gap, {
        w: bw,
        h: bh,
        color: COLORS.orange,
        label: 'Desafío',
        fontSize: 22 * s,
        onPress: () => {
          track('modo', { modo: 'desafio' });
          this.scene.restart({ desafio: true });
        },
      });
      new Button(this, W / 2, y + bh * 2.6 + gap * 2, {
        w: bw,
        h: bh,
        color: COLORS.blue,
        label: 'Versus',
        fontSize: 22 * s,
        onPress: () => {
          track('modo', { modo: 'versus' });
          if (needsRoomCode()) this.scene.start('sala', { target: 'versus' });
          else this.scene.start('lobby', { versus: true });
        },
      });
      rows = 3;
    }

    // Tu cocinero y ranking del grupo (en el Desafío, «Volver» en vez de «Tu cocinero»).
    const sw = Math.min(200, (Math.min(W - 32, 560) - gap) / 2);
    const sy = y + rows * (bh + gap) + 26 * s;
    new Button(this, W / 2 - sw / 2 - gap / 2, sy, {
      w: sw,
      h: 46 * s,
      color: this.pickPlayers ? COLORS.blue : 0x8d6e63,
      label: this.pickPlayers ? 'Volver' : 'Tu cocinero',
      fontSize: 18 * s,
      onPress: () => (this.pickPlayers ? this.scene.restart({ desafio: false }) : this.scene.start('look')),
    });
    new Button(this, W / 2 + sw / 2 + gap / 2, sy, {
      w: sw,
      h: 46 * s,
      color: 0xd4a017,
      label: 'Ranking',
      fontSize: 18 * s,
      onPress: () => this.scene.start('ranking'),
    });
    new Button(this, W / 2, sy + 54 * s, {
      w: sw * 2 + gap,
      h: 42 * s,
      color: 0x6d8a3c,
      label: net.profile ? `Perfil y logros (${Object.keys(net.profile.achievements).length})` : 'Perfil y logros',
      fontSize: 17 * s,
      onPress: () => this.scene.start('profile'),
    });
    addSoundToggle(this, W - 24, 24, 3);
    // Versión, abajo a la izquierda (para saber qué hay desplegado).
    txt(this, 8, H - 6, __VERSION__, 11, { color: '#fff4dc66' }).setOrigin(0, 1);
    // Política de privacidad (la piden las tiendas).
    const priv = txt(this, W - 8, H - 6, 'Privacidad', 11, { color: '#fff4dc88' }).setOrigin(1, 1).setInteractive({ useHandCursor: true });
    priv.on('pointerdown', () => window.open(apiUrl('/privacidad.html'), '_blank'));

    // En PC, también con las teclas 1-4.
    this.input.keyboard?.on('keydown', (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= 4) play(n);
    });
    const restart = () => this.scene.restart({ desafio: this.pickPlayers });
    this.scale.once('resize', restart);
    this.events.once('shutdown', () => this.scale.off('resize', restart));
  }
}
