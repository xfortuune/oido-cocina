import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { matchMaker, Server, WebSocketTransport } from 'colyseus';
import { ROOM_NAME } from '@hora-punta/shared';
import { discordConfig, exchangeCode } from './discord.ts';
import { KitchenRoom } from './KitchenRoom.ts';
import { getRanking, getVersusRanking } from './ranking.ts';
import { campaignExists, DATA_DIR } from './campaignStore.ts';
import { funnel, record } from './telemetry.ts';

// Un único .env en la raíz del proyecto, compartido con el cliente (ver .env.example).
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  // Sin .env: se usan las variables del entorno (por ejemplo, las del hosting).
}

// En desarrollo, SERVER_PORT y no PORT: algunas herramientas (y Vite) usan PORT para el cliente.
// En producción (npm start) también vale PORT, que es lo que dan la mayoría de hostings.
const production = process.argv.includes('--produccion');
const port = Number(process.env.SERVER_PORT ?? (production ? process.env.PORT : undefined) ?? 2567);
const clientDist = fileURLToPath(new URL('../../client/dist', import.meta.url));
const GAME_VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

const server = new Server({
  transport: new WebSocketTransport(),
  greet: false,
  express: (app) => {
    app.use(express.json());
    // Las versiones para tiendas (Android, itch.io) cargan el juego desde otro sitio: se permite pedir la API.
    app.use((req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') res.sendStatus(204);
      else next();
    });

    app.get('/health', (_req, res) => {
      // Commit desplegado (Railway lo da en RAILWAY_GIT_COMMIT_SHA), para comprobar qué versión está en marcha.
      res.json({ ok: true, version: GAME_VERSION, commit: (process.env.RAILWAY_GIT_COMMIT_SHA ?? '').slice(0, 7) || null });
    });

    // Paso del login de la Actividad: el cliente manda el código de authorize() y recibe el token.
    app.post('/api/token', async (req, res) => {
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      if (!code) {
        res.status(400).json({ error: 'Falta el código' });
        return;
      }
      try {
        res.json({ access_token: await exchangeCode(code) });
      } catch (err) {
        console.error('[discord]', err instanceof Error ? err.message : err);
        // 400 y no 5xx: un túnel o proxy (Cloudflare) cambiaría un 5xx por su propia página de error.
        res.status(400).json({ error: 'No se pudo validar con Discord' });
      }
    });

    // ¿Existe el restaurante de este código? (para unirse al de un amigo sin crear uno vacío por error)
    app.get('/api/restaurante/:code', (req, res) => {
      const code = String(req.params.code ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
      res.json({ exists: code.length === 5 && campaignExists(`web-${code}`) });
    });

    // Estadísticas anónimas (ver client/src/telemetry.ts) y su resumen, solo con ADMIN_TOKEN.
    app.post('/api/t', (req, res) => {
      record(req.body);
      res.sendStatus(204);
    });
    app.get('/api/embudo', (req, res) => {
      const token = process.env.ADMIN_TOKEN;
      if (!token || req.query.token !== token) {
        res.status(403).json({ error: 'Hace falta ADMIN_TOKEN' });
        return;
      }
      res.json(funnel(Number(req.query.dias) || 30));
    });

    // Partida rápida: una sala pública con sitio que aún no haya empezado, o una nueva.
    app.get('/api/buscar', async (req, res) => {
      const juego = req.query.juego === 'versus' ? 'versus' : 'desafio';
      const modo = Math.max(2, Math.min(4, Number(req.query.modo) || 2));
      const rooms = await matchMaker.query({ name: ROOM_NAME });
      const open = rooms.find((r) => r.metadata?.publica && r.metadata.abierta && r.metadata.juego === juego && (juego === 'versus' || r.metadata.modo === modo));
      res.json({ sala: open?.metadata.sala ?? `publica-${juego}-${modo}-${Math.random().toString(36).slice(2, 8)}` });
    });

    // Ranking de récords de un grupo (servidor o canal de Discord).
    app.get('/api/ranking', (req, res) => {
      const grupo = String(req.query.grupo ?? '');
      res.json(req.query.tipo === 'versus' ? getVersusRanking(grupo) : getRanking(grupo));
    });

    // En producción el mismo servidor sirve el juego compilado (npm run build).
    if (existsSync(clientDist)) app.use(express.static(clientDist));
  },
});

// Una sala por "sala": en Discord, una por instancia de la Actividad (todos los del canal de voz juntos).
server.define(ROOM_NAME, KitchenRoom).filterBy(['sala', 'juego']);

await server.listen(port);
const { clientId, clientSecret, requireDiscord } = discordConfig();
console.log(`🍔 Servidor de ¡Oído, Cocina! v${GAME_VERSION} escuchando en http://localhost:${port}`);
if (!clientId || !clientSecret) console.log('   (sin VITE_DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET: solo modo navegador)');
if (requireDiscord) console.log('   REQUIRE_DISCORD=1: solo se puede entrar desde Discord');
// Dónde se guardan campañas, perfiles y rankings; en Railway sin Volume se pierden en cada despliegue.
console.log(`   Datos guardados en ${DATA_DIR}`);
if (process.env.RAILWAY_ENVIRONMENT && !process.env.DATA_DIR && !process.env.RAILWAY_VOLUME_MOUNT_PATH)
  console.log('   ⚠ Sin Volume en Railway: campañas, perfiles y ranking se borran en cada despliegue. Añade un Volume (por ejemplo en /data).');
