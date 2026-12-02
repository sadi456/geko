// Geko core: parsing, column mapping, scoring and ranking.
// Pure functions only (no DOM), so they run in the browser and in Node tests.

export const ROLES = ['name', 'team', 'points', 'metric', 'ignore'];

/* ---------- Parsing ---------- */

/** Parse CSV text (comma, semicolon or tab separated) into an array of row arrays. */
export function parseCSV(text) {
  text = String(text || '').replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t']
    .map((d) => [d, firstLine.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/** Turn row arrays into { headers, rows: [{header: value}] }. Finds the header row automatically. */
export function toTable(rowArrays) {
  // Header row = first row within the first 10 that has the most non-empty text cells.
  let headerIdx = 0;
  let best = -1;
  rowArrays.slice(0, 10).forEach((r, i) => {
    const score = r.filter((c) => String(c).trim() && isNaN(Number(String(c).replace(/[,£$€%]/g, '')))).length;
    if (score > best) { best = score; headerIdx = i; }
  });
  const rawHeaders = (rowArrays[headerIdx] || []).map((h, i) => String(h).trim() || `Column ${i + 1}`);
  const seen = {};
  const headers = rawHeaders.map((h) => {
    seen[h] = (seen[h] || 0) + 1;
    return seen[h] > 1 ? `${h} (${seen[h]})` : h;
  });
  const rows = rowArrays.slice(headerIdx + 1).map((r) => {
    const o = {};
    headers.forEach((h, i) => { o[h] = r[i] === undefined || r[i] === null ? '' : r[i]; });
    return o;
  });
  return { headers, rows };
}

/**
 * Read a number from messy spreadsheet text.
 * "1,234" -> 1234, "£12.5k" -> 12500, "45%" -> 45,
 * durations "01:30:00" / "1:30" / "1h 30m" / "90m" -> minutes.
 */
export function parseValue(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v === null || v === undefined) return 0;
  let s = String(v).trim().toLowerCase();
  if (!s || s === '-' || s === 'n/a') return 0;
  // h:mm:ss or h:mm (treated as hours:minutes)
  let m = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 60 : 0);
  // 1h 30m / 2h / 45m / 30s
  if (/^(\d+(\.\d+)?\s*h(ours?|rs?)?)?\s*(\d+(\.\d+)?\s*m(ins?|inutes?)?)?\s*(\d+\s*s(ecs?|econds?)?)?$/.test(s) && /[hms]/.test(s)) {
    const h = s.match(/(\d+(?:\.\d+)?)\s*h/);
    const mi = s.match(/(\d+(?:\.\d+)?)\s*m/);
    const se = s.match(/(\d+)\s*s/);
    return (h ? Number(h[1]) * 60 : 0) + (mi ? Number(mi[1]) : 0) + (se ? Number(se[1]) / 60 : 0);
  }
  s = s.replace(/[£$€,%\s]/g, '');
  m = s.match(/^(-?\d+(?:\.\d+)?)(k|m)?$/);
  if (m) return Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1);
  return NaN;
}

/* ---------- Mapping ---------- */

