// server.js
// Backend que habla con la API OFICIAL de Riot Games (no existe una API pública de OP.GG).
// Hace de proxy: el navegador nunca ve la API key, y evitamos el bloqueo de CORS
// que Riot aplica a peticiones hechas directamente desde el navegador.

require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@libsql/client');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const RIOT_API_KEY = process.env.RIOT_API_KEY || '';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin';
const ACCOUNTS_FILE = path.join(__dirname, 'data', 'accounts.json');

// ---------- Sesiones admin en memoria (simples, alcanzan para este caso de uso) ----------
const adminTokens = new Set();

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token || !adminTokens.has(token)) {
    return res.status(401).json({ error: 'No autorizado. Inicia sesión como administrador.' });
  }
  next();
}

// ---------- Almacenamiento de cuentas ----------
// Si configurás TURSO_DATABASE_URL, las cuentas se guardan en una base de datos
// Turso (gratis, persistente, no se borra ni se pausa). Si no, se usa el archivo
// local data/accounts.json — perfecto para desarrollo, pero se puede perder en
// hostings con disco efímero (la mayoría de los planes gratis).
const TURSO_URL = process.env.TURSO_DATABASE_URL || '';
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN || '';
const usingTurso = !!TURSO_URL;

const turso = usingTurso ? createClient({ url: TURSO_URL, authToken: TURSO_TOKEN }) : null;

async function initStorage() {
  if (usingTurso) {
    await turso.execute(`
      CREATE TABLE IF NOT EXISTS accounts (
        puuid TEXT PRIMARY KEY,
        game_name TEXT NOT NULL,
        tag_line TEXT NOT NULL,
        platform TEXT NOT NULL,
        added_at TEXT NOT NULL
      )
    `);
    console.log('📦 Almacenamiento: Turso (persistente, no se pierde al reiniciar el servidor).');
  } else {
    if (!fs.existsSync(path.dirname(ACCOUNTS_FILE))) fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
    if (!fs.existsSync(ACCOUNTS_FILE)) fs.writeFileSync(ACCOUNTS_FILE, '[]');
    console.log('📦 Almacenamiento: archivo local data/accounts.json (configura TURSO_DATABASE_URL para que persista en hosting gratis).');
  }
}

async function readAccounts() {
  if (usingTurso) {
    const result = await turso.execute('SELECT puuid, game_name, tag_line, platform FROM accounts ORDER BY added_at ASC');
    return result.rows.map(r => ({ puuid: r.puuid, gameName: r.game_name, tagLine: r.tag_line, platform: r.platform }));
  }
  try {
    return JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
  } catch {
    return [];
  }
}

async function accountExists(puuid) {
  const stored = await readAccounts();
  return stored.some(a => a.puuid === puuid);
}

async function addAccountRecord({ puuid, gameName, tagLine, platform }) {
  if (usingTurso) {
    await turso.execute({
      sql: 'INSERT INTO accounts (puuid, game_name, tag_line, platform, added_at) VALUES (?, ?, ?, ?, ?)',
      args: [puuid, gameName, tagLine, platform, new Date().toISOString()],
    });
    return;
  }
  const stored = await readAccounts();
  stored.push({ puuid, gameName, tagLine, platform });
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(stored, null, 2));
}

async function removeAccountRecord(puuid) {
  if (usingTurso) {
    await turso.execute({ sql: 'DELETE FROM accounts WHERE puuid = ?', args: [puuid] });
    return;
  }
  const stored = await readAccounts();
  const next = stored.filter(a => a.puuid !== puuid);
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(next, null, 2));
}

// ---------- Mapeo de plataformas / regiones de Riot ----------
// Platform routing value -> Regional routing value (account-v1 usa americas/asia/europe/sea)
const PLATFORM_TO_REGION = {
  na1: 'americas', br1: 'americas', la1: 'americas', la2: 'americas',
  euw1: 'europe', eun1: 'europe', tr1: 'europe', ru: 'europe',
  kr: 'asia', jp1: 'asia',
  oc1: 'sea', ph2: 'sea', sg2: 'sea', th2: 'sea', tw2: 'sea', vn2: 'sea',
};

