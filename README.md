# ¡Oído, Cocina! 🍔

Juego cooperativo de hamburguesería en **pixel art** para jugar con amigos como **Actividad de Discord**.
De 1 a 4 cocineros se mueven por la cocina de *Mordiscos Mandarina* (una hamburguesería inventada)
a lo largo de 20 niveles cada vez más rápidos: cajas de ingredientes, plancha, freidora, bebidas, mesa de montaje y pase.

> **Estado actual: Fase 4 (en curso)**: 20 niveles de dificultad creciente, en el navegador y como Actividad de Discord.

## Requisitos

- Node.js 20 o superior (probado con Node 26)
- npm

## Probar en el navegador

```bash
npm install
npm run dev
```

Arranca dos cosas a la vez:

- **Cliente** (Vite + Phaser) en <http://localhost:5173>
- **Servidor** (Colyseus) en el puerto 2567. El cliente le habla a través de `/colyseus` en el mismo origen (Vite hace de proxy), igual que hará dentro de Discord.

**Jugar con varios:** elige en el menú cuántos sois y abre el juego en varias pestañas o dispositivos con la misma sala, por ejemplo
<http://localhost:5173/?sala=amigos>. Sin `?sala=` todos entran en la sala `local`.
Desde el móvil, usa la dirección «Network» que muestra Vite (por ejemplo `http://192.168.1.50:5173/?sala=amigos`).

**Turno corto para pruebas:** añade `&turno=20` (20 segundos). Lo decide quien crea la sala.
Los bots también pueden empezar en otro nivel con la opción `nivel` (solo para pruebas).

**Prueba automática con bots** (con `npm run dev` en marcha, en otra terminal):

```bash
node scripts/prueba-bots.mjs
```

Dos bots entran en una sala, se reparten los puestos, cocinan, toman nota, se pasan cosas y terminan un turno; luego un bot solo cocina dos hamburguesas, supera un nivel, elige habilidad, pasa por la tienda, pierde la siguiente ronda y entra en el ranking (tarda unos 2 minutos); el script marca cada paso con ✅ o ❌.

## Jugar en Discord (Actividad)

Dentro de Discord, el juego coge tu **nombre y avatar** de tu cuenta y mete en la misma partida a todos los
que abran la Actividad en el **mismo canal de voz** (una sala por instancia de la Actividad).
Fuera de Discord sigue funcionando en el navegador como hasta ahora.

### 1. Crear la aplicación en el Discord Developer Portal

1. Entra en <https://discord.com/developers/applications> y pulsa **New Application**. Ponle nombre (por ejemplo *¡Oído, Cocina!*).
2. En **OAuth2**:
   - Copia el **Client ID**.
   - Pulsa **Reset Secret** y copia el **Client Secret**. Discord solo te lo enseña una vez.
   - En **Redirects**, si te pide una URL, añade `https://127.0.0.1` (la Actividad no la usa, pero el formulario la pide).
3. En la raíz del proyecto, copia `.env.example` como `.env` y rellénalo:

   ```bash
   cp .env.example .env
   ```

   ```env
   VITE_DISCORD_CLIENT_ID=tu_client_id
   DISCORD_CLIENT_SECRET=tu_client_secret
   ```

   El secreto **no se sube a git** (`.env` está en `.gitignore`) y solo lo usa el servidor, nunca el navegador.

### 2. Activar las Actividades

En el portal, dentro de tu aplicación:

1. **Activities → Settings** → marca **Enable Activities**. Discord crea solo el comando de entrada «Launch».
2. En esa misma página, en **Supported Platforms**, marca **Web**, **iOS** y **Android**. Si no marcas una plataforma, la Actividad no aparece en ella.

### 3. Probarlo en Discord durante el desarrollo con cloudflared

Discord carga la Actividad desde una URL pública con HTTPS. Mientras desarrollas, `cloudflared` crea un
túnel gratuito hasta tu PC.

1. Instala cloudflared, por ejemplo en Windows:

   ```bash
   winget install --id Cloudflare.cloudflared
   ```

   En macOS: `brew install cloudflared`. En Linux, mira <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/>.
2. En el `.env`, activa el modo túnel para que la recarga en caliente de Vite funcione a través de HTTPS:

   ```env
   DISCORD_TUNNEL=1
   ```

3. Arranca el juego y, en otra terminal, el túnel:

   ```bash
   npm run dev
   ```

   ```bash
   cloudflared tunnel --url http://localhost:5173
   ```

   cloudflared muestra una dirección del estilo `https://palabras-al-azar.trycloudflare.com`.
4. **URL Mapping:** en el portal, ve a **Activities → URL Mappings** y pon en el mapeo raíz:

   | PREFIX | TARGET |
   |---|---|
   | `/` | `palabras-al-azar.trycloudflare.com` |

   Pon el TARGET **sin `https://`**. No hacen falta más mapeos: el juego, `/api/token` y la conexión
   del multijugador (`/colyseus`) van todos por esa misma dirección, y Vite los reparte. Los avatares de
   `cdn.discordapp.com` los permite Discord sin mapeo.

   ⚠️ La dirección de `trycloudflare.com` **cambia cada vez que reinicias cloudflared**. Cuando la reinicies, actualiza el mapeo.
5. **Abrir la Actividad:**
   - Activa el **Modo desarrollador** en Discord: *Ajustes de usuario → Avanzado → Modo desarrollador*.
   - Entra en un canal de voz de un servidor y pulsa el botón de **Actividades** (el cohete).
   - Elige *¡Oído, Cocina!*.

   La primera vez Discord te pide permiso para compartir tu cuenta con la aplicación.

Si algo falla, la consola de Discord ayuda: en escritorio, `Ctrl+Shift+I` (Windows) o `Cmd+Option+I` (macOS)
abre las herramientas de desarrollo. Los errores de conexión también aparecen en la pantalla de la sala.

### 4. Añadir a tus amigos como testers

Mientras la Actividad no esté distribuida, Discord solo deja abrirla a **ti y a los miembros del equipo de desarrollo**
de la aplicación. Para que tus amigos puedan jugar:

1. En el portal, ve a **Teams → New Team** y crea un equipo.
2. Invita a tus amigos al equipo con su nombre de usuario de Discord. Tienen que aceptar la invitación; Discord puede pedirles verificación en dos pasos.
3. En tu aplicación, en **General Information**, usa **Transfer App to Team** para pasarla a ese equipo.
4. Cada amigo activa el **Modo desarrollador** en su Discord. Ya pueden abrir la Actividad desde el canal de voz como en el paso 3.5.

