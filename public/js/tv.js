// Geko TV board: draws the leaderboard and keeps it up to date.
import { buildBoard, formatValue } from './core.js';
import { inkFor, TILE_NAMES } from './defaults.js';
import { load, watch, pins, PinError, detectMode } from './store.js';
import { demoState } from './demo.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let state = null;
let lastOk = Date.now();
let prevScores = new Map();
let stopWatch = null;

/* ---------- Scaling the 1920x1080 stage to the screen ---------- */
function fit() {
  const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  const stage = $('#stage');
  stage.style.transform = `scale(${s})`;
  stage.style.left = `${(window.innerWidth - 1920 * s) / 2}px`;
  stage.style.top = `${(window.innerHeight - 1080 * s) / 2}px`;
}
window.addEventListener('resize', fit);

/* ---------- Clock ---------- */
function nowHM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function tickClock() {
  const d = new Date();
  const b = state?.config.branding;
  $('#clock').textContent = b && b.clock24 === false
    ? d.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })
    : nowHM();
  $('#clock').dateTime = d.toISOString();
  markSchedule();
  updateStatus();
}

/* ---------- Tile renderers ---------- */
function tbc() { return '<p class="tbc">TBC</p>'; }

function teamTile(board, i) {
  const t = board.teams[i];
  if (!t) return null;
  const light = inkFor(t.colour) !== '#ffffff';
  const nearBlack = !light && parseInt(String(t.colour).slice(1), 16) < 0x333333;
  const pillBg = light ? 'var(--bg)' : nearBlack ? 'var(--accent)' : '#ffffff';
  const pillInk = light || nearBlack ? '#ffffff' : t.colour;
  const n = Math.max(t.players.length, 1);
  const fs = n <= 8 ? 21 : Math.max(12, Math.floor((21 * 8) / n));
  const row = n <= 8 ? 40 : Math.max(18, Math.floor((40 * 8) / n));
  const rows = t.players.map((p) => `
    <li><span class="who">${esc(p.name)}${p.captain ? '<span class="cap" title="Captain">©</span>' : ''}</span>
    <span class="pill" data-k="${esc(p.name)}" data-v="${p.score}">${p.score}</span></li>`).join('');
  const sub = [t.colourName, t.captain ? `Captain ${t.captain.split(' ')[0]}` : ''].filter(Boolean).map(esc).join(' · ');
  return {
    cls: `team${light ? ' light' : ''}`,
    style: `--team:${t.colour};--ink:${inkFor(t.colour)};--pill-bg:${pillBg};--pill-ink:${pillInk};--fs:${fs}px;--row:${row}px`,
    html: `<h2 class="team-name">${esc(t.name)}</h2>
      <p class="team-sub"><span>${sub}</span><b>${t.total} pts</b></p>
      <ul class="team-list">${rows || '<li><span class="who">No players yet</span></li>'}</ul>`,
  };
}

function rankRows(list, startRank, count, compact) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const p = list[i];
    if (!p) {
      items.push(`<li><span class="n">${startRank + i}</span><span class="who">TBC</span><span class="pill">0</span></li>`);
      continue;
    }
    const colour = p.teamIndex >= 0 ? state.config.teams[p.teamIndex].colour : 'transparent';
    items.push(`<li><span class="n">${startRank + i}</span><span class="dot" style="--team:${colour}"></span><span class="who">${esc(p.name)}</span><span class="pill" data-k="${esc(p.name)}" data-v="${p.score}">${p.score}</span></li>`);
  }
  return `<ol class="rank-list${compact ? ' compact' : ''}">${items.join('')}</ol>`;
}

function awardTile(board, i) {
  const a = board.awards[i];
  if (!a) return null;
  let body = tbc();
  if (a.winners.length) {
    const names = a.winners.map((w) => w.name);
    const label = names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0];
    const teams = [...new Set(a.winners.map((w) => (w.teamIndex >= 0 ? state.config.teams[w.teamIndex].name : '')).filter(Boolean))];
    body = `<div class="award-body">
      <p class="award-name" title="${esc(names.join(', '))}">${esc(label)}</p>
      <p class="award-meta"><span class="award-value">${esc(formatValue(a.value, a.unit))}${esc(a.suffix || '')}</span>${teams.length === 1 ? `<span>${esc(teams[0])}</span>` : ''}${names.length > 1 ? `<span>Tied with ${esc(names.slice(1).join(', '))}</span>` : ''}</p>
    </div>`;
  }
  return { cls: 'stat', html: `<h2>${esc(a.title)}</h2>${body}` };
}

