# Santuario

Página web tipo leaderboard para cuentas de League of Legends: icono, nombre, winrate, victorias, derrotas y elo (con su ícono de tier), ordenadas de mayor a menor con su número de posición. Incluye un modo administrador para agregar cuentas buscando un Riot ID.

## ⚠️ Antes de empezar: sobre "la API de OP.GG"

OP.GG **no tiene una API pública oficial** para integrar en proyectos de terceros. Lo que hace OP.GG por dentro es consumir la **API oficial de Riot Games** y combinarla con su propio cálculo de estadísticas. Por eso esta app está construida sobre la API de Riot directamente — es gratuita, oficial, y te da exactamente los datos que pediste.

Una página 100% en el navegador tampoco puede llamar a la API de Riot directamente (bloqueo de CORS) ni debe exponer tu API key en el código del cliente. Por eso este proyecto trae un pequeño backend (Node + Express) que hace de intermediario seguro entre tu página y Riot.

## Requisitos

- Node.js 18 o superior.
- Una API key de Riot Games (gratis): https://developer.riotgames.com
  - Inicia sesión con tu cuenta de Riot.
  - En el dashboard verás una **Development API Key** ya generada — válida por 24 horas, hay que regenerarla cada día mientras pruebas.
  - Para algo permanente, en el mismo portal puedes solicitar una **Personal API Key** o **Production API Key**.

## Instalación

```bash
cd lol-tracker
npm install
cp .env.example .env
```

Edita `.env` y pega tu clave de Riot:

```
RIOT_API_KEY=RGAPI-tu-clave-aqui
ADMIN_USER=admin
ADMIN_PASS=admin
PORT=3000
```

## Íconos de elo (Hierro, Bronce... Maestro, Retador)

Antes de correr la app, mirá `public/img/ranks/README.md`: ahí te explico cómo bajar en 2 minutos el paquete oficial de íconos que Riot pone a disposición de los desarrolladores (`ranked-emblems-latest.zip`) y dónde copiarlos. Si todavía no lo hiciste, la app funciona igual, solo que sin ícono al lado del nombre del tier.

## Ejecutar

```bash
npm start
```

Abre `http://localhost:3000`.

## Cómo se usa

1. En la página principal verás el listado de cuentas agregadas, ordenadas de mayor a menor elo, con su número de posición (#1, #2...).
2. Haz clic en **"Acceso administrador"** (arriba a la derecha) e ingresa `admin` / `admin`.
3. Con la sesión de administrador activa aparece el botón **"Agregar cuenta"**.
4. Escribe el Riot ID completo en formato `Nombre#TAG` (por ejemplo `Faker#KR1`), elige el servidor y pulsa **Buscar**.
5. Si se encuentra la cuenta, se muestra una vista previa. Pulsa **"Agregar a la página"** para que aparezca en el listado, visible para cualquier visitante.
6. Como administrador, cada fila tiene un botón ✕ para quitarla.

## Guardado persistente con Turso (recomendado antes de hostear gratis)

Por defecto, las cuentas se guardan en el archivo `data/accounts.json`. Eso funciona perfecto en tu computadora, **pero la mayoría de los hostings gratis (como Render) tienen disco efímero**: si el servicio se reinicia, ese archivo se borra y perdés las cuentas agregadas.

La solución es usar **Turso**, una base de datos gratuita (SQLite en la nube) que no se borra ni se pausa, sin tarjeta de crédito. La app ya tiene el código listo — solo falta crear la base y pegar dos valores en tu `.env`.

### Pasos

1. Creá una cuenta gratis en https://turso.tech
2. Instalá la CLI de Turso (o usá el dashboard web, ambos funcionan):
   ```bash
   curl -sSfL https://get.tur.so/install.sh | bash
   turso auth login
   ```
3. Creá la base de datos:
   ```bash
   turso db create santuario
   ```
4. Obtené la URL de conexión y un token de acceso:
   ```bash
   turso db show santuario --url
   turso db tokens create santuario
   ```
5. Pegá esos dos valores en tu `.env`:
   ```
   TURSO_DATABASE_URL=libsql://santuario-tu-usuario.turso.io
   TURSO_AUTH_TOKEN=el-token-que-te-dio-el-comando-anterior
   ```
6. Reiniciá el servidor (`npm start`). En la consola vas a ver:
   ```
   📦 Almacenamiento: Turso (persistente, no se pierde al reiniciar el servidor).
   ```

Listo — a partir de ahora, las cuentas que agregues viven en Turso, no en el disco del servidor. Si dejás `TURSO_DATABASE_URL` vacío, la app vuelve sola al archivo local sin que tengas que cambiar nada más en el código.

## Desplegar gratis en Render

1. Subí esta carpeta a un repositorio de GitHub.
2. En https://render.com, creá un **New Web Service** y conectá el repo.
3. Build command: `npm install` — Start command: `npm start`.
4. En **Environment**, agregá las mismas variables que tenés en tu `.env` (`RIOT_API_KEY`, `ADMIN_USER`, `ADMIN_PASS`, y si configuraste Turso, también `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN`).
5. Deploy. Tu app va a estar disponible en una URL `https://tu-app.onrender.com`.

Recordá: el plan gratis de Render duerme el servicio tras 15 minutos sin tráfico (la primera visita después de eso tarda 30-60 seg en responder). Con Turso configurado, al menos tus cuentas nunca se pierden aunque el servicio se reinicie.

## Estructura del proyecto

```
lol-tracker/
├── server.js              # Backend Express: login admin + proxy a la API de Riot + Turso
├── package.json
├── .env.example
├── data/
│   └── accounts.json      # Solo se usa si NO configuraste Turso
└── public/
    ├── index.html
    ├── style.css
    ├── app.js
    └── img/
        └── ranks/         # Íconos de elo (ver README.md de esa carpeta)
```

## Notas importantes

- **Rate limit**: una Development API Key permite ~20 peticiones por segundo y 100 cada 2 minutos. Si agregás muchas cuentas y recargás seguido, puede aparecer un error de "límite alcanzado"; esperá unos segundos.
- **Elo mostrado y orden**: se prioriza Solo/Duo; si no hay partidas ahí se usa Flexible; sin ranked en ninguna cola se muestra "Sin clasificar" (y queda al final del listado). El orden combina tier + división + LP, de mayor a menor.
- **Seguridad del login**: la autenticación admin/admin es deliberadamente simple (pensada para uso personal/demo). Si vas a desplegar esto en un servidor público, cambiá las credenciales en `.env`.
- **Marca**: el proyecto no redistribuye assets propietarios de Riot Games; los íconos de perfil se sirven desde el CDN oficial Data Dragon, y los íconos de elo los descargás vos mismo desde el paquete que Riot ofrece a desarrolladores (ver `public/img/ranks/README.md`).