Si en tu portal aparece una pestaña **App Testers** dentro de la aplicación, también puedes añadirlos desde ahí.
Las opciones del portal cambian a menudo: si no ves alguna de estas, busca «Teams» en la documentación de Discord.

### 5. Desplegarlo cuando esté terminado

Cuando no quieras depender de tu PC, sube el juego a un servidor Node con WebSockets y HTTPS
(Railway, Render, Fly.io o un VPS propio). En producción, el mismo servidor sirve el juego compilado,
el endpoint `/api/token` y el multijugador, todo en un único puerto.

1. Comandos en el hosting:

   ```bash
   npm install
   npm run build
   ```

   ```bash
   npm start
   ```

   `npm start` usa el puerto `PORT` que da el hosting, o `SERVER_PORT` si lo defines.
2. Variables de entorno en el hosting, en lugar del `.env`:

   | Variable | Valor |
   |---|---|
   | `VITE_DISCORD_CLIENT_ID` | tu Client ID (tiene que estar ya en el `npm run build`) |
   | `DISCORD_CLIENT_SECRET` | tu Client Secret |
   | `REQUIRE_DISCORD` | `1` (solo se entra desde Discord; sin invitados por navegador) |

3. En **Activities → URL Mappings**, cambia el mapeo raíz `/` a tu dominio (por ejemplo `hora-punta.up.railway.app`, sin `https://`).
4. Comprueba que `https://tu-dominio/health` responde `{"ok":true}`.

El estado de las partidas vive en la memoria del servidor (Colyseus, un solo proceso). Basta de sobra para
jugar con amigos; si el servidor se reinicia, las partidas en curso se pierden.

Para que la Actividad la pueda usar **cualquiera** (no solo tu equipo) hay que pasar por el proceso de
distribución y verificación de Discord. Para jugar con tus amigos no hace falta.

## Publicarlo en Railway

Un solo servicio de Railway hace todo: sirve el juego, el login de Discord (`/api/token`), el ranking y el
multijugador (WebSockets), por el mismo puerto. No hace falta port forwarding ni un segundo servicio.

1. **New Project → Deploy from GitHub repo** → `oido-cocina`, rama `main`, carpeta raíz del repositorio.
   `railway.json` ya le dice cómo compilar (`npm run build`) y arrancar (`npm start`), con comprobación en `/health`.
   También le dice que despliegue con **cualquier** cambio del repositorio (`watchPatterns`). Si en Railway hay
   *Watch Paths* puestas a mano (por ejemplo solo `server/`), bórralas: los cambios del cliente no se desplegarían.
2. **Variables**:
   - `VITE_DISCORD_CLIENT_ID`: el ID de la aplicación (se usa al compilar).
   - `DISCORD_CLIENT_SECRET`: el secreto de OAuth2.
   - `REQUIRE_DISCORD=1` (opcional): solo se puede entrar desde Discord.
   - `DATA_DIR=/data` con un **Volume** montado en `/data`, para que las campañas y el ranking no se borren en cada despliegue.
   - No pongas `PORT` ni `SERVER_PORT`: Railway da el puerto y el servidor lo usa.
3. **Settings → Networking → Generate Domain**: te da una dirección como `oido-cocina-production.up.railway.app`.
   Ábrela en el navegador para probar (tú y tus amigos, con `?sala=algo` para jugar juntos).
4. En el Developer Portal de Discord, **Activities → URL Mappings**: prefijo `/` → esa dirección (sin `https://`).


## Campaña: vuestro restaurante

Desde el menú, **Campaña** abre el restaurante del grupo: uno por servidor de Discord (en el navegador, uno por
`?sala=`). Se guarda en el servidor y cualquiera puede gestionarlo; los cambios se ven en directo.

Cada día tiene tres partes:

1. **Mañana (gestión)**, en pestañas:
   - **Hoy**: clientes previstos, cuántas hamburguesas da la despensa, avisos (lo que caduca, lo que falta), el equipo,
     el modo rol o libre y los puestos.
   - **Despensa**: comprar paquetes de pan, carne, queso, lechuga, tomate, bacon, patatas y refresco. El precio cambia
     cada día («barato hoy» / «caro hoy») y cada cosa caduca (la lechuga a los 2 días, la carne a los 3…).
   - **Carta**: qué hamburguesas se ofrecen y a qué precio (de la mitad al triple del normal). Más barato atrae más
     clientes; demasiado caro los espanta y baja la reputación. Las recetas nuevas se **aprenden** pagando.
   - **Personal**: contratar y despedir. Cada uno cobra un sueldo diario y da un efecto pasivo:
     camarero (12, toma nota solo y los clientes esperan un 10 % más), pinche (10, todo tarda un 50 % más en quemarse),
     ayudante (10, patatas y bebidas un 25 % antes), repartidor (14, pedidos a domicilio al cerrar según la reputación,
     un 20 % más caros y con ingredientes de la despensa) y encargado (12, la despensa un 20 % más barata).
   - **Local**: mejoras permanentes de **cocina** (tercera plancha, plancha de hierro, freidora industrial, dispensador,
     extintor, cámara frigorífica que alarga la caducidad un día, y las reformas de El Barrio: ampliación y gran
     cocina) y **decoración** (terraza, tarro de propinas, plantas,
     cuadros, música, neón y mesas, que atraen más clientes).
   - **Banco**: pedir préstamos (3 % de interés al día) y devolverlos.
   Cuando todos pulsan «¡Abrir!», empieza el servicio.
2. **Servicio**: la cocina de siempre, pero cada caja tiene las **unidades reales** de la despensa (si se acaba la carne,
   no hay más hasta mañana), solo se piden platos de la carta y se cobra a vuestros precios. La gente que viene depende
   de los precios, la reputación y el día de la semana (el fin de semana, más).
3. **Cierre**: ventas, propinas, multas, repartos, compras, alquiler (10; 35 con El Puerto), sueldos, intereses, lo caducado y la reputación.
   La reputación sube si se atiende bien a la mayoría y baja si se pierden muchos clientes (±6 al día como mucho).
   Si el día acaba en negativo, el banco presta lo que falte con un 10 % de comisión; con más de **400 de deuda**,
   **bancarrota**: se empieza de nuevo (se guarda el mejor día en el «salón de la fama»).

### Progresión: capítulos, encargos, concurso y formación

