// Geko TV board: draws the leaderboard and keeps it up to date.
import { buildBoard, formatValue } from './core.js';
import { TILE_NAMES } from './defaults.js';
import { load, watch, pins, PinError, detectMode } from './store.js';
import { demoState } from './demo.js';
import { setupEditor } from './editor.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let state = null;
let lastOk = Date.now();
let prevScores = new Map();
let prevRace = new Map();
let stopWatch = null;
let editing = false;

/* ---------- Scaling the 1920x1080 stage to the screen ---------- */
function fit() {
  const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  const stage = $('#stage');
  stage.style.transform = `scale(${s})`;
  stage.style.left = `${(window.innerWidth - 1920 * s) / 2}px`;
  stage.style.top = `${(window.innerHeight - 1080 * s) / 2}px`;
}
window.addEventListener('resize', fit);

/* ---------- Clock and schedule ---------- */
const pad2 = (n) => String(n).padStart(2, '0');
function nowMin() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
function toMin(hm) { const [h, m] = hm.replace('.', ':').split(':').map(Number); return h * 60 + m; }

/** Schedule lines like "10:00–12:30 Morning outreach" -> [{start, end, time, text}] */
function parseSchedule(lines) {
  const items = (lines || []).map((s) => {
    const m = String(s).match(/^(\d{1,2}[:.]\d{2})(?:\s*[–-]\s*(\d{1,2}[:.]\d{2}))?\s*(.*)$/);
    return m ? { start: toMin(m[1]), endRaw: m[2] ? toMin(m[2]) : null, time: m[1], text: m[3] || '' } : null;
  }).filter(Boolean);
  items.forEach((it, i) => { it.end = it.endRaw ?? (items[i + 1]?.start ?? it.start + 10); });
  return items;
}

function renderNowNext() {
  const el = $('#nownext');
  const items = parseSchedule(state?.config.schedule);
  if (!items.length) { el.innerHTML = ''; return; }
  const t = nowMin();
  const now = items.find((it) => t >= it.start && t < it.end);
  const next = items.find((it) => it.start > t);
  el.innerHTML = [
    now ? `<span><b>Now</b>${esc(now.text)}</span>` : '',
    next ? `<span class="next"><b>Next ${esc(next.time)}</b>${esc(next.text)}</span>` : '',
  ].join('');
}

function tickClock() {
  const d = new Date();
  const b = state?.config.branding;
  $('#clock').textContent = b && b.clock24 === false
    ? d.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })
    : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  $('#clock').dateTime = d.toISOString();
  renderNowNext();
  updateStatus();
}

/* ---------- Tile renderers ---------- */
const tbc = () => '<p class="tbc">TBC</p>';
const teamColour = (p) => (p.teamIndex >= 0 ? state.config.teams[p.teamIndex].colour : 'transparent');

function raceTile(board) {
  const max = Math.max(1, ...board.teamRank.map((t) => t.total));
  const winner = state.config.revealWinner && board.leadingTeam ? board.leadingTeam.name : null;
  const rows = board.teamRank.map((t, i) => `
    <li class="race-row">
      <span class="race-rank num">${i + 1}</span>
      <span class="race-name">${esc(t.name)}${winner === t.name ? '<span class="badge">Winner</span>' : ''}</span>
      <span class="race-track"><span class="race-fill" data-team="${esc(t.name)}" data-w="${(t.total / max) * 100}" style="--team:${t.colour}"></span></span>
      <span class="race-total num">${t.total}</span>
    </li>`).join('');
  return { cls: 'race', html: `<div class="race-head"><h2 class="label">Team race</h2>${board.anyScore ? '' : '<span class="label">Starts at 0</span>'}</div><ol class="race-list">${rows}</ol>` };
}