function winnerTile(board) {
  const t = board.leadingTeam;
  const body = state.config.revealWinner && t
    ? `<div class="award-body"><p class="award-name">${esc(t.name)}</p><p class="award-meta"><span class="award-value">${t.total} pts</span></p></div>`
    : tbc();
  return { cls: 'stat', html: `<h2>Winning team</h2>${body}` };
}

function teamsTile(board) {
  const rows = board.teamRank.map((t, i) => `<li><span class="n">${i + 1}</span><span class="dot" style="--team:${t.colour}"></span><span class="who">${esc(t.name)}</span><span class="pill" data-k="team:${esc(t.name)}" data-v="${t.total}">${t.total}</span></li>`).join('');
  return { cls: 'stat big', html: `<h2>Leaderboard</h2><ol class="rank-list first" style="--fs:18px;grid-auto-rows:minmax(0,46px)">${rows}</ol>` };
}

function topTile(board) {
  const n = state.config.topCount || 10;
  return { cls: 'stat big', html: `<h2>Top ${n}</h2>${rankRows(board.top.slice(0, n), 1, n, false)}` };
}

function bottomTile(board) {
  const n = state.config.bottomCount || 5;
  const list = board.anyScore ? board.ranked.slice(-n) : [];
  const start = board.anyScore ? board.ranked.length - list.length + 1 : 1;
  return { cls: 'stat compact', html: `<h2>Bottom ${n}</h2>${rankRows(list, start, n, true)}` };
}

function rulesTile() {
  const c = state.config;
  const rules = (c.rulesText || []).map((r) => `<li>${esc(r)}</li>`).join('');
  const sched = (c.schedule || []).map((s) => {
    const m = String(s).match(/^(\d{1,2}[:.]\d{2}(?:\s*[–-]\s*\d{1,2}[:.]\d{2})?)\s*(.*)$/);
    return m ? `<li data-t="${esc(m[1])}"><span class="t">${esc(m[1])}</span><span>${esc(m[2])}</span></li>` : `<li><span>${esc(s)}</span></li>`;
  }).join('');
  return { cls: 'stat', html: `<h2>Rules / points</h2><div class="rules-cols"><ul>${rules}</ul><ul class="sched">${sched}</ul></div>` };
}

function leaderTile(board) {
  let body = tbc();
  if (board.leaders.length) {
    const p = board.leaders[0];
    const extra = board.leaders.length > 1 ? ` +${board.leaders.length - 1} tied` : '';
    const lt = board.leadingTeam;
    body = `<div class="lead-body">
      <p class="lead-who">${esc(p.name)}${esc(extra)}<small>${p.score} pts</small></p>
      ${lt ? `<p class="lead-team"><span class="dot" style="--team:${lt.colour}"></span><span class="lt-name">${esc(lt.name)}</span><b>${lt.total} pts</b></p>` : ''}
    </div>`;
  }
  return { cls: 'stat', html: `<h2>In the lead!!!</h2>${body}` };
}

const RENDER = {
  team: (b, t) => teamTile(b, t.ref),
  award: (b, t) => awardTile(b, t.ref),
  winner: winnerTile,
  teams: teamsTile,
  top: topTile,
  bottom: bottomTile,
  rules: rulesTile,
  leader: leaderTile,
};

/* ---------- Schedule highlight ---------- */
function toMin(hm) { const [h, m] = hm.replace('.', ':').split(':').map(Number); return h * 60 + m; }
function markSchedule() {
  const now = toMin(nowHM());
  const items = [...document.querySelectorAll('.sched li[data-t]')];
  const starts = items.map((li) => toMin(li.dataset.t.split(/[–-]/)[0].trim()));
  items.forEach((li, i) => {
    const parts = li.dataset.t.split(/[–-]/).map((s) => s.trim());
    const start = starts[i];
    const end = parts[1] ? toMin(parts[1]) : (starts[i + 1] ?? start + 10);
    li.classList.toggle('now', now >= start && now < end);
    li.classList.toggle('done', now >= end);
  });
}