- **Capítulos** (pestaña Misiones), con historia, objetivos y recompensa:
  1. *El puesto del barrio*: llegar al día 8 y devolver toda la deuda (+60).
  2. *La hora punta*: reputación 65, un empleado, 60 hamburguesas y 2 encargos del tablón (+120).
  3. *El concurso del barrio*: saber 4 recetas, ganar un concurso y tener 300 monedas (+200).
  4. *El segundo local*: abrir El Puerto, tener 3 empleados y servir 150 hamburguesas (+300).
  5. *La guerra de las hamburguesas*: más reputación que Mega Mordisco, ganar la Gran Final y tener 2000 monedas
     (+500). Es el **final**: después se puede seguir jugando libre.
- **El Puerto** (desde el capítulo 4, 500): segundo local con **otra cocina** (bebidas y freidoras a la izquierda,
  planchas a la derecha, dos mesas de montaje y dos tramos de pase), un 40 % más de gente y 25 más de alquiler al día.
  Cada mañana se elige en qué local se cocina.
- **Mega Mordisco**, la cadena rival (desde el capítulo 4): su reputación sube cada día y, si os supera, os quita hasta
  un 30 % de los clientes. En el capítulo 5 el concurso del domingo es la **Gran Final** (más difícil, premio 300).
- **Tablón de encargos** (desde el capítulo 2): dos por mañana; se acepta uno para el servicio de ese día
  (boda, crítico, festival, inspección sanitaria, excursión del colegio). Bien: dinero y reputación; mal: -2 de reputación.
- **Concurso de cocina, los domingos**: en lugar del servicio normal, un nivel del Desafío (cada vez más difícil) con
  objetivo de pedidos e ingredientes del patrocinador. Ganar da 100 y +5 de reputación; perder, 20 de consolación.
- **Formación** (Personal → Vuestros cocineros): cada servicio da experiencia según lo que aporta cada uno; cada 40,
  un punto para aprender para siempre una habilidad del Desafío. Se guarda por cuenta de Discord (en el navegador,
  por nombre) y se conserva aunque el restaurante quiebre.

La lógica está en `shared/src/campaign.ts` y `shared/src/progress.ts`.

**Equilibrado:** `npx tsx scripts/simular-campana.ts` simula muchas campañas con distintos niveles de juego (la parte de
los clientes que se atiende). Con los números actuales, atendiendo a 3 de cada 4 la campaña se completa hacia el día 35.

**Guardado en Railway:** monta un **Volume** en `/data` y añade la variable `DATA_DIR=/data`. Ahí se guardan las campañas
y el ranking; sin volumen se borrarían en cada despliegue.


### Tiempo, estaciones y festivos

Cada estación dura dos semanas (primavera, verano, otoño, invierno) y cada día tiene su tiempo, que se ve en «Hoy»
junto a la previsión de mañana, en la calle durante el servicio (lluvia, nieve, calor) y en el cierre:

| Tiempo  | Efecto |
|---------|--------|
| Sol     | algo más de gente y bebidas; con terraza, un 10 % más |
| Nublado | un día normal |
| Lluvia  | 20 % menos gente, pero los repartos a domicilio ×1,75 |
| Calor   | todo el mundo pide bebida (×1,7) y menos patatas |
| Frío    | más patatas, pocos refrescos, más repartos |
| Nieve   | casi nadie sale (−35 %); los repartos ×2 |

En verano hay turistas (+10 %). El sábado de la segunda semana de cada estación es festivo (Fiestas del barrio,
Noche de San Juan, Castañada, Nochevieja): un 35 % más de gente, propinas ×1,5 y banderines en la calle.
Todo sale del número de día (`shared/src/weather.ts`), así que es igual para todo el grupo.

### Proveedor de calidad

En la despensa cada ingrediente se puede comprar normal o **de calidad** (un 60 % más caro). Cuanta más parte de la
despensa sea de calidad al abrir, más propinas (hasta +60 %) y más reputación al cerrar (hasta +3). Compensa en días
de mucha gente o festivos; con lluvia, quizá no.

### Decisiones del barrio

Algunas mañanas (más o menos un día de cada tres, desde el día 3 y nunca en domingo) pasa algo en el barrio y hay que
elegir antes de abrir: el equipo de fútbol pide hamburguesas a mitad de precio, una influencer quiere comer gratis,
el vecino se queja del humo, los estudiantes piden descuento, un músico quiere tocar en la puerta, obras en la calle,
un lote de carne que caduca hoy, la fiesta del colegio, un gato en la puerta o un futbolista que quiere el local para él.
Unas cosas se notan al momento (dinero, reputación, despensa) y otras solo en el servicio de hoy (más o menos gente,
propinas, precios); algunas salen bien… o no. Están en `shared/src/barrio.ts`.

### Reseñas

Al cerrar cada día, dos o tres clientes dejan su reseña (con estrellas y autor: «Paqui, del 3.º B», «Lucía, 8 años»…)
según cómo fue: colas, pedidos equivocados, cosas quemadas, rachas, precios, calidad, el tiempo o el turno de noche.
Sirven de pista para mejorar. Están en `shared/src/reviews.ts`.

### Franquicias (Nueva partida+)

Con la campaña completada, en «Hoy» aparece **Abrir una franquicia**: se empieza de cero en otra ciudad con los
cocineros formados, las recetas aprendidas y dinero de la casa madre, pero más difícil (la cocina va 2 niveles por
delante en cada franquicia nueva):

| Ciudad | Cómo es |
|--------|---------|
| Puerto del Sol | siempre primavera o verano: turistas, calor y mucha bebida; más gente, alquiler ×1,3 |
| Villanieve | siempre otoño o invierno: frío, nieve y muchos repartos; algo menos de gente, alquiler más barato |
| Gran Capital | muchísima gente (+35 %), clientes con menos paciencia y alquiler ×2,5 |

Las ciudades completadas quedan en el salón de la fama.

### Personal con nombre y carácter

Cada empleado contratado tiene nombre y un carácter: **Incansable** (se cansa la mitad), **Simpático** (+1 de
reputación al día), **Ahorrador** (cobra 3 menos), **Dormilón** (algún día no viene) o **Veterano** (nunca pide
aumento). Trabajar cansa: con mucho cansancio no trabaja y, si llega al límite, se va. Se le pueden dar **dos días de
vacaciones** (cobra igual y vuelve descansado). Cada 10 días trabajados pide un **aumento** (+3 al día); si se le dice
que no, se cansa más. Todo se ve en «Personal» y las novedades salen en el cierre.

### Proveedores con contrato

En «Despensa → Proveedores» se firma una semana con un proveedor: **Low-Cost** (25 % más barato, pero uno de cada
cuatro días el camión no llega y no se puede comprar), **Hermanos Puntuales** (15 % más caro, todo dura un día más) o
**Huerta Ecológica** (30 % más caro, +2 de reputación al día). Sin contrato, el mercado del barrio.

