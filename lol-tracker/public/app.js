// app.js — lógica del frontend. Sin frameworks, vanilla JS.

const state = {
  token: sessionStorage.getItem('santuario_token') || null,
  preview: null,
};

// ---------- Orden por elo (mayor a menor) ----------
const TIER_ORDER = ['UNRANKED', 'IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const RANK_VALUE = { IV: 0, III: 1, II: 2, I: 3 };

function eloScore(acc) {
  const tierIndex = TIER_ORDER.indexOf(acc.tier || 'UNRANKED');
  const rankValue = RANK_VALUE[acc.rank] ?? 0;
  const lp = acc.leaguePoints || 0;
  return tierIndex * 1_000_000 + rankValue * 10_000 + lp;
}

function sortByEloDesc(accounts) {
  return [...accounts].sort((a, b) => eloScore(b) - eloScore(a));
}

// ---------- Helpers de API ----------
async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Ocurrió un error.');
  return data;
}

function showToast(message, type = '') {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.className = `toast ${type}`;
  toast.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add('hidden'), 3200);
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
  if (id === 'loginModal') {
    document.getElementById('loginForm').reset();
    document.getElementById('loginError').classList.add('hidden');
  }
  if (id === 'addModal') {
    document.getElementById('searchForm').reset();
    document.getElementById('searchError').classList.add('hidden');
    document.getElementById('previewArea').classList.add('hidden');
    document.getElementById('previewArea').innerHTML = '';
    state.preview = null;
  }
}

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal(overlay.id);
  });
});

// ---------- Topbar según sesión ----------
function renderTopbar() {
  const el = document.getElementById('topbarActions');
  if (state.token) {
    el.innerHTML = `
      <span class="pill-badge">⬡ Modo administrador</span>
      <button class="btn-primary" id="openAddBtn">Agregar cuenta</button>
      <button class="btn-ghost" id="logoutBtn">Cerrar sesión</button>
    `;
    document.getElementById('openAddBtn').addEventListener('click', () => openModal('addModal'));
    document.getElementById('logoutBtn').addEventListener('click', logout);
  } else {
    el.innerHTML = `<button class="btn-ghost" id="loginBtn">Acceso administrador</button>`;
    document.getElementById('loginBtn').addEventListener('click', () => openModal('loginModal'));
  }
}

// ---------- Login / logout ----------
document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value;
  const errorEl = document.getElementById('loginError');
  errorEl.classList.add('hidden');
  try {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    state.token = data.token;
    sessionStorage.setItem('santuario_token', data.token);
    closeModal('loginModal');
    renderTopbar();
    loadAccounts();
    showToast('Sesión de administrador iniciada.', 'success');
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove('hidden');
  }
});

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch {}
  state.token = null;
  sessionStorage.removeItem('santuario_token');
  renderTopbar();
  loadAccounts();
  showToast('Sesión cerrada.');
}

// ---------- Buscar / agregar cuenta ----------
document.getElementById('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const raw = document.getElementById('riotIdInput').value.trim();
  const platform = document.getElementById('platformSelect').value;
  const errorEl = document.getElementById('searchError');
  errorEl.classList.add('hidden');

  const parts = raw.split('#');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    errorEl.textContent = 'Escribe el Riot ID completo en formato Nombre#TAG.';
    errorEl.classList.remove('hidden');
    return;
  }
  const [gameName, tagLine] = parts;

  const btn = document.getElementById('searchBtn');
  btn.disabled = true; btn.textContent = 'Buscando...';
  try {
    const data = await api('/api/search', { method: 'POST', body: JSON.stringify({ gameName, tagLine, platform }) });
    state.preview = { gameName, tagLine, platform, data };
    renderPreview(data);
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove('hidden');
  } finally {
    btn.disabled = false; btn.textContent = 'Buscar';
  }
});

function renderPreview(data) {
  const area = document.getElementById('previewArea');
  area.classList.remove('hidden');
  area.innerHTML = `
    ${accountCardHTML(data, { removable: false })}
    <div class="preview-actions">
      <button class="btn-ghost" id="discardPreviewBtn" type="button">Buscar otra</button>
      <button class="btn-primary" id="confirmAddBtn" type="button">Agregar a la página</button>
    </div>
  `;
  document.getElementById('discardPreviewBtn').addEventListener('click', () => {
    area.classList.add('hidden');
    area.innerHTML = '';
    state.preview = null;
  });
  document.getElementById('confirmAddBtn').addEventListener('click', confirmAddAccount);
}

