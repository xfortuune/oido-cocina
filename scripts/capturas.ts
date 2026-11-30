// Capturas y vídeo para Google Play e itch.io. Tres bots juegan una partida de verdad en el servidor y el
// navegador la mira como espectador en «modo captura» (sin barra de espectador, con los controles dibujados).
//   npm run dev        (en otra terminal: servidor y cliente)
//   npx tsx scripts/capturas.ts
// Deja en marketing/salida/: capturas en vertical y horizontal (1080 × 1920 y 1920 × 1080), un vídeo de la
// partida (.webm), la imagen destacada de Google Play (1024 × 500) y la portada de itch.io (630 × 500).
import { mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { Client, type Room } from '@colyseus/sdk';
import { chromium, type Page } from 'playwright';
import { KitchenSim, kitchenFor, ROOM_NAME, type RoomInfo, type SimSnapshot } from '../shared/src/index.ts';
import { Bot } from './bot-ai.ts';

const SERVER = process.env.SERVIDOR ?? 'http://localhost:2567';
const WEB = process.env.WEB ?? 'http://localhost:5173';
const OUT = new URL('../marketing/salida/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Un bot conectado: copia local de la cocina (con las instantáneas) y la inteligencia de bot-ai.ts. */
async function netBot(name: string, opts: Record<string, unknown>, index: number): Promise<{ room: Room; info: () => RoomInfo | null; stop: () => void }> {
  const room = await new Client(SERVER).joinOrCreate(ROOM_NAME, { name, look: { apron: Math.floor(Math.random() * 8), hat: ['gorro', 'gorra', 'panuelo', 'bigote'][Math.floor(Math.random() * 4)] }, ...opts });
  let info: RoomInfo | null = null;
  let sim: KitchenSim | null = null;
  let bot: Bot | null = null;
  room.onMessage('room', (i: RoomInfo) => {
    info = i;
    if (i.phase !== 'playing') {
      sim = null;
      bot = null;
    }
  });
  room.onMessage('snap', (snap: SimSnapshot) => {
    if (!sim) {
      sim = new KitchenSim(undefined, undefined, info?.mejoras ?? [], kitchenFor(info?.mejoras ?? []));
      sim.moveOnTick = false;
      bot = new Bot(sim, room.sessionId, 0.35, () => {
        const p = sim!.players.get(room.sessionId)!;
        room.send('interact', { x: p.x, y: p.y, fx: p.fx, fy: p.fy, moving: false });
      }, index);
    }
    sim.applySnapshot(snap, room.sessionId);
  });
  for (const t of ['events', 'summary', 'emote', 'perfil', 'logro', 'vs', 'bought', 'sorpresa', 'unlock']) room.onMessage(t, () => {});
  room.send('hello');
  const timer = setInterval(() => {
    if (!sim || !bot) return;
    bot.update(0.05);
    const p = sim.players.get(room.sessionId);
    if (p) room.send('input', { x: p.x, y: p.y, fx: p.fx, fy: p.fy, moving: true });
  }, 50);
  return { room, info: () => info, stop: () => clearInterval(timer) };
}

async function spectator(page: Page, sala: string): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('horaPunta.tutorial', 'hecho'));
  await page.goto(`${WEB}/?captura`);
  await page.waitForTimeout(1500);
  await page.evaluate((code) => (window as unknown as { horaPunta: { scene: { getScene: (k: string) => { scene: { start: (k: string, d: unknown) => void } } } } }).horaPunta.scene.getScene('menu').scene.start('mirar', { sala: code }), sala);
}

