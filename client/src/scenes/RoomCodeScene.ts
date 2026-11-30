import Phaser from 'phaser';
import { audio } from '../audio';
import { apiUrl, cleanRoomCode, newRoomCode } from '../platform';
import { clamp, COLORS, drawBackground, pixelPanel, sceneAlive, txt } from '../theme';
import { Button } from '../ui/Button';
import { NameInput } from '../ui/NameInput';

/** A qué se va después de elegir sala. */
type Target = 'desafio' | 'versus' | 'campana';

const MY_RESTAURANT = 'horaPunta.restaurante';

/** Código del restaurante de la campaña con el que se juega en este dispositivo (fuera de Discord). */
export function savedRestaurant(): string {
  try {
    return cleanRoomCode(localStorage.getItem(MY_RESTAURANT) ?? '');
  } catch {
    return '';
  }
}

function saveRestaurant(code: string): void {
  try {
    localStorage.setItem(MY_RESTAURANT, code);
  } catch {
    // sin almacenamiento: dura esta sesión
  }
}

/**
 * Fuera de Discord (Android, itch.io, navegador) las partidas con amigos se juntan con un código de 5 letras:
 * uno crea la sala y los demás se unen escribiendo el código. En la campaña, el código es el del restaurante.
 */
export class RoomCodeScene extends Phaser.Scene {
  private target: Target = 'desafio';
  private modo = 2;
  private codeInput: NameInput | null = null;
  private status = '';
  private busy = false;

  constructor() {
    super('sala');
  }

  init(data: { target?: Target; modo?: number }): void {
    this.target = data?.target ?? 'desafio';
    this.modo = data?.modo ?? 2;
    this.status = '';
    this.busy = false;
  }