### El Diario del Barrio

Cada lunes por la mañana sale el periódico: titular de la semana, servidos y resultado, el mejor día, la reputación
(y la del rival), un cotilleo del barrio y la previsión del tiempo de los siete días. Está en `shared/src/newspaper.ts`.

### Inspector de sanidad

Más o menos una vez por capítulo (la primera, el día 5) viene el inspector sin avisar; se sabe al empezar el
servicio. Según cómo vaya (perdidos, equivocados, quemados) pone una nota que se cuelga junto al pase y se ve en
«Hoy»: **A** (+12 % de clientes y +3 de reputación), **B** o **C** (−15 % de clientes y −3) hasta la siguiente visita.

## Android e itch.io

Además de Discord y el navegador, el juego se publica como **app de Android** (Capacitor) y como **juego HTML5 en
itch.io**. Las dos versiones son el mismo cliente compilado «para tiendas» (`npm run build:standalone`, en
`client/dist-standalone`): rutas relativas y el servidor en una dirección fija (`VITE_SERVER_URL`, por defecto
`https://oido-cocina-game.up.railway.app`). El servidor de Railway es el mismo para todos y permite peticiones desde
otros dominios (CORS).

Fuera de Discord no hay canal de voz que junte a la gente, así que las partidas con amigos usan **códigos de sala**
de 5 letras: uno pulsa «Crear sala» (o «Abrir mi restaurante» en la campaña), comparte el código y los demás lo
escriben en «Unirse con un código». El perfil, los logros y la formación van por dispositivo (un identificador
guardado en el móvil o el navegador). En solitario no hace falta código.

### Sin conexión y controles del móvil

- **Desafío en solitario sin conexión**: si el servidor no responde (sin internet, en el metro…), la partida va en el
  propio dispositivo (`client/src/offline.ts`, una «sala» local que hace lo mismo que el servidor: rondas,
  habilidades, tienda, caja sorpresa y ropa). Arriba pone «sin conexión». Cuentan el récord y la ropa comprada; los
  logros, el pase y el ranking se ganan jugando conectado. Con amigos, la campaña y el versus necesitan conexión.
- **Controles táctiles** al estilo de los juegos de acción del móvil: el joystick aparece donde pones el pulgar en la
  mitad izquierda (y te sigue si te pasas del borde) y toda la mitad derecha es el botón de acción. En horizontal,
  los controles van sobre la cocina y los iconos (pausa, gestos, sonido) en columna a la izquierda.

### Partida rápida y espectadores

- **Partida rápida con desconocidos** (Desafío de 2-4 o versus, fuera de Discord): en la pantalla de códigos,
  «Partida rápida con desconocidos». El servidor (`/api/buscar`) busca una sala pública que esté en la sala de espera y
  tenga sitio, o abre una nueva. Solo hay gestos, no chat libre.
- **Espectadores**: con el código de una sala, «Solo mirar» (Desafío o versus). Se ve la cocina en directo y, en vez del
  joystick, tres botones para animar: **propina** (+5 monedas, cada 20 s), **aplauso** (+2 de reputación, cada 10 s)
  o una trastada, **cliente con prisa** (cada 40 s). Los que cocinan ven quién ha sido. Hasta 8 espectadores por
  sala; el servidor ignora cualquier otra cosa que manden.

### Android

- El proyecto está en `client/android` (Capacitor 8). `npm run android` compila el juego y lo copia a la app; luego
  se abre `client/android` con Android Studio para probarlo en el móvil.
- En la app: pantalla completa, la pantalla no se apaga, «atrás» pausa la ronda (o vuelve al menú), se pausa al salir
  de la app, vibra al fallar y al servir perfecto, y el código de sala se comparte con el menú de Android.
- **GitHub Actions** (`.github/workflows/android.yml`) lo compila en cada cambio de `client/` o `shared/` y deja en la
  ejecución (pestaña *Actions → Android → Artifacts*) un **APK de prueba** para instalar a mano en el móvil.