const PLATFORM_LABELS = {
  na1: 'Norteamérica', br1: 'Brasil', la1: 'LAN', la2: 'LAS',
  euw1: 'Europa Oeste', eun1: 'Europa Este (NIE)', tr1: 'Turquía', ru: 'Rusia',
  kr: 'Corea', jp1: 'Japón', oc1: 'Oceanía',
  ph2: 'Filipinas', sg2: 'Singapur', th2: 'Tailandia', tw2: 'Taiwán', vn2: 'Vietnam',
};

const TIER_LABELS = {
  IRON: 'Hierro', BRONZE: 'Bronce', SILVER: 'Plata', GOLD: 'Oro',
  PLATINUM: 'Platino', EMERALD: 'Esmeralda', DIAMOND: 'Diamante',
  MASTER: 'Maestro', GRANDMASTER: 'Gran Maestro', CHALLENGER: 'Retador',
};

// Icono del tier: servido localmente desde public/img/ranks/<tier>.png
// (ver README — son assets oficiales que Riot permite descargar para desarrolladores).
function tierIconUrl(tier) {
  const key = tier ? tier.toLowerCase() : 'unranked';
  return `/img/ranks/${key}.png`;
}

// ---------- Cache de la última versión de Data Dragon (para el icono de perfil) ----------
let ddragonVersion = '14.1.1';
async function refreshDdragonVersion() {
  try {
    const r = await fetch('https://ddragon.leagueoflegends.com/api/versions.json');
    const versions = await r.json();
    if (Array.isArray(versions) && versions[0]) ddragonVersion = versions[0];
  } catch (e) {
    console.warn('No se pudo actualizar la versión de Data Dragon, usando la última conocida:', ddragonVersion);
  }
}
refreshDdragonVersion();
setInterval(refreshDdragonVersion, 6 * 60 * 60 * 1000); // cada 6 horas

function profileIconUrl(iconId) {
  return `https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${iconId}.png`;
}

// ---------- Helper para llamar a la API de Riot ----------
async function riotFetch(url) {
  if (!RIOT_API_KEY) {
    throw { status: 500, message: 'Falta configurar RIOT_API_KEY en el archivo .env del servidor.' };
  }
  const r = await fetch(url, { headers: { 'X-Riot-Token': RIOT_API_KEY } });
  if (r.status === 401 || r.status === 403) {
    throw { status: 403, message: 'API key de Riot inválida, vencida o sin permisos. Genera una nueva en developer.riotgames.com.' };
  }
  if (r.status === 404) {
    throw { status: 404, message: 'No se encontró ese Riot ID en esa región.' };
  }
  if (r.status === 429) {
    throw { status: 429, message: 'Límite de peticiones de la API de Riot alcanzado. Espera unos segundos.' };
  }
  if (!r.ok) {
    throw { status: r.status, message: `Error consultando la API de Riot (${r.status}).` };
  }
  return r.json();
}

