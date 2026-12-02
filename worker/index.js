// Geko server: a Cloudflare Worker that serves the app and stores one shared board in KV.
//
// Secrets (set with `npx wrangler secret put NAME`):
//   VIEW_PIN   PIN that TVs enter to show the board (optional; without it the board is open)
//   ADMIN_PIN  PIN for the Settings page; required before anything can be saved
//
// Routes:
//   GET  /api/health          -> { geko: true, viewPin: bool }
//   GET  /api/state[?v=N]     -> { state } or { unchanged: true } when the version is still N
//   PUT  /api/state           -> save the board (admin PIN), returns { state }

const MAX_BODY = 4 * 1024 * 1024; // 4 MB: room for a logo and a few thousand rows
const MAX_FAILS = 10; // wrong PINs per IP before a 10 minute lockout
const LOCK_SECONDS = 600;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

/** Compare two strings in constant time. */
async function same(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function failCount(env, ip) {
  return Number((await env.GEKO_KV.get(`fail:${ip}`)) || 0);
}
async function recordFail(env, ip) {
  const n = (await failCount(env, ip)) + 1;
  await env.GEKO_KV.put(`fail:${ip}`, String(n), { expirationTtl: LOCK_SECONDS });
}

/**
 * Check the PIN in the x-geko-pin header.
 * 'view' accepts the view PIN or the admin PIN; 'admin' accepts only the admin PIN.
 * Returns null when allowed, or a Response to send back.
 */
async function guard(req, env, level) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  if ((await failCount(env, ip)) >= MAX_FAILS) return json({ error: 'locked' }, 429, { 'retry-after': String(LOCK_SECONDS) });
  const pin = req.headers.get('x-geko-pin') || '';
  if (level === 'admin' && !env.ADMIN_PIN) return json({ error: 'ADMIN_PIN is not set on the server' }, 503);
  if (level === 'view' && !env.VIEW_PIN) return null;
  const ok = (await same(pin, env.ADMIN_PIN || '\u0000no-admin')) || (level === 'view' && (await same(pin, env.VIEW_PIN)));
  if (ok) return null;
  if (pin) await recordFail(env, ip);
  return json({ error: 'pin' }, 401);
}

async function readState(env) {
  const raw = await env.GEKO_KV.get('state');
  return raw ? JSON.parse(raw) : null;
}

async function api(req, env, url) {
  if (url.pathname === '/api/health') return json({ geko: true, viewPin: Boolean(env.VIEW_PIN) });

  if (url.pathname === '/api/state' && req.method === 'GET') {
    const level = url.searchParams.get('scope') === 'admin' ? 'admin' : 'view';
    const denied = await guard(req, env, level);
    if (denied) return denied;
    const state = await readState(env);
    const v = url.searchParams.get('v');
    if (v !== null && state && String(state.version) === v) return json({ unchanged: true });
    if (state && level === 'view' && state.config) state.config.localPins = { view: '', admin: '' };
    return json({ state });
  }

  if (url.pathname === '/api/state' && req.method === 'PUT') {
    const denied = await guard(req, env, 'admin');
    if (denied) return denied;
    const len = Number(req.headers.get('content-length') || 0);
    if (len > MAX_BODY) return json({ error: 'too large' }, 413);
    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: 'too large' }, 413);
    let incoming;
    try { incoming = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
    if (!incoming || typeof incoming !== 'object' || !incoming.config) return json({ error: 'bad state' }, 400);
    const current = await readState(env);
    const state = {
      ...incoming,
      version: (current?.version || 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    // PINs live in server secrets on the hosted version, never in the saved board.
    state.config.localPins = { view: '', admin: '' };
    await env.GEKO_KV.put('state', JSON.stringify(state));
    return json({ state });
  }

  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (err) {
        return json({ error: 'server', detail: String(err && err.message) }, 500);
      }
    }
    const res = await env.ASSETS.fetch(req);
    const headers = new Headers(res.headers);
    headers.set('x-content-type-options', 'nosniff');
    headers.set('referrer-policy', 'same-origin');
    return new Response(res.body, { status: res.status, headers });
  },
};