- Para Google Play hace falta el **AAB firmado**. Una sola vez, crea el almacén de claves (¡guárdalo bien: sin él no
  se pueden publicar actualizaciones!):

  ```bash
  keytool -genkey -v -keystore oido-cocina.keystore -alias oido-cocina -keyalg RSA -keysize 2048 -validity 10000
  base64 -w0 oido-cocina.keystore   # este texto va en el secreto ANDROID_KEYSTORE_BASE64
  ```

  y añade en GitHub (*Settings → Secrets and variables → Actions*) los secretos `ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`oido-cocina`) y `ANDROID_KEY_PASSWORD`. A partir de ahí cada
  ejecución deja también el `.aab` listo para subir a Play Console (el número de versión sube solo).
- El identificador de la app es `com.mordiscosmandarina.oidococina` (`client/capacitor.config.ts`): **no se puede
  cambiar después de publicarla**.

### itch.io

- `.github/workflows/itch.yml` deja en cada ejecución el zip `oido-cocina-html5.zip`.
- En itch.io: *Create new project → Kind of project: HTML*, sube el zip y marca «This file will be played in the
  browser». En *Embed options*: tamaño 960 × 640 (o «Click to launch in fullscreen»), *Mobile friendly* y
  *Fullscreen button*.
- Para que se suba solo: crea una API key en itch.io (*Settings → API keys*) y ponla en el secreto `BUTLER_API_KEY`,
  y la variable `ITCH_GAME` con `tu-usuario/oido-cocina` (*Settings → Secrets and variables → Actions → Variables*).

## Equilibrio y estadísticas

- **Bot de equilibrio del Desafío** (`npx tsx scripts/bot-desafio.ts [partidas] [reflejos]`): juega de verdad cada
  nivel con la simulación real (anda, cocina, monta, entrega, repone y friega) y cuenta cuántos supera. Con
  `EQUIPO=1` juega con lo que tendría alguien a esa altura (mejoras, empleados y habilidades). Gracias a él, el
  Desafío en solitario tiene sus propias cifras: antes era imposible a partir del nivel 10; ahora alguien rápido sin
  mejoras llega al 12, y con la tienda bien aprovechada, al 20.
- **Estadísticas anónimas** para mejorar los primeros minutos: al abrir, pasos del tutorial, cada ronda (nivel,
  superada, servidos) y el modo elegido, con un identificador al azar de la instalación (sin nombres ni datos
  personales). Se guardan en `DATA_DIR/telemetria.jsonl` y se pueden desactivar en Pausa → Configuración. El resumen
  (embudo: cuántos acaban el tutorial, pasan el nivel 1, 3, 5…) está en `/api/embudo?token=…` con la variable de
  entorno `ADMIN_TOKEN` del servidor.
- La primera vez, el menú muestra **«¡Jugar ya!»**: Desafío en solitario con el tutorial, sin elegir nada.

## Tiendas: capturas, vídeo y fichas

- `npx tsx scripts/capturas.ts` (con `npm run dev` en marcha): tres bots juegan una partida de verdad y el navegador la
  graba como espectador en «modo captura» (`?captura`). Deja en `marketing/salida/` capturas en vertical
  (1080 × 1920) y horizontal (1920 × 1080), el vídeo de la partida (`partida.webm`), la imagen destacada de Google Play
  (1024 × 500) y la portada de itch.io (630 × 500). Las elegidas están en `marketing/capturas/`.
- Textos de las fichas: `marketing/google-play.md` (nombre, descripciones, clasificación de contenido y formulario de
  seguridad de los datos) y `marketing/itch.md`.
- Política de privacidad: `client/public/privacidad.html`, servida en `/privacidad.html` (enlace en el menú).

## Cómo se juega

### Modos

En el menú principal eliges cuántos vais a jugar:

- **1 jugador**: partida privada, sin sala de espera. Llevas todos los puestos y **los clientes dicen
  directamente lo que quieren** (no hace falta tomar nota).
- **2, 3 o 4 jugadores**: se abre la sala y el turno no puede empezar hasta que estéis todos. Los puestos
  se reparten solos según cuántos seáis, y en la sala se pueden cambiar tocando una tarjeta. También se
  puede cambiar ahí el número de jugadores (botones 2, 3 y 4), por ejemplo si en Discord lo eligió otro.
  Con más cocineros llegan más clientes (un 12 % más por cada uno).

| Jugadores | Reparto automático |
|---|---|
| 2 | Caja + Montaje · Plancha + Freidora y bebidas |
| 3 | Caja + Montaje · Plancha · Freidora y bebidas |
| 4 | Un puesto cada uno |

En PC también puedes elegir el modo con las teclas 1-4.

### Puestos

Solo puedes usar los puestos que son tuyos: la casilla que tienes delante se marca en **blanco** si es
tuya y en **rojo** si es de otro.

| Puesto | Qué hace |
|---|---|
| **Caja** | Toma nota en el pase (con las manos vacías) y entrega allí cada parte del pedido |
| **Plancha** | Carne a la plancha: hecha en 6 s, quemada 8 s después (−1 💰) |
| **Montaje** | Apila las hamburguesas en las mesas de montaje, de abajo arriba |
| **Freidora y bebidas** | Patatas (5 s, se queman 8 s después) y vasos de cola o naranja (3 s) |

Las cajas de ingredientes, las encimeras y la basura son de todos. Para pasar algo a un compañero, ponte
delante de él y pulsa acción (tiene que tener las manos libres), o déjalo en una encimera.
Quien entra a mitad de turno ayuda sin puesto hasta el siguiente; si alguien se va, sus puestos pasan a otro.

### Niveles

Una partida es una escalada de **20 niveles**. Cada ronda tiene un **objetivo de pedidos servidos**: si lo cumplís
(sin quedaros sin reputación) pasáis al siguiente. **Si no, se acaba la partida**: volvéis al nivel 1 sin habilidades.
Las estrellas (1-3) dependen de cuánto superéis el objetivo. Cada navegador guarda su récord.

| | Nivel 1 | Nivel 10 | Nivel 20 |
|---|---|---|---|
| Duración de la ronda | 1 min 30 s | 2 min 15 s | 3 min |
| Paciencia de los clientes | ×2 | ×1,5 | ×0,85 |
| Clientes a la vez (máx.) | 2 | 3-4 | 5 |
| Patatas / bebida | nunca | 41 % | 75 % |

- **Recetas nuevas** al subir: El Jardín (nivel 5, tomate), La Ahumada (8, bacon), Doble Trueno (11) y El Monstruo (14).
  La Huertana aparece en el nivel 3; en los dos primeros solo se pide La Chispa.
- **Según cuántos sois**: con más cocineros llegan más clientes (×1,4 con 2, ×1,75 con 3, ×2 con 4) y el objetivo
  es mayor; jugando solo los clientes tienen un 15 % más de paciencia.
- Todos los números están en `shared/src/levels.ts`, para ajustarlos fácilmente.

### Mini-habilidades

Cada **2 niveles superados** (tras el 2, el 4, el 6…), **cada cocinero elige una habilidad entre tres**, con
preferencia por las que sirven para sus puestos. Le acompañan el resto de la partida; al perder una ronda se pierden todas.
Si alguien sale de la sala y vuelve a entrar desde Discord, recupera las suyas.

| Habilidad | Efecto | Máx. |
|---|---|---|
| Zapatillas rápidas | Te mueves un 12 % más rápido | ×2 |
| Vuelta y vuelta | La carne que pones se hace un 25 % antes | ×2 |
| Termómetro | Lo que pones en plancha o freidora tarda un 60 % más en quemarse | ×2 |
| Aceite nuevo | Tus patatas se fríen un 25 % antes | ×2 |
| Grifo a presión | Tus vasos se llenan un 35 % antes | ×2 |
| Labia | Los clientes a los que tomas nota tienen un 20 % más de paciencia (no sale jugando solo) | ×2 |
| Simpatía | Cada parte que entregas devuelve al cliente un 12 % de paciencia | ×2 |
| Bandeja | Con comida en las manos, coger de una caja de ingredientes lo apila encima | ×1 |
| Disculpa a tiempo | Tu primer fallo de cada ronda no cuesta reputación ni dinero | ×2 |
| Clientela fiel | El equipo empieza cada ronda con 10 de reputación más | ×2 |

Están definidas en `shared/src/perks.ts`. Durante la ronda, las tuyas aparecen debajo de tus puestos.

### Tienda

Tras cada nivel superado (y tras elegir habilidad, si toca) se abre la **tienda**. El dinero que ganáis en cada ronda va
a una **caja común de la partida**; cualquiera puede comprar y se sigue cuando todos pulsan «Listo». Al perder una ronda
se pierden el dinero, las mejoras y los empleados (la ropa especial, no). Está por secciones:

- **Mejoras** del local: tercera plancha, plancha de hierro, freidora industrial, dispensador doble, terraza, extintor,
  tarro de propinas y reseñas.
- **Reformas**: la cocina crece. *Ampliación* (desde el nivel 4): más ancha, otra plancha, montaje largo, dos basuras y
  6 huecos en la calle. *Gran cocina* (desde el 8): tres freidoras, dos islas de montaje y 7 huecos.
- **Empleados** (desde el nivel 6), que se ven junto a su puesto, hacen su zona solos y cobran un sueldo de lo ganado
  cada ronda: camarero (toma nota), freidor (echa patatas cuando las piden y no se queman), barman (llena los vasos de
  los pedidos) y limpiador (quita lo quemado al momento; tirar a la basura sale gratis).
- **Para la próxima ronda** (se pueden volver a comprar): café cargado (más velocidad), hilo musical (más paciencia),
  seguro de cocina (3 fallos perdonados) y noche de propinas (propinas dobles).
- **Caja sorpresa del proveedor**: una mejora, un consumible, una habilidad para alguien, dinero… o tomates podridos.
  Cada caja cuesta 20 más que la anterior.
- **Ropa especial**: sombrero de copa, casco vikingo y gorro de chef dorado, para quien la compra y **para siempre**
  (se pone en «Tu cocinero»).

Precios con un jugador; con más se encarecen un 25 % por jugador extra (la ropa, no). Todo está en `shared/src/shop.ts`.

### Fin de la partida y ranking

Al perder (o al superar los 20 niveles) sale el **resumen de la partida**: niveles superados, hamburguesas,
dinero, tiempo, las habilidades de cada uno, el MVP de toda la partida y el **ranking del grupo**. En Discord,
el ranking es **por servidor**, así que se ve qué grupo de amigos llega más lejos. También se puede consultar desde
el menú («Ranking»). El servidor lo guarda en `server/data/ranking.json` (o en la ruta de `RANKING_FILE`).

### Modo rol y modo libre

En la sala, antes de empezar la partida (nivel 1), cualquiera puede elegir el modo de juego. Se mantiene hasta perder.

- **Modo rol** (por defecto): cada jugador lleva sus puestos (caja, plancha, montaje, freidora) y la caja toma nota.
- **Modo libre**: todos pueden usar toda la cocina y no hay que tomar nota (los clientes piden directamente).
  Para compensar, los clientes llegan un **20 % más rápido** y el objetivo de pedidos es algo mayor.
  En el ranking, estas partidas salen marcadas con «(libre)». En solitario el modo no cambia nada.

### Eventos aleatorios

A mitad de la ronda pasan cosas, con un cartel de aviso unos segundos antes y un contador mientras duran.
Hay 1 por ronda desde el nivel 4 del Desafío (en la campaña, desde el día 7), 2 desde el 10 y 3 desde el 16.
En los concursos no hay eventos.

| Evento | Qué pasa |
|---|---|
| Autobús de turistas | 20 s de clientes casi seguidos (se llenan todos los huecos de la calle) |
| Freidora averiada | Una freidora no funciona hasta que alguien pulsa acción delante 3 veces (o pasan 30 s) |
| Apagón de bebidas | 20 s sin máquinas de bebida |
| Plancha a tope | 20 s en los que la carne se hace antes… y se quema antes |
| Inspección sanitaria | 25 s en los que los fallos cuentan el doble; sin fallos, +10 y +5 de reputación |
| Crítico gastronómico | Un cliente con poca paciencia que paga el triple; perfecto, +6 de reputación; si se va, -15 |
| Cumpleaños | Un menú completo que paga el triple y tiene más paciencia |

Están en `shared/src/incidents.ts` y la lógica en `sim.ts`.

### Para llevar, manchas y turno de noche

- **Pedidos para llevar** (desde el nivel 3, y en la campaña a partir del día 5): un repartidor se asoma a la
  **ventanilla** de la pared y espera su pedido (bolsa en la comanda, como mucho 2 a la vez). Se entrega en la
  ventanilla, no en el pase, y cualquiera puede hacerlo. Con lluvia o nieve llegan muchos más.
- **Manchas en el suelo** (desde el nivel 4): de vez en cuando se derrama algo. Pisarlas frena, y con la cocina sucia
  los clientes se impacientan antes; si hay manchas al acabar una inspección, se suspende. Se friegan poniéndose
  delante con las manos vacías y pulsando acción 3 veces. El limpiador del Desafío las friega solo.
- **Turno de noche** (niveles 5, 10, 15 y 20 del Desafío, y los sábados de la campaña): la cocina a oscuras salvo
  alrededor de los cocineros, los fogones y las farolas; más clientes con personalidad y **noctámbulos** (luna) que
  piden menú completo, tienen poca paciencia y dejan propina ×2,5.

### Almacén, mesas y El Glotón

- **Las cajas se acaban** (Desafío, desde el nivel 6): cada caja trae unas pocas unidades por ronda (10 al principio,
  7 en el nivel 20) y se ve cuántas quedan. Para reponer hay que ir al **almacén** (la puerta con estanterías junto a
  la basura), coger una caja de reposición (pesa: se anda más despacio) y llevarla a la caja que toque (+6) o a la
  máquina de bebidas (+8). En la campaña, la despensa sigue comprándose por la mañana.
- **Mesas de 3 o 4** (desde el nivel 7, también en la campaña): llegan juntos con el icono de grupo, comparten una
  paciencia algo más larga y no pagan hasta que está servida la mesa entera; entonces cobran todo de golpe más un
  extra. Si uno se cansa, se va la mesa entera sin pagar.
- **Puestos que reaccionan**: con racha, las planchas se ponen al rojo (y con ×3 echan chispas), la freidora burbujea
  mientras fríe y el pase brilla al servir un menú completo.
- **El Glotón** (jefe final del nivel 20): a un tercio de la ronda llega un cliente gigante que pide cinco
  hamburguesas distintas, una detrás de otra, con una sola paciencia. Si se las come todas paga como diez y da
  +10 de reputación; si se va con hambre, −10.

### Rachas y combos

Cada pedido perfecto seguido sube la racha (abajo a la izquierda): con 3 el dinero va ×1,5, con 6 ×2 y con 10 ×3
(se suma la mitad del extra como bonus). Un cliente que se va, algo quemado o una entrega equivocada la rompen.

### Clientes con personalidad

Desde el nivel 2 (y nunca en los 3 primeros de la ronda), algunos clientes tienen carácter y se ve en su ticket:

- **Con prisa** (reloj): esperan menos, pero dejan el doble de propina.
- **Niños**: La Chispa *sin queso* y con patatas; tienen algo más de paciencia.
- **Exigentes**: «sin lechuga», «doble de queso»… hay que montarla tal cual.
- **Habituales** (corazón): dan reputación extra si quedan contentos.

### El local se ve

Lo que se compra en la campaña aparece en la escena: terraza con sombrillas, mesas, plantas, la gramola con notas
flotando, el letrero de neón BURGER que parpadea, cuadros y el tarro de propinas; y los empleados aparecen junto a su
puesto.

### Versus

Desde el menú, **Versus**: dos equipos (Mandarinas y Pepinillos), cada uno en su cocina, con **los mismos clientes**
llegando a la vez a las dos. Quien sirve antes se queda el cliente: en la otra cocina se va (y lo entregado a medias
se pierde). Gana el equipo que más dinero haga en 2:30. En la sala se cambia de equipo con un toque (hace falta al menos
uno en cada uno); todos pueden usar toda la cocina, sin caja. Durante la ronda se ve el marcador arriba y, al acabar,
el resumen con dinero, servidos, clientes robados y el MVP; «Revancha» vuelve a la sala. Ganar cuenta para los logros
«Duelo de cocinas» y «Rey del barrio».

### Serie al mejor de 3 y ranking del versus

El versus se juega en series al mejor de 3: tras cada ronda, el resumen enseña el marcador de la serie y la siguiente
ronda empieza sola a los 10 segundos con los mismos equipos (o al pulsar «¡Siguiente ronda!»). «Cambiar equipos» vuelve
a la sala. El ranking tiene pestaña de Versus: series ganadas y rondas ganadas/jugadas por cocinero.

### Ranking del Desafío

Una partida del Desafío entra en el ranking al perderla, al ganar el nivel 20 **o al irse todos** de la sala a mitad
(cuenta el último nivel superado).

**Importante en Railway:** campañas, perfiles y rankings se guardan en disco. Sin un **Volume** se borran en cada
despliegue. Crea un Volume en el servicio (por ejemplo montado en `/data`): el servidor lo usa solo
(`RAILWAY_VOLUME_MOUNT_PATH`), o pon `DATA_DIR`. Al arrancar, el log dice dónde guarda y avisa si no hay Volume.

### Perfil y logros

Cada cocinero tiene un perfil con sus estadísticas de siempre (pedidos, perfectos, mejor racha, mejor nivel, días de
campaña, veces MVP…) y 21 logros, de «¡Oído!» (primer pedido) a «Leyenda» (los 20 niveles del Desafío), pasando por
rachas, rondas impecables, el crítico, concursos, festivos o abrir con nieve. Se guarda en el servidor
(`DATA_DIR/perfiles.json`) por cuenta de Discord o, en el navegador, por nombre. Al conseguir un logro sale un aviso
arriba; en la sala se ve cuántos logros tiene cada uno, y desde el menú, «Perfil y logros» enseña el tuyo con el
progreso de los que faltan. Están en `shared/src/achievements.ts`.

### Tu cocinero

En «Tu cocinero» hay tres pestañas: **Delantal** (8 colores y estampado: liso, rayas, cuadros, lunares o dorado),
**Cara y pelo** (4 tonos de piel, 9 colores de pelo y barba o perilla) y **Accesorio** (15 gorros). Unas cosas se
ganan con el récord del Desafío, otras en la tienda, otras con logros (rayas con «Cien bocados», cuadros con «Cocina
impecable», lunares con «Una semana abiertos», la corona de laurel con «Duelo de cocinas») y otras con el pase de
temporada. Los cocineros se pintan al momento (`chefKey` en `client/src/pixel/sprites.ts`), así que hay cientos de
combinaciones sin cargar nada.

### Pase de temporada

Cada estación del año (la de verdad: otoño de septiembre a noviembre, etc.) trae su tema y un pase de 10 niveles que
se sube jugando en cualquier modo (10 de experiencia por ronda, 2 por pedido servido y 1 por perfecto; 100 por nivel).
En el nivel 2 sale un color de pelo, en el 5 un gorro de la estación (corona de flores, pamela, gorro de calabaza o de
lana) y en el 10 el delantal dorado. La cocina se decora según la estación: hojas en otoño, luces en invierno, pétalos
en primavera y farolillos en verano (en la campaña, según su propia estación). Se ve en «Perfil y logros → Temporada».
Está en `shared/src/season.ts`.

### Análisis de la ronda

Al acabar una ronda, «Análisis de la ronda» enseña el ritmo (servidos y perdidos cada 10 s), cuánto tiempo estuvieron
paradas la plancha y la freidora con pedidos esperando (y los clientes sin atender en la caja), consejos («el peor
momento fue entre 1:00 y 1:30…») y lo que hizo cada cocinero. En la campaña, el cierre del día trae un consejo.
Está en `shared/src/analysis.ts`.

### Racha de días

La primera ronda de cada día (en cualquier modo, conectado) cuenta para la **racha de días seguidos**: da experiencia
del pase de regalo (20 el primer día, 10 más por cada día seguido, hasta 80) y sale un aviso. Si un día no se juega,
vuelve a empezar. El menú recuerda la racha («¡Juega hoy para seguir tu racha de 5 días!»), y hay dos logros: 7 y 30
días seguidos.

### Música dinámica

La música de la cocina va por capas según cómo va la ronda (`setMood` en `client/src/audio.ts`): con agobio (últimos
segundos, un cliente a punto de irse o muchos esperando) entran los platillos y el bombo y sube el tempo; con la
racha, el bajo doblado y las palmas (×1,5), una segunda voz (×2) y campanillas (×3). De noche suena en menor, más
lenta y suave, y en el versus va más deprisa y con bombo desde el principio.

### Mando

Se puede jugar con mando (Xbox, PlayStation o cualquiera con el mapeo estándar del navegador):

- **En la cocina:** stick izquierdo o cruceta para moverse, **A** coger/dejar, **X** «¡Oído!», **Y** «¡Ayuda!» y
  **Start** pausa.
- **En los menús:** cruceta o stick para elegir botón (sale un recuadro amarillo) y **A** para pulsarlo.

Al conectarlo sale un aviso con los controles. Está en `client/src/gamepad.ts` y `client/src/scenes/OverlayScene.ts`.

### Tutorial

La primera vez que se juega (en la campaña o en el Desafío, nunca en un concurso) sale una guía paso a paso con una
flecha que señala dónde ir: coger carne, plancha, pan, montaje, apilar, completar la receta, entregar, patatas y
bebidas. Se adapta a tus puestos (la caja aprende a tomar nota y entregar; la plancha, la carne…) y cada paso avanza
solo cuando lo haces. Se puede saltar, y repetir desde Pausa → Configuración. Está en `client/src/tutorial.ts`.

### Pausa

Escape (o el botón de pausa) **para la ronda para todo el grupo**: el reloj, los clientes y los fogones se quedan
quietos y a todos les sale el menú con «Pausada por …». Cualquiera puede reanudar. Desde la pausa:
**Reanudar**, **Configuración** (sonido, volumen y pantalla completa) o **Salir al menú principal**.

### Social y Discord

- **Invitar**: en Discord, la sala tiene un botón «Invitar» que abre el diálogo de Discord para llamar a tus amigos
  a la Actividad (entran al canal de voz y a la misma cocina).
- **Estado en tu perfil**: mientras jugáis, Discord muestra qué hacéis («Cocinando en el nivel 7 · 3 de 4 cocineros»,
  «De compras en la tienda», «Partida terminada: 9 niveles»…) con cuántos sois, para que los amigos se apunten.
  Para esto la Actividad pide el permiso `rpc.activities.write` (Discord lo pregunta una vez).
- **Tu cocinero**: en el menú (o tocando al cocinero grande) eliges el **color del delantal** (8) y un **accesorio**
  que se gana con tu récord: gorro de chef, gorra (2 niveles), pañuelo (4), bigote (6), gafas de sol (10) y corona (20).
  Se guarda en el navegador y lo ven todos en la cocina, la sala y los resúmenes.
- **Gestos rápidos**: «¡Oído!», «¡Ayuda!», «¡Marchando!», «¡Gracias!» y «¡Voy!» salen en un bocadillo encima de tu cocinero, con
  su sonido. En el PC, teclas **1-5**; en el móvil, el icono del bocadillo entre el joystick y el botón. Útil para quien
  no tiene micro.

### Sonido

Todo el sonido se genera en el navegador (Web Audio), sin archivos: marimba y campanillas suaves para coger,
apilar (cada capa suena más aguda), entregar y cobrar; chisporroteo de la plancha y burbujeo de la freidora;
avisos antes de que algo se queme; cuenta atrás en los últimos 10 segundos; y una música tranquila que se
acelera en los últimos 30 segundos de la ronda. El altavoz (menú, tienda y cocina) cambia entre
**música y sonido → solo efectos → silencio**, y se recuerda en cada navegador.

### Pedidos

1. Con 2 o más jugadores, los clientes llegan a la calle con un bocadillo «…»: **la caja tiene que tomarles
   nota** (pase rojo, manos vacías, acción). Hasta entonces la cocina no sabe qué quieren y no aparece su
   comanda; a quien lleva la caja le sale un aviso amarillo.
2. Cada pedido es una hamburguesa y, a veces, **patatas** y/o una **bebida**. Se cobra cuando se han entregado todas sus partes en el pase.
3. Cada cliente tiene un número, y su comanda con ese número aparece arriba con la paciencia que le queda.

- Pedido completo con más de la mitad de paciencia = **perfecto** + propina.
- Entregar algo que nadie ha pedido: −3 💰 y −5 ⭐. Cliente que se va: −2 💰 y −8 ⭐. Si la reputación llega a 0, se acaba la ronda (y no se pasa de nivel).
- Al final, el resumen muestra lo que ha hecho cada uno (notas, entregas, fogones, capas, fallos) y el **MVP**.

**Controles**

| | Escritorio | Móvil / táctil |
|---|---|---|
| Moverse | WASD o flechas | Joystick (izquierda) |
| Acción (coger, dejar, apilar, servir, tomar nota, pasar) | Espacio, E o Enter | Botón naranja (muestra la acción) |
| Gestos rápidos | 1, 2, 3, 4, 5 | Icono del bocadillo |
| Pausa (reanudar, configuración, salir al menú) | Escape, P (dentro de Discord) o el icono ⏸ abajo a la derecha | Icono ⏸ arriba a la izquierda de los controles |

## Cómo funciona la red

- El **servidor es la autoridad**: genera los pedidos, lleva los tiempos de plancha, freidora, bebidas y paciencia,
  decide qué pasa al pulsar acción y calcula la puntuación. Envía el estado de la cocina unas 20 veces por segundo.
- Cada cliente **mueve a su propio cocinero al instante** (predicción) y manda su posición; el servidor la valida
  (sin atravesar paredes ni ir más rápido de lo posible) y, si no cuadra, el cliente se recoloca.
- Los demás cocineros se dibujan suavizados entre una actualización y la siguiente.
- Si se corta la conexión (típico en el móvil), el servidor guarda tu sitio 20 segundos.

## Estructura

```
shared/   Lógica de juego en TypeScript, común a cliente y servidor: plano de la cocina,
          movimiento, puestos, pedidos, puntuación y mensajes de red (protocol.ts).