// Busca una cuenta completa (perfil + ranked) a partir de gameName/tagLine/platform
async function lookupSummoner(gameName, tagLine, platform) {
  const region = PLATFORM_TO_REGION[platform];
  if (!region) throw { status: 400, message: 'Región/servidor no soportado.' };

  // 1) Riot ID -> PUUID (Account-V1)
  const account = await riotFetch(
    `https://${region}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`
  );

  // 2) PUUID -> datos de invocador (Summoner-V4)
  const summoner = await riotFetch(
    `https://${platform}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${account.puuid}`
  );

  // 3) PUUID -> entradas de ranked (League-V4)
  let entries = [];
  try {
    entries = await riotFetch(
      `https://${platform}.api.riotgames.com/lol/league/v4/entries/by-puuid/${account.puuid}`
    );
  } catch {
    entries = []; // sin ranked todavía, no es un error fatal
  }

  const solo = entries.find(e => e.queueType === 'RANKED_SOLO_5x5');
  const flex = entries.find(e => e.queueType === 'RANKED_FLEX_SR');
  const ranked = solo || flex || null;

  const wins = ranked ? ranked.wins : 0;
  const losses = ranked ? ranked.losses : 0;
  const total = wins + losses;
  const winrate = total > 0 ? Math.round((wins / total) * 1000) / 10 : 0;

  return {
    puuid: account.puuid,
    gameName: account.gameName,
    tagLine: account.tagLine,
    platform,
    platformLabel: PLATFORM_LABELS[platform] || platform,
    profileIconId: summoner.profileIconId,
    profileIconUrl: profileIconUrl(summoner.profileIconId),
    summonerLevel: summoner.summonerLevel,
    queueType: ranked ? ranked.queueType : null,
    tier: ranked ? ranked.tier : null,
    tierLabel: ranked ? (TIER_LABELS[ranked.tier] || ranked.tier) : 'Sin clasificar',
    tierIconUrl: tierIconUrl(ranked ? ranked.tier : null),
    rank: ranked ? ranked.rank : null,
    leaguePoints: ranked ? ranked.leaguePoints : 0,
    wins,
    losses,
    winrate,
  };
}

// =========================== RUTAS ===========================

// Login de administrador
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === ADMIN_USER && password === ADMIN_PASS) {
    const token = crypto.randomBytes(24).toString('hex');
    adminTokens.add(token);
    return res.json({ token });
  }
  return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
});

app.post('/api/logout', requireAdmin, (req, res) => {
  const token = req.headers.authorization.slice(7);
  adminTokens.delete(token);
  res.json({ ok: true });
});

// Buscar un invocador (solo admin) — NO lo guarda todavía, es la vista previa
app.post('/api/search', requireAdmin, async (req, res) => {
  const { gameName, tagLine, platform } = req.body || {};
  if (!gameName || !tagLine || !platform) {
    return res.status(400).json({ error: 'Faltan gameName, tagLine o platform.' });
  }
  try {
    const data = await lookupSummoner(gameName.trim(), tagLine.trim(), platform);
    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Error inesperado.' });
  }
});

// Listar cuentas guardadas (público) con datos en vivo
app.get('/api/accounts', async (req, res) => {
  try {
    const stored = await readAccounts();
    const results = await Promise.all(
      stored.map(async (acc) => {
        try {
          return await lookupSummoner(acc.gameName, acc.tagLine, acc.platform);
        } catch (err) {
          // si una cuenta falla (rate limit, etc.) mostramos lo último guardado
          return { ...acc, error: err.message };
        }
      })
    );
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: 'No se pudo leer el almacenamiento de cuentas.' });
  }
});

// Agregar una cuenta (solo admin)
app.post('/api/accounts', requireAdmin, async (req, res) => {
  const { gameName, tagLine, platform } = req.body || {};
  if (!gameName || !tagLine || !platform) {
    return res.status(400).json({ error: 'Faltan gameName, tagLine o platform.' });
  }
  try {
    const data = await lookupSummoner(gameName.trim(), tagLine.trim(), platform);
    if (await accountExists(data.puuid)) {
      return res.status(409).json({ error: 'Esa cuenta ya está agregada.' });
    }
    await addAccountRecord({ puuid: data.puuid, gameName: data.gameName, tagLine: data.tagLine, platform });
    res.status(201).json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Error inesperado.' });
  }
});

// Eliminar una cuenta (solo admin)
app.delete('/api/accounts/:puuid', requireAdmin, async (req, res) => {
  try {
    await removeAccountRecord(req.params.puuid);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo eliminar la cuenta.' });
  }
});

initStorage()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Santuario escuchando en http://localhost:${PORT}`);
      if (!RIOT_API_KEY) {
        console.warn('⚠ No configuraste RIOT_API_KEY en el .env — las búsquedas fallarán hasta que lo hagas.');
      }
    });
  })
  .catch((err) => {
    console.error('No se pudo inicializar el almacenamiento:', err);
    process.exit(1);
  });