function teamTile(board, i) {
  const t = board.teams[i];
  if (!t) return null;
  const n = Math.max(t.players.length, 1);
  const fs = n <= 8 ? 19 : Math.max(12, Math.floor((19 * 8) / n));
  const row = n <= 8 ? 38 : Math.max(18, Math.floor((38 * 8) / n));
  const rows = t.players.map((p) => `
    <li><span class="who">${esc(p.name)}${p.captain ? '<span class="cap" title="Captain">©</span>' : ''}</span>
    <span class="score" data-k="${esc(p.name)}" data-v="${p.score}">${p.score}</span></li>`).join('');
  const cap = [t.colourName, t.captain ? `Captain ${t.captain.split(' ')[0]}` : ''].filter(Boolean).map(esc).join(' · ');
  return {
    cls: 'team',
    style: `--team:${t.colour};--fs:${fs}px;--row:${row}px`,
    html: `<div class="team-strip"></div>
      <div class="team-head"><div><h2 class="team-name">${esc(t.name)}</h2>${cap ? `<p class="team-cap">${cap}</p>` : ''}</div>
      <p class="team-total num">${t.total}<small>PTS</small></p></div>
      <ul class="team-list">${rows || '<li><span class="who">No players yet</span></li>'}</ul>`,
  };
}

function rankList(list, startRank, count, small) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const p = list[i];
    items.push(p
      ? `<li><span class="n num">${startRank + i}</span><span class="swatch" style="--team:${teamColour(p)}"></span><span class="who">${esc(p.name)}</span><span class="score" data-k="${esc(p.name)}" data-v="${p.score}">${p.score}</span></li>`
      : `<li><span class="n num">${startRank + i}</span><span></span><span class="who" style="color:var(--muted)">TBC</span><span class="score">0</span></li>`);
  }
  return `<ol class="top-list${small ? ' small' : ''}">${items.join('')}</ol>`;
}

function topTile(board) {
  const n = state.config.topCount || 10;
  return { cls: 'top', html: `<h2 class="label">Top ${n}</h2>${rankList(board.top.slice(0, n), 1, n)}` };
}

function bottomTile(board) {
  const n = state.config.bottomCount || 5;
  const list = board.anyScore ? board.ranked.slice(-n) : [];
  const start = board.anyScore ? board.ranked.length - list.length + 1 : 1;
  return { cls: 'top', html: `<h2 class="label">Bottom ${n}</h2>${rankList(list, start, n, true)}` };
}

function awardCard(a) {
  if (!a) return '';
  let body = tbc();
  if (a.winners.length) {
    const names = a.winners.map((w) => w.name);
    const teams = [...new Set(a.winners.map((w) => (w.teamIndex >= 0 ? state.config.teams[w.teamIndex].name : '')).filter(Boolean))];
    const label = names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0];
    const meta = `<b>${esc(formatValue(a.value, a.unit))}${esc(a.suffix || '')}</b>${names.length > 1 ? ` · Tied with ${esc(names.slice(1).join(', '))}` : teams[0] ? ` · ${esc(teams[0])}` : ''}`;
    body = `<p class="award-name" title="${esc(names.join(', '))}">${esc(label)}</p><p class="award-meta">${meta}</p>`;
  }
  return `<div class="award"><h3 class="label">${esc(a.title)}</h3>${body}</div>`;
}

function awardsTile(board) {
  if (!board.awards.length) return null;
  return { cls: 'awards', html: board.awards.map(awardCard).join('') };
}

function awardTile(board, i) {
  const a = board.awards[i];
  return a ? { cls: 'awards', html: awardCard(a) } : null;
}

function winnerTile(board) {
  const t = board.leadingTeam;
  const body = state.config.revealWinner && t ? `<p class="big-name">${esc(t.name)}</p><p class="award-meta"><b>${t.total} pts</b></p>` : tbc();
  return { cls: 'single', html: `<h2 class="label">Winning team</h2>${body}` };
}

function leaderTile(board) {
  let body = tbc();
  if (board.leaders.length) {
    const p = board.leaders[0];
    const extra = board.leaders.length > 1 ? ` +${board.leaders.length - 1}` : '';
    body = `<p class="big-name">${esc(p.name)}${esc(extra)}</p><p class="award-meta"><b>${p.score} pts</b>${p.teamIndex >= 0 ? ` · ${esc(state.config.teams[p.teamIndex].name)}` : ''}</p>`;
  }
  return { cls: 'single', html: `<h2 class="label">In the lead</h2>${body}` };
}