async function main(): Promise<void> {
  const sala = `CAP${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const nivel = Number(process.env.NIVEL ?? 7);
  const opts = { sala, modo: 3, nivel, turno: 75, estilo: 'libre' };
  const bots = [await netBot('Lola', opts, 0), await netBot('Toni', opts, 1), await netBot('Nuria', opts, 2)];
  await wait(500);

  const browser = await chromium.launch();
  const portrait = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const landscapeCtx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, recordVideo: { dir: OUT, size: { width: 1280, height: 720 } } });
  const landscape = await landscapeCtx.newPage();
  await spectator(portrait, sala);
  await spectator(landscape, sala);
  await wait(1500);
  bots[0].room.send('start');
  // Que se llene la cocina antes de las capturas.
  await wait(18000);
  await portrait.screenshot({ path: `${OUT}vertical-1.png` });
  await landscape.screenshot({ path: `${OUT}horizontal-1.png` });
  // Solo la cocina (antes de los eventos), para el fondo de la imagen destacada.
  const hud = (visible: boolean) =>
    landscape.evaluate((v) => (window as unknown as { horaPunta: { scene: { getScene: (k: string) => { scene: { setVisible: (b: boolean) => void } } } } }).horaPunta.scene.getScene('hud').scene.setVisible(v), visible);
  await hud(false);
  await landscape.waitForTimeout(100);
  await landscape.screenshot({ path: `${OUT}cocina.png`, clip: { x: 178, y: 122, width: 286, height: 236 } });
  await hud(true);
  await wait(14000);
  await portrait.screenshot({ path: `${OUT}vertical-2.png` });
  await landscape.screenshot({ path: `${OUT}horizontal-2.png` });
  await wait(12000);
  await landscape.screenshot({ path: `${OUT}horizontal-3.png` });
  await landscapeCtx.close();
  for (const b of bots) {
    b.stop();
    await b.room.leave();
  }
  // El vídeo queda con un nombre al azar: se renombra.
  const video = readdirSync(OUT).find((f) => f.endsWith('.webm') && !f.startsWith('partida'));
  if (video) renameSync(`${OUT}${video}`, `${OUT}partida.webm`);

  // Menú y «Tu cocinero» en vertical.
  const menu = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await menu.addInitScript(() => {
    localStorage.setItem('horaPunta.tutorial', 'hecho');
    localStorage.setItem('horaPunta.look', JSON.stringify({ apron: 2, hat: 'calabaza', skin: 1, hair: 3, beard: 'barba', pattern: 'rayas' }));
  });
  await menu.goto(WEB);
  await menu.waitForTimeout(1500);
  await menu.screenshot({ path: `${OUT}vertical-menu.png` });

  // Imagen destacada (1024 × 500) y portada de itch.io (630 × 500): una captura de fondo y el título en pixel art.
  const font = readFileSync(new URL('../node_modules/@fontsource/jersey-15/files/jersey-15-latin-400-normal.woff2', import.meta.url)).toString('base64');
  const bg = readFileSync(`${OUT}cocina.png`).toString('base64');
  const art = await browser.newPage();
  for (const [file, w, h] of [['destacada-google-play.png', 1024, 500], ['portada-itch.png', 630, 500]] as const) {
    await art.setViewportSize({ width: w, height: h });
    await art.setContent(`<!doctype html><html><head><style>
      @font-face { font-family: J; src: url(data:font/woff2;base64,${font}); }
      body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; font-family: J; image-rendering: pixelated;
        background: #3a2a1e url(data:image/png;base64,${bg}) center / cover; }
      .shade { position: absolute; inset: 0; background: linear-gradient(transparent 25%, #2b1d14f0 80%); }
      h1 { position: absolute; left: 0; right: 0; bottom: ${h * 0.16}px; margin: 0; text-align: center; color: #ff8a3d;
        font-size: ${Math.round(w * 0.105)}px; letter-spacing: 2px; -webkit-text-stroke: ${Math.round(w * 0.008)}px #2b1d14; paint-order: stroke fill; }
      p { position: absolute; left: 0; right: 0; bottom: ${h * 0.06}px; margin: 0; text-align: center; color: #fff4dc; font-size: ${Math.round(w * 0.04)}px; }
    </style></head><body><div class="shade"></div><h1>¡OÍDO, COCINA!</h1><p>Cocina con tus amigos en Mordiscos Mandarina</p></body></html>`);
    await art.waitForTimeout(300);
    await art.screenshot({ path: `${OUT}${file}` });
  }
  await browser.close();
  console.log(`Listo: ${readdirSync(OUT).join(', ')}`);
  process.exit(0);
}

void main();
