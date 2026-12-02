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
    const looksLikeDate = (h) => rows.slice(0, 5).some((r) => /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(String(r[h] ?? '').trim()));
    const firstText = headers.find((h) => mapping[h].role === 'ignore' && !looksLikeDate(h));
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

export const ROWS_METRIC = { key: '_rows', label: 'Entries (rows in file)', unit: 'count', agg: 'sum' };

/**
 * Collapse rows into one record per person, summing (or taking the max of) each metric.
 * Also counts each person's rows (metric `_rows`), e.g. one row per opportunity.
 * `opts.teamOf` (Map of lower-case name -> team) fills in teams the sheet doesn't have.
 */
export function applyMapping(rows, mapping, opts = {}) {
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
    if (!byName.has(id)) byName.set(id, { name, team: '', points: null, metrics: { _rows: 0 } });
    const p = byName.get(id);
    p.metrics._rows += 1;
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
  const people = [...byName.values()];
  if (opts.teamOf) for (const p of people) if (!p.team) p.team = opts.teamOf.get(p.name.toLowerCase()) || '';
  return people;
}

/* ---------- Workbooks ---------- */

/**
 * Which sheets of a workbook look like a table of people.
 * `sheets` = [{ name, rowArrays }]. Returns the usable ones, fullest first.
 */
export function usableSheets(sheets) {
  const out = [];
  for (const sh of sheets) {
    const arrays = (sh.rowArrays || []).filter((r) => r.some((c) => String(c).trim() !== ''));
    if (arrays.length < 2) continue;
    const { headers, rows } = toTable(arrays);
    const mapping = guessMapping(headers, rows);
    const nameCol = Object.keys(mapping).find((h) => mapping[h].role === 'name');
    // Only sheets with a column that is clearly a person's name.
    if (!nameCol || !NAME_RE.test(nameCol.trim().replace(/[^a-z\s_]/gi, ''))) continue;
    const people = new Set(rows.map((r) => String(r[nameCol] ?? '').trim()).filter(Boolean));
    if (!people.size) continue;
    const hasTeam = Object.values(mapping).some((m) => m.role === 'team');
    const filled = arrays.reduce((n, r) => n + r.filter((c) => String(c).trim()).length, 0);
    out.push({ name: sh.name, rowArrays: arrays, people: people.size, hasTeam, filled });
  }
  return out.sort((a, b) => b.filled - a.filled);
}

/** Name -> team from every sheet that has both (staff lists first, as they hold the most people). */
export function teamLookup(sheets) {
  const map = new Map();
  const used = [];
  for (const sh of [...sheets].sort((a, b) => b.people - a.people)) {
    if (!sh.hasTeam) continue;
    const { headers, rows } = toTable(sh.rowArrays);
    const mapping = guessMapping(headers, rows);
    const nameCol = headers.find((h) => mapping[h].role === 'name');
    const teamCol = headers.find((h) => mapping[h].role === 'team');
    let added = 0;
    for (const r of rows) {
      const n = String(r[nameCol] ?? '').trim().toLowerCase();
      const t = String(r[teamCol] ?? '').trim();
      if (n && t && !map.has(n)) { map.set(n, t); added++; }
    }
    if (added) used.push(sh.name);
  }
  return map.size ? { sheet: used[0], sheets: used, map } : null;
}

/** What one row stands for, from the sheet name: "TODAY_Opps" -> "opps", otherwise "entries". */
export function rowsWord(sheetName) {
  const m = String(sheetName || '').match(/([A-Za-z]{3,}s)\s*$/);
  return m ? m[1].toLowerCase() : 'entries';
}

/**
 * Sensible scoring for a new file: its Points column, else the rules if they use the
 * file's measures, else rank by the first measure (counts before money and time).
 */
export function suggestScoring(mapping, scoring, opts = {}) {
  if (Object.values(mapping).some((m) => m.role === 'points')) return { ...scoring, mode: 'column' };
  const metrics = metricsFromMapping(mapping);
  const keys = new Set([...metrics.map((m) => m.key), ROWS_METRIC.key]);
  if (scoring.mode === 'metric' && keys.has(scoring.metric)) return scoring;
  if ((scoring.rules || []).some((r) => keys.has(r.metric))) return { ...scoring, mode: 'rules' };
  // One row per opp/deal/call: rank by how many each person has.
  if (opts.rowsRepeat) return { ...scoring, mode: 'metric', metric: ROWS_METRIC.key };
  const pick = metrics.find((m) => m.unit === 'count' && m.agg !== 'max') || metrics[0] || ROWS_METRIC;
  return { ...scoring, mode: 'metric', metric: pick.key };
}

/** Awards that fit a new file, when none of the current awards use its measures. */
export function suggestAwards(mapping, awards, opts = {}) {
  const metrics = metricsFromMapping(mapping);
  const keys = new Set([...metrics.map((m) => m.key), ROWS_METRIC.key]);
  if ((awards || []).some((a) => keys.has(a.metric))) return awards;
  const clean = (l) => l.replace(/\s*\(.*?\)\s*/g, ' ').replace(/_/g, ' ').trim().toLowerCase();
  const list = [];
  if (opts.rowsRepeat || !metrics.length) list.push({ title: `Most ${opts.rowsLabel || 'entries'}`, metric: ROWS_METRIC.key, unit: 'count' });
  for (const m of metrics) {
    const word = m.agg === 'max' ? 'Biggest' : m.unit === 'count' ? 'Most' : 'Highest';
    list.push({ title: `${word} ${clean(m.label)}`, metric: m.key, unit: m.unit });
  }
  return list.slice(0, 5);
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
  if (scoring.mode === 'metric') {
    return players.map((p) => ({ ...p, score: Math.round(Number(p.metrics?.[scoring.metric] || 0) * 100) / 100 }));
  }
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