export function slug(header) {
  const s = String(header)
    .toLowerCase()
    .replace(/>=?/g, ' over ')
    .replace(/<=?/g, ' under ')
    .replace(/[£$€]/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s || 'metric';
}

const NAME_RE = /^(agent|rep|employee|colleague|advisor|adviser|user|person|player|seller|staff|full|first)?[\s_]*(name|agent|rep|employee|advisor|adviser|colleague|player|seller)$/i;
const TEAM_RE = /\b(team|squad|group|pod|crew)\b/i;
const POINTS_RE = /^(total\s*)?(points?|pts|score)(\s*total)?$/i;
const MAX_RE = /\b(biggest|largest|highest|max(imum)?|best|top)\b/i;
const DURATION_RE = /\b(time|duration|talk|hours?|mins?|minutes?)\b/i;
const MONEY_RE = /(£|\$|€|\bvalue\b|\brevenue\b|\bamount\b|\bgbp\b)/i;

function looksNumeric(values) {
  const filled = values.filter((v) => String(v).trim() !== '');
  if (!filled.length) return false;
  const ok = filled.filter((v) => !Number.isNaN(parseValue(v))).length;
  return ok / filled.length >= 0.8;
}

/**
 * Suggest a role for every column. `saved` is the mapping remembered from the last
 * import (keyed by header text), so repeat uploads of the same export need no clicks.
 */
export function guessMapping(headers, rows, saved = {}) {
  const mapping = {};
  const usedKeys = new Set();
  let haveName = false;
  let haveTeam = false;
  let havePoints = false;
  for (const h of headers) {
    const key = h.trim().toLowerCase();
    if (saved[key]) {
      mapping[h] = { ...saved[key] };
      if (mapping[h].role === 'name') haveName = true;
      if (mapping[h].role === 'team') haveTeam = true;
      if (mapping[h].role === 'points') havePoints = true;
      if (mapping[h].key) usedKeys.add(mapping[h].key);
    }
  }
  for (const h of headers) {
    if (mapping[h]) continue;
    const values = rows.map((r) => r[h]);
    const numeric = looksNumeric(values);
    const clean = h.trim();
    if (!haveName && !numeric && NAME_RE.test(clean.replace(/[^a-z\s_]/gi, ''))) {
      mapping[h] = { role: 'name' }; haveName = true; continue;
    }
    if (!haveTeam && !numeric && TEAM_RE.test(clean)) {
      mapping[h] = { role: 'team' }; haveTeam = true; continue;
    }
    if (!havePoints && numeric && POINTS_RE.test(clean)) {
      mapping[h] = { role: 'points' }; havePoints = true; continue;
    }
    if (numeric) {
      let k = slug(clean);
      let n = 2;
      while (usedKeys.has(k)) k = `${slug(clean)}_${n++}`;
      usedKeys.add(k);
      const isDuration = DURATION_RE.test(clean) || values.some((v) => /^\d+:\d{2}/.test(String(v).trim()));
      mapping[h] = {
        role: 'metric',
        key: k,
        label: clean,
        agg: MAX_RE.test(clean) ? 'max' : 'sum',
        unit: isDuration ? 'duration' : MONEY_RE.test(clean) ? 'money' : 'count',
      };
      continue;
    }
    mapping[h] = { role: 'ignore' };
  }
  // Fallback: no obvious name column -> first text column.
  if (!haveName) {
    const firstText = headers.find((h) => mapping[h].role === 'ignore');
    if (firstText) mapping[firstText] = { role: 'name' };
  }
  return mapping;
}

/** Remember a confirmed mapping so the next upload of the same export maps itself. */
export function rememberMapping(mapping, saved = {}) {
  const out = { ...saved };
  for (const [h, m] of Object.entries(mapping)) out[h.trim().toLowerCase()] = { ...m };
  return out;
}

/** Collapse rows into one record per person, summing (or taking the max of) each metric. */
export function applyMapping(rows, mapping) {
  const cols = Object.entries(mapping);
  const nameCol = cols.find(([, m]) => m.role === 'name')?.[0];
  if (!nameCol) throw new Error('Pick which column holds the person’s name.');
  const teamCol = cols.find(([, m]) => m.role === 'team')?.[0];
  const pointsCol = cols.find(([, m]) => m.role === 'points')?.[0];
  const metricCols = cols.filter(([, m]) => m.role === 'metric');
  const byName = new Map();
  for (const r of rows) {
    const name = String(r[nameCol] ?? '').trim();
    if (!name || /^(total|grand total|sum|average)$/i.test(name)) continue;
    const id = name.toLowerCase();
    if (!byName.has(id)) byName.set(id, { name, team: '', points: null, metrics: {} });
    const p = byName.get(id);
    const team = teamCol ? String(r[teamCol] ?? '').trim() : '';
    if (team && !p.team) p.team = team;
    if (pointsCol) {
      const v = parseValue(r[pointsCol]);
      if (!Number.isNaN(v)) p.points = (p.points || 0) + v;
    }
    for (const [h, m] of metricCols) {
      const v = parseValue(r[h]);
      if (Number.isNaN(v)) continue;
      const cur = p.metrics[m.key];
      p.metrics[m.key] = cur === undefined ? v : m.agg === 'max' ? Math.max(cur, v) : cur + v;
    }
  }
  return [...byName.values()];
}

/** Metric definitions (key, label, unit, agg) found in a mapping. */
export function metricsFromMapping(mapping) {
  return Object.values(mapping)
    .filter((m) => m.role === 'metric')
    .map(({ key, label, unit, agg }) => ({ key, label, unit, agg }));
}

/* ---------- Scoring ---------- */

/**
 * Points for one person from the scoring rules.
 * Rule: { metric, points, every, cap } -> floor(value / every) * points, capped at `cap` if set.
 */
export function scoreFromRules(metrics, rules) {
  let total = 0;
  for (const r of rules || []) {
    const v = Number(metrics[r.metric] || 0);
    const every = Number(r.every) > 0 ? Number(r.every) : 1;
    let pts = Math.floor(v / every + 1e-9) * Number(r.points || 0);
    if (r.cap !== undefined && r.cap !== null && r.cap !== '' && Number.isFinite(Number(r.cap))) {
      pts = Math.min(pts, Number(r.cap));
    }
    total += pts;
  }
  return total;
}

export function scorePlayers(players, scoring = {}) {
  return players.map((p) => {
    const useColumn = scoring.mode === 'column' && p.points !== null && p.points !== undefined;
    return { ...p, score: useColumn ? Number(p.points) : scoreFromRules(p.metrics || {}, scoring.rules) };
  });
}

/* ---------- Leaderboard ---------- */

const byScore = (a, b) => b.score - a.score || a.name.localeCompare(b.name);

function teamKey(s) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Match a team name from the data to a configured team (exact, then loose). */
export function findTeam(teams, name) {
  const k = teamKey(name);
  if (!k) return -1;
  let i = teams.findIndex((t) => teamKey(t.name) === k);
  if (i < 0) i = teams.findIndex((t) => teamKey(t.name).includes(k) || k.includes(teamKey(t.name)) || (t.aliases || []).some((a) => teamKey(a) === k));
  return i;
}

/**
 * Everything the TV view needs, worked out from saved state.
 */
export function buildBoard(state) {
  const cfg = state.config;
  const teams = cfg.teams.map((t) => ({ ...t, players: [], total: 0 }));
  const scored = scorePlayers(state.data?.players || [], cfg.scoring).map((p) => {
    const ti = findTeam(cfg.teams, p.team);
    return { ...p, teamIndex: ti, captain: ti >= 0 && teamKey(cfg.teams[ti].captain) === teamKey(p.name) };
  });
  // Roster names typed into team settings show up even before any data arrives.
  teams.forEach((t, ti) => {
    for (const rosterName of t.roster || []) {
      if (!scored.some((p) => teamKey(p.name) === teamKey(rosterName))) {
        scored.push({ name: rosterName, team: t.name, score: 0, metrics: {}, teamIndex: ti, captain: teamKey(t.captain) === teamKey(rosterName) });
      }
    }
  });
  for (const p of scored) {
    if (p.teamIndex >= 0) {
      teams[p.teamIndex].players.push(p);
      teams[p.teamIndex].total += p.score;
    }
  }
  teams.forEach((t) => t.players.sort((a, b) => (b.captain - a.captain) || byScore(a, b)));
  const ranked = [...scored].sort(byScore);
  const anyScore = ranked.some((p) => p.score > 0);
  const teamRank = teams.map((t, i) => ({ name: t.name, colour: t.colour, total: t.total, index: i })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const leadingTeam = teamRank[0] && teamRank[0].total > 0 && (teamRank.length < 2 || teamRank[0].total > teamRank[1].total) ? teamRank[0] : null;
  const leaders = anyScore ? ranked.filter((p) => p.score === ranked[0].score) : [];

  const awards = (cfg.awards || []).map((a) => {
    const vals = scored.map((p) => ({ p, v: Number(p.metrics?.[a.metric] || 0) })).filter((x) => x.v > 0);
    if (!vals.length) return { ...a, winners: [], value: 0 };
    const top = Math.max(...vals.map((x) => x.v));
    return { ...a, winners: vals.filter((x) => x.v === top).map((x) => x.p), value: top };
  });

  return {
    teams,
    teamRank,
    ranked,
    anyScore,
    top: ranked.slice(0, 10),
    bottom: anyScore ? ranked.slice(-5) : [],
    leaders,
    leadingTeam,
    awards,
  };
}

/* ---------- Formatting ---------- */

export function formatValue(v, unit) {
  v = Number(v || 0);
  if (unit === 'duration') {
    const h = Math.floor(v / 60);
    const m = Math.round(v % 60);
    return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
  }
  if (unit === 'money') return `£${Math.round(v).toLocaleString('en-GB')}`;
  return Number.isInteger(v) ? v.toLocaleString('en-GB') : v.toFixed(1);
}