  create(): void {
    audio.music('menu');
    this.scale.on('resize', this.build, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.build, this);
      this.codeInput?.destroy();
      this.codeInput = null;
    });
    this.build();
  }

  private go(code: string, join: boolean): void {
    this.codeInput?.destroy();
    this.codeInput = null;
    if (this.target === 'campana') {
      saveRestaurant(code);
      this.scene.start('campaign');
    } else this.scene.start('lobby', { modo: this.modo, versus: this.target === 'versus', sala: code, join });
  }

  private async joinWith(): Promise<void> {
    const code = cleanRoomCode(this.codeInput?.value ?? '');
    if (code.length !== 5) {
      this.status = 'El código tiene 5 letras.';
      audio.sfx('denied');
      this.build();
      return;
    }
    if (this.target !== 'campana') {
      this.go(code, true);
      return;
    }
    // Campaña: que exista el restaurante (si no, se abriría uno vacío con ese código).
    this.busy = true;
    this.status = 'Buscando el restaurante…';
    this.build();
    try {
      const res = await fetch(apiUrl(`/api/restaurante/${code}`));
      const { exists } = (await res.json()) as { exists: boolean };
      this.busy = false;
      if (exists) return this.go(code, true);
      this.status = `No hay ningún restaurante con el código ${code}.`;
    } catch {
      this.busy = false;
      this.status = 'No se pudo conectar con el servidor.';
    }
    audio.sfx('denied');
    this.build();
  }

  private build(): void {
    if (!sceneAlive(this)) return;
    this.children.removeAll(true);
    const { width: W, height: H } = this.scale;
    drawBackground(this);
    const s = clamp(Math.min(W / 480, H / 760), 0.7, 1.3);
    const boxW = Math.min(W - 32, 440);
    const x0 = W / 2 - boxW / 2;
    const campaign = this.target === 'campana';
    let y = 24 * s;
    txt(this, W / 2, y, campaign ? 'Tu restaurante' : this.target === 'versus' ? 'Versus con amigos' : `Desafío · ${this.modo} jugadores`, 30 * s, {
      color: '#ff8a3d',
      stroke: '#2b1d14',
      strokeThickness: 7 * s,
    }).setOrigin(0.5, 0);
    y += 52 * s;

    // Crear (o seguir con el restaurante de siempre)
    const mine = savedRestaurant();
    if (campaign && mine) {
      new Button(this, W / 2, y + 30 * s, {
        w: boxW,
        h: 60 * s,
        color: COLORS.green,
        label: `Mi restaurante · ${mine}`,
        fontSize: 21 * s,
        onPress: () => this.go(mine, false),
      });
      y += 72 * s;
    }
    new Button(this, W / 2, y + 28 * s, {
      w: boxW,
      h: 56 * s,
      color: campaign && mine ? 0x8d6e63 : COLORS.green,
      label: campaign ? (mine ? 'Abrir otro restaurante' : 'Abrir mi restaurante') : 'Crear sala',
      fontSize: 19 * s,
      onPress: () => this.go(newRoomCode(), false),
    });
    y += 66 * s;
    // Partida rápida: con quien esté buscando ahora mismo (no hace falta código).
    if (!campaign) {
      new Button(this, W / 2, y + 24 * s, {
        w: boxW,
        h: 48 * s,
        color: COLORS.blue,
        label: 'Partida rápida con desconocidos',
        fontSize: 17 * s,
        onPress: () => {
          this.codeInput?.destroy();
          this.codeInput = null;
          this.scene.start('lobby', { modo: this.modo, versus: this.target === 'versus', publica: true });
        },
      });
      y += 58 * s;
    }
    txt(this, W / 2, y, campaign ? 'Tus amigos se unen con el código del restaurante.' : 'Te dará un código para que tus amigos se unan.', 13 * s, {
      color: '#fff4dcaa',
      align: 'center',
      wordWrap: { width: boxW },
    }).setOrigin(0.5, 0);
    y += 40 * s;

    // Unirse con un código
    const g = this.add.graphics();
    const panelH = 150 * s;
    pixelPanel(g, x0, y, boxW, panelH);
    txt(this, W / 2, y + 12 * s, campaign ? 'Unirse al restaurante de un amigo' : 'Unirse con un código', 17 * s).setOrigin(0.5, 0);
    this.codeInput ??= new NameInput('', () => void this.joinWith(), () => this.scene.start('menu'), 5, false);
    this.codeInput.el.setAttribute('aria-label', 'Código');
    this.codeInput.el.style.textTransform = 'uppercase';
    this.codeInput.el.placeholder = 'ABCDE';
    this.codeInput.place(this, x0 + boxW / 2 - 90 * s, y + 42 * s, 180 * s, 44 * s, 26 * s);
    const bw = campaign ? Math.min(200 * s, boxW - 40) : Math.min(150 * s, (boxW - 50) / 2);
    new Button(this, campaign ? W / 2 : W / 2 - bw / 2 - 6, y + panelH - 30 * s, {
      w: bw,
      h: 42 * s,
      color: this.busy ? 0x8a8a8a : COLORS.blue,
      label: 'Unirse',
      fontSize: 18 * s,
      onPress: () => !this.busy && void this.joinWith(),
    });
    // Mirar una partida de amigos (espectador).
    if (!campaign)
      new Button(this, W / 2 + bw / 2 + 6, y + panelH - 30 * s, {
        w: bw,
        h: 42 * s,
        color: 0x8d6e63,
        label: 'Solo mirar',
        fontSize: 18 * s,
        onPress: () => {
          const code = cleanRoomCode(this.codeInput?.value ?? '');
          if (code.length !== 5) {
            this.status = 'El código tiene 5 letras.';
            this.build();
            return;
          }
          this.codeInput?.destroy();
          this.codeInput = null;
          this.scene.start('mirar', { sala: code });
        },
      });
    y += panelH + 14 * s;
    if (this.status) {
      txt(this, W / 2, y, this.status, 15 * s, { color: '#ffc93c', align: 'center', wordWrap: { width: boxW } }).setOrigin(0.5, 0);
      y += 30 * s;
    }
    new Button(this, W / 2, Math.min(H - 40 * s, y + 34 * s), {
      w: Math.min(200, boxW),
      h: 48 * s,
      color: COLORS.orange,
      label: 'Volver',
      fontSize: 18 * s,
      onPress: () => this.scene.start('menu'),
    });
  }
}