async function confirmAddAccount() {
  if (!state.preview) return;
  const { gameName, tagLine, platform } = state.preview;
  const confirmBtn = document.getElementById('confirmAddBtn');
  confirmBtn.disabled = true; confirmBtn.textContent = 'Agregando...';
  try {
    await api('/api/accounts', { method: 'POST', body: JSON.stringify({ gameName, tagLine, platform }) });
    closeModal('addModal');
    showToast(`${gameName}#${tagLine} agregado.`, 'success');
    loadAccounts();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    confirmBtn.disabled = false; confirmBtn.textContent = 'Agregar a la página';
  }
}

async function removeAccount(puuid, label) {
  if (!confirm(`¿Quitar a ${label} de la página?`)) return;
  try {
    await api(`/api/accounts/${puuid}`, { method: 'DELETE' });
    showToast(`${label} eliminado.`);
    loadAccounts();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------- Render de cuentas ----------
function tierClass(tier) {
  return tier ? `tier-${tier.toLowerCase()}` : 'tier-unranked';
}

function rankSuffix(data) {
  if (!data.tier) return '';
  const noRankDivision = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(data.tier);
  return noRankDivision ? '' : ` ${data.rank}`;
}

function accountCardHTML(data, { removable = true, position = null } = {}) {
  const label = `${escapeHTML(data.gameName)}#${escapeHTML(data.tagLine)}`;
  const podiumClass = position === 1 ? 'is-rank-1' : position === 2 ? 'is-rank-2' : position === 3 ? 'is-rank-3' : '';
  return `
    <article class="account-card ${tierClass(data.tier)}">
      ${position !== null ? `<div class="rank-position ${podiumClass}">#${position}</div>` : ''}
      <div class="card-top">
        <div class="hex-icon-frame">
          <img src="${data.profileIconUrl}" alt="Icono de invocador de ${label}" loading="lazy" />
        </div>
        <div class="card-identity">
          <div class="card-name">${escapeHTML(data.gameName)} <span class="tag">#${escapeHTML(data.tagLine)}</span></div>
          <div class="card-meta">
            <span>${data.platformLabel || ''}</span>
            ${data.summonerLevel ? `<span>· Nivel ${data.summonerLevel}</span>` : ''}
          </div>
        </div>
      </div>

      <div class="tier-row">
        <div class="tier-main">
          <img class="tier-icon" src="${data.tierIconUrl}" alt="" onerror="this.style.visibility='hidden'" />
          <span class="tier-label">${data.tierLabel}${rankSuffix(data)}</span>
        </div>
        ${data.tier ? `<span class="lp-value">${data.leaguePoints} LP</span>` : ''}
      </div>

      <div class="stats-row">
        <div class="stat-box stat-wr">
          <div class="stat-value">${data.winrate}%</div>
          <div class="stat-label">WR</div>
        </div>
        <div class="stat-box stat-win">
          <div class="stat-value">${data.wins}</div>
          <div class="stat-label">Victorias</div>
        </div>
        <div class="stat-box stat-loss">
          <div class="stat-value">${data.losses}</div>
          <div class="stat-label">Derrotas</div>
        </div>
      </div>

      ${removable ? `<button class="card-remove" title="Quitar cuenta" data-remove="${data.puuid}" data-label="${label}">✕</button>` : ''}
    </article>
  `;
}

function escapeHTML(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

async function loadAccounts() {
  const grid = document.getElementById('accountsGrid');
  const empty = document.getElementById('emptyState');
  try {
    const accounts = await api('/api/accounts');
    if (!accounts.length) {
      grid.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');
    const ranked = sortByEloDesc(accounts);
    grid.innerHTML = ranked
      .map((acc, i) => accountCardHTML(acc, { removable: !!state.token, position: i + 1 }))
      .join('');
    grid.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', () => removeAccount(btn.dataset.remove, btn.dataset.label));
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------- Init ----------
renderTopbar();
loadAccounts();
