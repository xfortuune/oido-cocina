import Phaser from 'phaser';
import type { RoomInfo } from '@hora-punta/shared';
import { audio } from '../audio';
import { getIdentity } from '../discord';
import { net, savedName } from '../net';
import { CHEF_COLORS, chefKey } from '../pixel/sprites';
import { clamp, COLORS, drawBackground, pixelPanel, sceneAlive, txt } from '../theme';
import { Button } from '../ui/Button';

const PHASES: Partial<Record<RoomInfo['phase'], string>> = {
  lobby: 'En la sala, a punto de empezar…',
  perks: 'Eligiendo habilidades…',
  shop: 'En la tienda…',
  summary: 'Viendo cómo ha ido la ronda…',
};

/**
 * Espectador: entra con el código de una sala a mirar. Mientras cocinan ve la cocina (con botones para animar);
 * entre rondas, quién juega y qué están haciendo.
 */
export class SpectateScene extends Phaser.Scene {
  private sala = '';
  private status = '';

  constructor() {
    super('mirar');
  }

  init(data: { sala?: string }): void {
    if (data?.sala) this.sala = data.sala;
  }

  create(): void {
    audio.music('menu');
    const onRoom = (info: RoomInfo) => {
      if (info.phase === 'playing') this.scene.start('kitchen');
      else this.build();
    };
    const onLeft = () => {
      this.status = 'La sala se ha cerrado.';
      this.build();
    };
    net.on('room', onRoom);
    net.on('left', onLeft);
    this.scale.on('resize', this.build, this);
    this.events.once('shutdown', () => {
      net.off('room', onRoom);
      net.off('left', onLeft);
      this.scale.off('resize', this.build, this);
    });
    if (net.connected && net.spectator && net.info) {
      onRoom(net.info);
      return;
    }
    this.status = 'Buscando la sala…';
    this.build();
    void this.connect();
  }

  private async connect(): Promise<void> {
    if (net.connected) await net.leave();
    const { join } = await getIdentity(savedName);
    // No sabemos si es un Desafío o un versus: se prueba con los dos.
    // (Las salas del Desafío se crean sin «juego»; las del versus, con juego: 'versus'.)
    for (const juego of [undefined, 'versus'] as const) {
      try {
        await net.connect({ ...join, sala: this.sala, ...(juego ? { juego } : {}), espectador: true }, true);
        this.status = '';
        return;
      } catch {
        // siguiente
      }
    }
    this.status = `No hay ninguna partida con el código ${this.sala}.`;
    this.build();
  }

  private build(): void {
    if (!sceneAlive(this)) return;
    this.children.removeAll(true);
    const { width: W, height: H } = this.scale;
    drawBackground(this);
    const s = clamp(Math.min(W / 480, H / 760), 0.7, 1.3);
    const boxW = Math.min(W - 32, 460);
    let y = 24 * s;
    txt(this, W / 2, y, 'Mirando', 30 * s, { color: '#4fa3e0', stroke: '#2b1d14', strokeThickness: 7 * s }).setOrigin(0.5, 0);
    y += 46 * s;
    txt(this, W / 2, y, `Sala ${this.sala}`, 18 * s, { color: '#ffc93c' }).setOrigin(0.5, 0);
    y += 34 * s;
    const info = net.connected ? net.info : null;
    if (this.status || !info) {
      txt(this, W / 2, y + 20 * s, this.status || 'Conectando…', 17 * s, { color: '#fff4dc', align: 'center', wordWrap: { width: boxW } }).setOrigin(0.5, 0);
      y += 80 * s;
    } else {
      txt(this, W / 2, y, `${info.juego === 'versus' ? 'Versus' : `Desafío · nivel ${info.nivel}`} · ${PHASES[info.phase] ?? ''}`, 16 * s, { color: '#fff4dc', align: 'center', wordWrap: { width: boxW } }).setOrigin(0.5, 0);
      y += 34 * s;
      const rowH = 34 * s;
      const g = this.add.graphics();
      pixelPanel(g, W / 2 - boxW / 2, y, boxW, info.members.length * rowH + 16);
      info.members.forEach((m, i) => {
        const ry = y + 8 + i * rowH + rowH / 2;
        this.add.image(W / 2 - boxW / 2 + 22, ry + 8 * s, chefKey(m.look ?? m.color, 'down', 0)).setScale(Math.max(1, Math.round(1.5 * s))).setOrigin(0.5, 1);
        txt(this, W / 2 - boxW / 2 + 42, ry, m.name, 16 * s, { color: CHEF_COLORS[m.color][1] }).setOrigin(0, 0.5);
      });
      y += info.members.length * rowH + 30 * s;
      txt(this, W / 2, y, 'Cuando estén cocinando verás la cocina y podrás animar: propina, aplauso… o mandarles un cliente con prisa.', 13 * s, {
        color: '#fff4dcaa',
        align: 'center',
        wordWrap: { width: boxW },
      }).setOrigin(0.5, 0);
      y += 50 * s;
    }
    new Button(this, W / 2, Math.min(H - 40 * s, y + 30 * s), {
      w: Math.min(240, boxW),
      h: 50 * s,
      color: COLORS.orange,
      label: 'Dejar de mirar',
      fontSize: 18 * s,
      onPress: () => {
        void net.leave();
        this.scene.start('menu');
      },
    });
  }
}
