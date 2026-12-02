// Where Geko keeps its board.
// Hosted ("server") mode: the Cloudflare Worker API at /api/state, shared by every TV.
// Preview ("local") mode: this browser's storage, used when no API is reachable.

import { emptyState, defaultConfig, defaultLayout, LAYOUT_VERSION } from './defaults.js';

const LS_STATE = 'geko:state';
const LS_PIN = 'geko:pin';
const LS_ADMIN_PIN = 'geko:adminPin';

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } }
function lsDel(k) { try { localStorage.removeItem(k); } catch { /* storage blocked */ } }

export class PinError extends Error {
  constructor(message, locked = false) { super(message); this.locked = locked; }
}

/** Fill in any settings added in newer versions so old saved boards keep working. */
export function upgrade(state) {
  const base = emptyState();
  if (!state || typeof state !== 'object') return base;
  const def = defaultConfig();
  const cfg = { ...def, ...(state.config || {}) };
  cfg.branding = { ...def.branding, ...(cfg.branding || {}) };
  cfg.scoring = { ...def.scoring, ...(cfg.scoring || {}) };
  cfg.localPins = { ...def.localPins, ...(cfg.localPins || {}) };
  // Boards saved before the redesign move to the new layout and colours.
  if (((state.config && state.config.layoutVersion) || 1) < LAYOUT_VERSION) {
    cfg.layout = defaultLayout();
    cfg.layoutVersion = LAYOUT_VERSION;
    if (cfg.branding.bg === '#3b1196' && cfg.branding.panel === '#3d0f86') {
      Object.assign(cfg.branding, { bg: def.branding.bg, bg2: def.branding.bg2, panel: def.branding.panel, accent: def.branding.accent, text: def.branding.text });
    }
  }
  return { ...base, ...state, config: cfg, data: { ...base.data, ...(state.data || {}) }, mapping: state.mapping || {} };
}

let modeCache = null;

export async function detectMode() {
  if (modeCache) return modeCache;
  try {
    const r = await fetch('api/health', { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    modeCache = j && j.geko ? 'server' : 'local';
  } catch {
    modeCache = 'local';
  }
  return modeCache;
}

export const pins = {
  view: () => lsGet(LS_PIN) || '',
  admin: () => lsGet(LS_ADMIN_PIN) || '',
  setView: (p) => (p ? lsSet(LS_PIN, p) : lsDel(LS_PIN)),
  setAdmin: (p) => (p ? lsSet(LS_ADMIN_PIN, p) : lsDel(LS_ADMIN_PIN)),
};

function localState() {
  const raw = lsGet(LS_STATE);
  if (raw) {
    try { return upgrade(JSON.parse(raw)); } catch { /* fall through */ }
  }
  return null;
}

/**
 * Load the board. `kind` is 'view' (TV) or 'admin' (settings page).
 * Throws PinError when the PIN is missing or wrong.
 * `seed` is used in preview mode the first time, so the page never opens empty.
 */
export async function load(kind = 'view', seed = null, knownVersion = null) {
  const mode = await detectMode();
  const pin = kind === 'admin' ? pins.admin() : pins.view() || pins.admin();
  if (mode === 'local') {
    let st = localState();
    if (!st) {
      st = upgrade((typeof seed === 'function' ? seed() : seed) || emptyState());
      lsSet(LS_STATE, JSON.stringify(st));
    }
    const need = kind === 'admin' ? st.config.localPins.admin : st.config.localPins.view;
    const alt = kind === 'view' ? st.config.localPins.admin : '';
    if (need && pin !== need && !(alt && pin === alt)) throw new PinError(pin ? 'That PIN is not right. Try again.' : 'Enter the PIN to open this board.');
    if (knownVersion !== null && st.version === knownVersion) return null;
    return st;
  }
  const url = `api/state${kind === 'admin' ? '?scope=admin' : ''}${knownVersion !== null ? `${kind === 'admin' ? '&' : '?'}v=${knownVersion}` : ''}`;
  const r = await fetch(url, { headers: { 'x-geko-pin': pin }, cache: 'no-store' });
  if (r.status === 401) throw new PinError(pin ? 'That PIN is not right. Try again.' : 'Enter the PIN to open this board.');
  if (r.status === 429) throw new PinError('Too many wrong PINs. Wait 10 minutes and try again.', true);
  if (!r.ok) throw new Error(`The board could not load (error ${r.status}).`);
  const j = await r.json();
  if (j.unchanged) return null;
  return upgrade(j.state || emptyState());
}

/** Save the board (admin only). Returns the saved state with its new version number. */
export async function save(state) {
  const mode = await detectMode();
  const next = { ...state, version: (state.version || 0) + 1, updatedAt: new Date().toISOString() };
  if (mode === 'local') {
    lsSet(LS_STATE, JSON.stringify(next));
    try { new BroadcastChannel('geko').postMessage({ version: next.version }); } catch { /* not supported */ }
    return next;
  }
  const r = await fetch('api/state', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-geko-pin': pins.admin() },
    body: JSON.stringify(next),
  });
  if (r.status === 401) throw new PinError('Your admin PIN is not right. Sign in again.');
  if (r.status === 413) throw new Error('That is too much to save. Use a smaller logo image.');
  if (!r.ok) throw new Error(`Saving failed (error ${r.status}). Try again.`);
  const j = await r.json();
  return upgrade(j.state);
}

/** Call `onChange` whenever another tab or device saves. Returns a stop function. */
export function watch(onChange, seconds = 10) {
  let stopped = false;
  let bc = null;
  try {
    bc = new BroadcastChannel('geko');
    bc.onmessage = () => !stopped && onChange();
  } catch { /* not supported */ }
  const onStorage = (e) => { if (e.key === LS_STATE && !stopped) onChange(); };
  try { window.addEventListener('storage', onStorage); } catch { /* ignore */ }
  const t = setInterval(() => !stopped && onChange(), Math.max(3, seconds) * 1000);
  return () => {
    stopped = true;
    clearInterval(t);
    if (bc) bc.close();
    window.removeEventListener('storage', onStorage);
  };
}