server/   Colyseus: una sala por grupo (KitchenRoom.ts) que ejecuta la simulación,
          /api/token y verificación de la cuenta de Discord (discord.ts).
client/   Vite + TypeScript + Phaser 3.
  src/discord.ts Login con el SDK de Discord (nombre, avatar y sala por instancia).
  src/net.ts     Conexión con el servidor.
  src/pixel/     Sprites pixel art generados por código (sin imágenes externas).
  src/scenes/    Menú, sala, cocina, HUD (comandas y controles) y resumen.
scripts/  Prueba con bots.
```

El plano de la cocina es un mapa de caracteres en `shared/src/kitchen.ts`: se puede rediseñar editando el texto.

Variables de entorno: ver `.env.example` (`VITE_DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SERVER_PORT`, `REQUIRE_DISCORD`, `DISCORD_TUNNEL`, `RANKING_FILE`).

## Hoja de ruta

1. ✅ Cocina pixel art: plancha, freidora, bebidas, montaje y pase; 2 recetas (escritorio y móvil)
2. ✅ Multijugador con Colyseus: sala, puestos por jugador, tomar nota, pasarse cosas, resumen con MVP
3. ✅ Actividad de Discord: login, nombre y avatar, una partida por canal de voz, guía de portal, túnel y despliegue
4. ⏳ ✅ 20 niveles con dificultad creciente según el número de jugadores y 6 recetas (tomate y bacon).
   ✅ Mini-habilidades cada 2 niveles; perder una ronda devuelve al nivel 1.
   ✅ Tienda entre rondas, resumen final de la partida y ranking por servidor de Discord.
   ✅ Sonido y música, vapor y humo, destellos al servir, clientes que sudan, confeti, comandas que tiemblan.
   ✅ Invitar desde el juego, estado en Discord, delantal y accesorios, gestos rápidos.
   Pendiente: eventos aleatorios, stock de ingredientes
