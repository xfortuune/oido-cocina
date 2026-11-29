import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';

/** Versión y commit con los que se compila (para comprobar qué hay desplegado). */
function buildVersion(): string {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  let commit = process.env.RAILWAY_GIT_COMMIT_SHA ?? '';
  if (!commit) {
    try {
      commit = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      commit = '';
    }
  }
  return commit ? `v${version} · ${commit.slice(0, 7)}` : `v${version}`;
}

export default defineConfig(({ mode }) => {
  // El .env está en la raíz del proyecto, compartido con el servidor.
  const env = loadEnv(mode, '..', '');
  const tunnel = env.DISCORD_TUNNEL === '1';
  // Versión para tiendas (Android, itch.io): rutas relativas, otra carpeta y el servidor en una dirección fija.
  const standalone = mode === 'standalone';
  const serverUrl = env.VITE_SERVER_URL || (standalone ? 'https://oido-cocina-game.up.railway.app' : '');

  return {
    envDir: '..',
    base: standalone ? './' : '/',
    define: {
      __VERSION__: JSON.stringify(buildVersion()),
      'import.meta.env.VITE_SERVER_URL': JSON.stringify(serverUrl),
    },
    // Phaser ocupa ~1,5 MB minificado; no merece la pena trocearlo.
    build: { chunkSizeWarningLimit: 2000, outDir: standalone ? 'dist-standalone' : 'dist' },
    server: {
      port: 5173,
      // Accesible desde el móvil en la misma red Wi-Fi (http://IP-del-PC:5173)
      host: true,
      // Dentro de Discord la página llega por el túnel de cloudflared (*.trycloudflare.com).
      allowedHosts: true,
      // A través del túnel la recarga en caliente va por HTTPS (443), no por el puerto local.
      hmr: tunnel ? { clientPort: 443 } : undefined,
      // El cliente habla con el servidor en el mismo origen, como hará dentro de Discord.
      proxy: {
        '/api': 'http://localhost:2567',
        '/colyseus': {
          target: 'http://localhost:2567',
          ws: true,
          rewrite: (path) => path.replace(/^\/colyseus/, ''),
        },
      },
    },
  };
});