/* ---------- Status line ---------- */
function updateStatus() {
  const el = $('#status');
  if (!state) return;
  const stale = Date.now() - lastOk > 120000;
  el.classList.toggle('warn', stale);
  if (stale) { el.textContent = 'Offline: showing the last update'; return; }
  const at = state.data?.importedAt ? new Date(state.data.importedAt) : null;
  el.textContent = at ? `Updated ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '';
}

/* ---------- Full render ---------- */
function applyBranding() {
  const b = state.config.branding;
  const root = document.documentElement.style;
  root.setProperty('--bg', b.bg);
  root.setProperty('--bg2', b.bg2);
  root.setProperty('--panel', b.panel);
  root.setProperty('--accent', b.accent);
  root.setProperty('--text', b.text);
  $('#title').textContent = b.title;
  $('#subtitle').textContent = b.subtitle;
  const logo = $('#logo');
  if (b.logo && /^data:image\//.test(b.logo)) {
    logo.className = 'img';
    logo.innerHTML = '';
    const img = new Image();
    img.src = b.logo;
    img.alt = '';
    logo.appendChild(img);
  } else {
    logo.className = '';
    logo.textContent = b.logoText || '';
  }
  document.title = `${b.title} · Geko`;
}

function render() {
  if (!state) return;
  applyBranding();
  const board = buildBoard(state);
  const grid = $('#grid');
  const frag = document.createDocumentFragment();
  for (const t of state.config.layout || []) {
    if (!t.show || !RENDER[t.type]) continue;
    const out = RENDER[t.type](board, t);
    if (!out) continue;
    const el = document.createElement('article');
    el.className = `tile ${out.cls || ''}`;
    el.setAttribute('aria-label', TILE_NAMES[t.type] || t.type);
    el.style.cssText = `grid-column:${t.col} / span ${t.w};grid-row:${t.row} / span ${t.h};${out.style || ''}`;
    el.innerHTML = out.html;
    frag.appendChild(el);
  }
  grid.replaceChildren(frag);
  // Flash scores that went up since the last update.
  const next = new Map();
  grid.querySelectorAll('.pill[data-k]').forEach((p) => {
    const k = p.dataset.k;
    const v = Number(p.dataset.v);
    if (prevScores.has(k) && v > prevScores.get(k)) p.classList.add('bump');
    next.set(k, v);
  });
  prevScores = next;
  tickClock();
}

/* ---------- PIN screen ---------- */
function showPin(message) {
  const box = $('#pin');
  box.hidden = false;
  $('#pin-error').textContent = message && pins.view() ? message : '';
  $('#pin-input').value = '';
  $('#pin-input').focus();
}

function setupPinPad() {
  const pad = $('#pin-pad');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', '⌫'];
  pad.innerHTML = keys.map((k) => `<button type="button" data-k="${k}" aria-label="${k === '⌫' ? 'Delete' : k}">${k}</button>`).join('');
  pad.addEventListener('click', (e) => {
    const k = e.target.closest('button')?.dataset.k;
    if (!k) return;
    const input = $('#pin-input');
    if (k === 'Clear') input.value = '';
    else if (k === '⌫') input.value = input.value.slice(0, -1);
    else input.value += k;
    input.focus();
  });
  $('#pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    pins.setView($('#pin-input').value.trim());
    await refresh(true);
  });
}

/* ---------- Loading ---------- */
async function refresh(force = false) {
  try {
    const next = await load('view', demoState, force || !state ? null : state.version);
    lastOk = Date.now();
    $('#pin').hidden = true;
    if (next) {
      state = next;
      render();
      if (!stopWatch) stopWatch = watch(() => refresh(), state.config.refreshSeconds || 10);
    } else updateStatus();
  } catch (err) {
    if (err instanceof PinError) {
      if (stopWatch) { stopWatch(); stopWatch = null; }
      state = null;
      $('#grid').replaceChildren();
      showPin(err.message);
      if (err.locked) $('#pin-error').textContent = err.message;
    } else {
      updateStatus();
      console.warn(err);
    }
  }
}

/* ---------- TV niceties ---------- */
let pointerTimer;
document.addEventListener('mousemove', () => {
  document.body.classList.add('pointer');
  clearTimeout(pointerTimer);
  pointerTimer = setTimeout(() => document.body.classList.remove('pointer'), 3000);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'f' && $('#pin').hidden) document.documentElement.requestFullscreen?.().catch(() => {});
});
document.addEventListener('dblclick', () => document.documentElement.requestFullscreen?.().catch(() => {}));
async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* not allowed here */ }
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && keepAwake());

fit();
setupPinPad();
setInterval(tickClock, 1000);
keepAwake();
detectMode().then(() => refresh(true));