function rulesTile() {
  const c = state.config;
  const rules = (c.rulesText || []).map((r) => `<li>${esc(r)}</li>`).join('');
  const sched = (c.schedule || []).map((s) => {
    const m = String(s).match(/^(\d{1,2}[:.]\d{2}(?:\s*[–-]\s*\d{1,2}[:.]\d{2})?)\s*(.*)$/);
    return m ? `<li><span class="t">${esc(m[1])}</span><span>${esc(m[2])}</span></li>` : `<li>${esc(s)}</li>`;
  }).join('');
  return { cls: '', html: `<h2 class="label">Rules and schedule</h2><div class="rules-cols"><ul>${rules}</ul><ul class="sched">${sched}</ul></div>` };
}

const RENDER = {
  race: raceTile,
  team: (b, t) => teamTile(b, t.ref),
  top: topTile,
  bottom: bottomTile,
  awards: awardsTile,
  award: (b, t) => awardTile(b, t.ref),
  winner: winnerTile,
  leader: leaderTile,
  rules: rulesTile,
  teams: raceTile, // older boards: the team leaderboard became the team race
};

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
  root.setProperty('--panel', b.panel);
  root.setProperty('--accent', b.accent);
  root.setProperty('--text', b.text);
  $('#title').textContent = b.title;
  $('#subtitle').textContent = b.subtitle;
  const logo = $('#logo');
  if (b.logo && /^data:image\//.test(b.logo)) {
    logo.className = 'img';
    const img = new Image();
    img.src = b.logo;
    img.alt = '';
    logo.replaceChildren(img);
  } else {
    logo.className = '';
    logo.textContent = b.logoText || '';
  }
  document.title = `${b.title} · Geko`;
}

function render() {
  if (!state) return;
  applyBranding();
  const prev = editing ? $('#grid').querySelector('[data-id].grabbed')?.dataset.id : null;
  const board = buildBoard(state);
  const grid = $('#grid');
  const frag = document.createDocumentFragment();
  for (const t of state.config.layout || []) {
    if (!t.show || !RENDER[t.type]) continue;
    const out = RENDER[t.type](board, t);
    if (!out) continue;
    const el = document.createElement('article');
    el.className = `tile ${out.cls || ''}${t.id === prev ? ' grabbed' : ''}`;
    el.dataset.id = t.id;
    el.setAttribute('aria-label', TILE_NAMES[t.type] || t.type);
    el.style.cssText = `grid-column:${t.col} / span ${t.w};grid-row:${t.row} / span ${t.h};${out.style || ''}`;
    el.innerHTML = out.html;
    frag.appendChild(el);
  }
  grid.replaceChildren(frag);

  // Grow race bars from where they were, so changes animate.
  const fills = [...grid.querySelectorAll('.race-fill')];
  fills.forEach((f) => { f.style.width = `${prevRace.get(f.dataset.team) ?? 0}%`; });
  requestAnimationFrame(() => requestAnimationFrame(() => fills.forEach((f) => { f.style.width = `${f.dataset.w}%`; })));
  prevRace = new Map(fills.map((f) => [f.dataset.team, Number(f.dataset.w)]));

  // Flash scores that went up since the last update.
  const next = new Map();
  grid.querySelectorAll('.score[data-k]').forEach((p) => {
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
  $('#pin').hidden = false;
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
    if (editing) return;
    const next = await load('view', demoState, force || !state ? null : state.version);
    lastOk = Date.now();
    if (editing) return;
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

setupEditor({
  getState: () => state,
  show: (st) => { state = st; render(); },
  setEditing: (on) => { editing = on; document.body.classList.toggle('editing', on); },
  done: () => refresh(true),
});

fit();
setupPinPad();
setInterval(tickClock, 1000);
keepAwake();
detectMode().then(() => refresh(true));
