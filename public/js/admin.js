// Geko settings page.
import {
  parseCSV, toTable, guessMapping, rememberMapping, applyMapping, metricsFromMapping,
  buildBoard, formatValue, findTeam, ROLES, ROWS_METRIC, usableSheets, teamLookup, suggestScoring, suggestAwards, rowsWord,
} from './core.js';
import { PALETTE, defaultLayout, inkFor } from './defaults.js';
import { tileLabel, clashes, withAllTeams } from './layout.js';
import { load, save, pins, PinError, detectMode } from './store.js';
import { demoState, sampleRows, SAMPLE_HEADERS } from './demo.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clone = (o) => JSON.parse(JSON.stringify(o));

let saved = null; // what the TVs show
let draft = null; // what is being edited
let pending = null; // an upload waiting for confirmation: sheets, chosen sheet, rows, mapping, scoring
let mode = 'local';

/* ---------- Helpers ---------- */
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('bad', bad);
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3200);
}

function dirty() {
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  $('#savebar').hidden = !changed;
  return changed;
}

function touch() { dirty(); }

/** All measures Geko knows about: from the last import plus any used in settings. */
function knownMetrics() {
  const list = [...(draft.config.metrics || [])];
  const have = new Set(list.map((m) => m.key));
  const add = (key, label) => { if (key && !have.has(key)) { have.add(key); list.push({ key, label: label || key }); } };
  (draft.config.scoring.rules || []).forEach((r) => add(r.metric, r.metric));
  (draft.config.awards || []).forEach((a) => add(a.metric, a.metric));
  return list;
}

function metricOptions(selected) {
  const opts = knownMetrics().map((m) => `<option value="${esc(m.key)}"${m.key === selected ? ' selected' : ''}>${esc(m.label)}</option>`);
  if (!selected) opts.unshift('<option value="" selected>Choose…</option>');
  return opts.join('');
}

const UNIT_OPTS = [['count', 'Number'], ['money', 'Money (£)'], ['duration', 'Time (minutes)']];
const unitOptions = (sel) => UNIT_OPTS.map(([v, l]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${l}</option>`).join('');

/* ---------- DATA: upload and column mapping ---------- */
function loadSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/xlsx.full.min.js';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => reject(new Error('The Excel reader did not load. Save the file as CSV and try again.'));
    document.head.appendChild(s);
  });
}

async function readFile(file) {
  const name = file.name || 'upload';
  if (/\.(xlsx|xls|ods)$/i.test(name)) {
    const XLSX = await loadSheetJS();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheets = wb.SheetNames.map((sn) => ({ name: sn, rowArrays: XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: false, defval: '' }) }));
    return { sheets, source: name };
  }
  return { sheets: [{ name: name, rowArrays: parseCSV(await file.text()) }], source: name };
}

/**
 * Start an import from one or more sheets. With a workbook, Geko opens the sheet used last
 * time (or the fullest one), offers the others in a picker, and borrows teams from any
 * sheet that lists people with their team.
 */
function startImport(sheets, source, pickName) {
  const usable = usableSheets(sheets);
  if (!usable.length) { toast('Geko couldn’t find a list of people in that file.', true); return; }
  const remembered = draft.config.lastSheet;
  const sheet = usable.find((x) => x.name === pickName) || usable.find((x) => x.name === remembered) || usable[0];
  const { headers, rows } = toTable(sheet.rowArrays);
  const mapping = guessMapping(headers, rows, draft.mapping || {});
  const hasTeam = Object.values(mapping).some((m) => m.role === 'team');
  const lookup = hasTeam ? null : teamLookup(usable.filter((x) => x.name !== sheet.name));
  pending = { sheets, usable, sheet: sheet.name, headers, rows, source, mapping, teamOf: lookup?.map || null, teamSheet: lookup?.sheet || '', teamSheets: lookup?.sheets.length || 0 };
  const people = applyMapping(rows, mapping);
  pending.rowsRepeat = rows.length > people.length;
  pending.rowsLabel = rowsWord(sheet.name);
  pending.scoring = suggestScoring(mapping, draft.config.scoring, { rowsRepeat: pending.rowsRepeat });
  renderMapper();
  $('#mapper').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** What the board will look like with the pending upload (nothing is changed yet). */
function planImport() {
  const players = applyMapping(pending.rows, pending.mapping, { teamOf: pending.teamOf });
  const cfg = clone(draft.config);
  const teamNames = [...new Set(players.map((p) => p.team).filter(Boolean))];
  // A file with completely different teams replaces the old ones.
  if (teamNames.length && !teamNames.some((t) => findTeam(cfg.teams, t) >= 0)) {
    cfg.teams = teamNames.map((t, i) => ({ name: t, colourName: '', colour: PALETTE[i % PALETTE.length], captain: '', roster: [] }));
  }
  for (const t of teamNames) {
    if (findTeam(cfg.teams, t) < 0) cfg.teams.push({ name: t, colourName: '', colour: PALETTE[cfg.teams.length % PALETTE.length], captain: '', roster: [] });
  }
  const fresh = [...metricsFromMapping(pending.mapping), { ...ROWS_METRIC, label: `Number of ${pending.rowsLabel} (rows)` }];
  cfg.metrics = [...fresh, ...(cfg.metrics || []).filter((m) => !fresh.some((f) => f.key === m.key))];
  cfg.scoring = pending.scoring;
  cfg.awards = suggestAwards(pending.mapping, cfg.awards, { rowsRepeat: pending.rowsRepeat, rowsLabel: pending.rowsLabel });
  cfg.layout = withAllTeams(cfg, cfg.layout);
  cfg.lastSheet = pending.sheet;
  return { players, cfg, teamNames };
}

function renderSteps() {
  const step = pending ? 2 : 1;
  [1, 2, 3].forEach((n) => {
    const li = $(`#step-${n}`);
    li.classList.toggle('on', n === step);
    li.classList.toggle('done', n < step);
  });
  $('#drop').hidden = Boolean(pending);
}

function renderMapper() {
  const box = $('#mapper');
  renderSteps();
  if (!pending) { box.hidden = true; return; }
  box.hidden = false;
  $('#map-table').classList.toggle('simple', !$('#map-advanced').checked);
  const roleLabel = { name: 'Person’s name', team: 'Team', points: 'Points', metric: 'Measure', ignore: 'Don’t use' };
  $('#map-table tbody').innerHTML = pending.headers.map((h, i) => {
    const m = pending.mapping[h];
    const samples = pending.rows.slice(0, 4).map((r) => r[h]).filter((v) => String(v).trim() !== '').slice(0, 3).join(', ');
    const isMetric = m.role === 'metric';
    return `<tr data-i="${i}" class="${m.role === 'ignore' ? 'off' : ''}">
      <td><strong>${esc(h)}</strong></td>
      <td class="samples" title="${esc(samples)}">${esc(samples)}</td>
      <td><select data-f="role" aria-label="Use ${esc(h)} as">${ROLES.map((r) => `<option value="${r}"${r === m.role ? ' selected' : ''}>${roleLabel[r]}</option>`).join('')}</select></td>
      <td>${isMetric ? `<input type="text" data-f="label" value="${esc(m.label)}" aria-label="Label for ${esc(h)}">` : ''}</td>
      <td class="adv">${isMetric ? `<select data-f="agg" aria-label="Combine ${esc(h)}"><option value="sum"${m.agg !== 'max' ? ' selected' : ''}>Adding up</option><option value="max"${m.agg === 'max' ? ' selected' : ''}>Highest value</option></select>` : ''}</td>
      <td class="adv">${isMetric ? `<select data-f="unit" aria-label="Show ${esc(h)} as">${unitOptions(m.unit)}</select>` : ''}</td>
    </tr>`;
  }).join('');
  renderImportPreview();
}

function slugKey(h) { return String(h).toLowerCase().replace(/>=?/g, ' over ').replace(/<=?/g, ' under ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'metric'; }

$('#map-table').addEventListener('change', (e) => {
  const tr = e.target.closest('tr');
  if (!tr || !pending) return;
  const h = pending.headers[Number(tr.dataset.i)];
  const m = pending.mapping[h];
  const f = e.target.dataset.f;
  if (f === 'role') {
    const role = e.target.value;
    // Only one name, team and points column.
    if (['name', 'team', 'points'].includes(role)) {
      for (const other of pending.headers) if (other !== h && pending.mapping[other].role === role) pending.mapping[other] = { role: 'ignore' };
    }
    pending.mapping[h] = role === 'metric'
      ? { role, key: m.key || slugKey(h), label: m.label || h, agg: m.agg || 'sum', unit: m.unit || 'count' }
      : { role };
    renderMapper();
    return;
  }
  m[f] = e.target.value;
  renderImportPreview();
});
$('#map-table').addEventListener('input', (e) => {
  if (e.target.dataset.f !== 'label' || !pending) return;
  const h = pending.headers[Number(e.target.closest('tr').dataset.i)];
  pending.mapping[h].label = e.target.value;
});

function rankOptions() {
  const sc = pending.scoring;
  const opts = [];
  if (Object.values(pending.mapping).some((m) => m.role === 'points')) opts.push(['column:', 'The Points column']);
  opts.push(['rules:', 'Points rules (More settings → Scoring)']);
  for (const m of [...metricsFromMapping(pending.mapping), ROWS_METRIC]) opts.push([`metric:${m.key}`, m.key === '_rows' ? `Number of ${pending.rowsLabel}` : m.label]);
  const cur = sc.mode === 'metric' ? `metric:${sc.metric}` : `${sc.mode}:`;
  return opts.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
}

function renderImportPreview() {
  const out = $('#import-preview');
  const sheetPick = pending.usable.length > 1
    ? `<label class="field"><span>Sheet</span><select id="sheet-pick">${pending.usable.map((x) => `<option${x.name === pending.sheet ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`
    : '';
  try {
    const { players, cfg, teamNames } = planImport();
    const trial = clone(draft);
    trial.config = cfg;
    trial.data.players = players;
    const board = buildBoard(trial);
    const noTeam = players.filter((p) => !p.team).length;
    out.innerHTML = `
      <div class="card choices">${sheetPick}
        <label class="field"><span>Rank people by</span><select id="rank-by">${rankOptions()}</select></label>
      </div>
      <div class="card"><h4>What Geko found</h4><ul>
        <li><span class="num">${pending.rows.length}</span> rows${pending.usable.length > 1 ? ` on the “${esc(pending.sheet)}” sheet` : ''}</li>
        <li><span class="num">${players.length}</span> people in <span class="num">${teamNames.length}</span> teams${pending.teamSheet ? ` (teams taken from the “${esc(pending.teamSheet)}” sheet${pending.teamSheets > 1 ? ` and ${pending.teamSheets - 1} more` : ''})` : ''}</li>
        ${noTeam > 0 ? `<li class="warn-text">${noTeam === 1 ? '1 person has' : `${noTeam} people have`} no team, so they only show in the Top list</li>` : ''}
        <li>Awards: ${esc(cfg.awards.map((a) => a.title).join(', ') || 'none')}</li>
      </ul></div>
      <div class="card"><h4>Top 5</h4><ol>
        ${board.top.slice(0, 5).map((p) => `<li>${esc(p.name)} <span class="num">${p.score}</span></li>`).join('') || '<li>No points yet</li>'}
      </ol></div>`;
  } catch (err) {
    out.innerHTML = `<div class="card choices">${sheetPick}</div><div class="card"><h4>Can’t use this yet</h4><p class="warn-text">${esc(err.message)}</p></div>`;
  }
  $('#sheet-pick')?.addEventListener('change', (e) => startImport(pending.sheets, pending.source, e.target.value));
  $('#rank-by')?.addEventListener('change', (e) => {
    const [mode, metric] = e.target.value.split(':');
    pending.scoring = mode === 'metric' ? { ...pending.scoring, mode, metric } : { ...pending.scoring, mode };
    renderImportPreview();
  });
}

function applyImport() {
  let plan;
  try { plan = planImport(); } catch (err) { toast(err.message, true); return false; }
  draft.config = plan.cfg;
  draft.mapping = rememberMapping(pending.mapping, draft.mapping || {});
  const src = pending.usable.length > 1 ? `${pending.source} (${pending.sheet})` : pending.source;
  draft.data = { players: plan.players, source: src, importedAt: new Date().toISOString() };
  pending = null;
  renderAll();
  return true;
}

$('#apply-import').addEventListener('click', async () => {
  if (applyImport()) await doSave('On the TVs now.');
});
$('#map-advanced').addEventListener('change', () => $('#map-table').classList.toggle('simple', !$('#map-advanced').checked));
$('#cancel-import').addEventListener('click', () => { pending = null; renderMapper(); });

async function handleFile(file) {
  if (!file) return;
  try {
    const { sheets, source } = await readFile(file);
    startImport(sheets, source);
  } catch (err) {
    toast(err.message || 'That file could not be read.', true);
  }
}
$('#file').addEventListener('change', (e) => { handleFile(e.target.files[0]); e.target.value = ''; });
const drop = $('#drop');
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); handleFile(e.dataTransfer.files[0]); });
document.addEventListener('paste', (e) => {
  if (e.target.closest('input, textarea')) return;
  const text = e.clipboardData?.getData('text/plain');
  if (text && /[\t,]/.test(text) && text.includes('\n')) startImport([{ name: 'pasted cells', rowArrays: parseCSV(text) }], 'pasted cells');
});

$('#use-sample').addEventListener('click', () => {
  const rows = sampleRows();
  startImport([{ name: 'example data', rowArrays: [SAMPLE_HEADERS, ...rows.map((r) => SAMPLE_HEADERS.map((h) => r[h]))] }], 'example data');
});

$('#clear-data').addEventListener('click', (e) => {
  const b = e.currentTarget;
  if (!b.classList.contains('armed')) {
    b.classList.add('armed');
    b.textContent = 'Press again to clear every score';
    setTimeout(() => { b.classList.remove('armed'); b.textContent = 'Clear all scores'; }, 4000);
    return;
  }
  b.classList.remove('armed');
  b.textContent = 'Clear all scores';
  draft.data = { players: [], source: '', importedAt: new Date().toISOString() };
  renderAll();
  doSave('Scores cleared on the TVs.');
});

function renderDataSummary() {
  const d = draft.data;
  const live = saved?.data || d;
  const liveWhen = live.importedAt ? new Date(live.importedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  $('#data-summary').textContent = live.players.length
    ? `The TVs are showing ${live.players.length} people from ${live.source || 'your last upload'}${liveWhen ? `, updated ${liveWhen}` : ''}.`
    : 'No scores yet. The TVs show zeros and TBC until you upload a file.';
}

/* ---------- TEAMS ---------- */
function renderTeams() {
  $('#team-table tbody').innerHTML = draft.config.teams.map((t, i) => `
    <tr data-i="${i}">
      <td><input type="text" data-f="name" value="${esc(t.name)}" aria-label="Team name"></td>
      <td><input type="text" data-f="colourName" value="${esc(t.colourName)}" aria-label="Colour label" placeholder="e.g. Green"></td>
      <td><input type="color" data-f="colour" value="${esc(t.colour)}" aria-label="Team colour"></td>
      <td><input type="text" data-f="captain" value="${esc(t.captain)}" aria-label="Captain"></td>
      <td><textarea data-f="roster" rows="2" aria-label="Players">${esc((t.roster || []).join('\n'))}</textarea></td>
      <td><button class="icon-btn" type="button" data-del="${i}" aria-label="Remove ${esc(t.name)}">✕</button></td>
    </tr>`).join('');
}
$('#team-table').addEventListener('input', (e) => {
  const tr = e.target.closest('tr');
  const f = e.target.dataset.f;
  if (!tr || !f) return;
  const t = draft.config.teams[Number(tr.dataset.i)];
  t[f] = f === 'roster' ? e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) : e.target.value;
  if (f === 'name') renderLayout();
  touch();
});
$('#team-table').addEventListener('click', (e) => {
  const i = e.target.closest('[data-del]')?.dataset.del;
  if (i === undefined) return;
  draft.config.teams.splice(Number(i), 1);
  renderTeams(); renderLayout(); touch();
});
$('#add-team').addEventListener('click', () => {
  const n = draft.config.teams.length;
  draft.config.teams.push({ name: `Team ${n + 1}`, colourName: '', colour: PALETTE[n % PALETTE.length], captain: '', roster: [] });
  renderTeams(); renderLayout(); touch();
});

/* ---------- SCORING ---------- */
function renderScoring() {
  const s = draft.config.scoring;
  $('#mode-rules').checked = s.mode !== 'column' && s.mode !== 'metric';
  $('#mode-column').checked = s.mode === 'column';
  $('#mode-metric').checked = s.mode === 'metric';
  $('#score-metric').innerHTML = metricOptions(s.metric);
  $('#rule-table').classList.toggle('off', s.mode === 'column' || s.mode === 'metric');
  $('#rule-table tbody').innerHTML = (s.rules || []).map((r, i) => `
    <tr data-i="${i}">
      <td><select data-f="metric" aria-label="Measure">${metricOptions(r.metric)}</select></td>
      <td><input type="text" data-f="label" value="${esc(r.label)}" aria-label="Description"></td>
      <td><input type="number" data-f="points" value="${esc(r.points)}" step="any" aria-label="Points"></td>
      <td><input type="number" data-f="every" value="${esc(r.every ?? 1)}" min="0" step="any" aria-label="For every"></td>
      <td><input type="number" data-f="cap" value="${esc(r.cap ?? '')}" min="0" step="any" placeholder="No max" aria-label="Max points"></td>
      <td><button class="icon-btn" type="button" data-del="${i}" aria-label="Remove rule">✕</button></td>
    </tr>`).join('');
}
$('#score-metric').addEventListener('change', (e) => { draft.config.scoring.metric = e.target.value; draft.config.scoring.mode = 'metric'; renderScoring(); touch(); });
$$('input[name="score-mode"]').forEach((r) => r.addEventListener('change', (e) => { draft.config.scoring.mode = e.target.value; renderScoring(); touch(); }));
$('#rule-table').addEventListener('input', (e) => {
  const tr = e.target.closest('tr');
  const f = e.target.dataset.f;
  if (!tr || !f) return;
  const r = draft.config.scoring.rules[Number(tr.dataset.i)];
  r[f] = ['points', 'every'].includes(f) ? Number(e.target.value) : f === 'cap' ? (e.target.value === '' ? undefined : Number(e.target.value)) : e.target.value;
  touch();
});
$('#rule-table').addEventListener('click', (e) => {
  const i = e.target.closest('[data-del]')?.dataset.del;
  if (i === undefined) return;
  draft.config.scoring.rules.splice(Number(i), 1);
  renderScoring(); touch();
});
$('#add-rule').addEventListener('click', () => {
  draft.config.scoring.rules.push({ metric: '', label: '', points: 1, every: 1 });
  renderScoring(); touch();
});

/* ---------- AWARDS ---------- */
function renderAwards() {
  $('#award-table tbody').innerHTML = (draft.config.awards || []).map((a, i) => `
    <tr data-i="${i}">
      <td><input type="text" data-f="title" value="${esc(a.title)}" aria-label="Award title"></td>
      <td><select data-f="metric" aria-label="Measure">${metricOptions(a.metric)}</select></td>
      <td><select data-f="unit" aria-label="Shown as">${unitOptions(a.unit)}</select></td>
      <td><input type="text" data-f="suffix" value="${esc(a.suffix || '')}" placeholder="e.g. lines" aria-label="After the number"></td>
      <td><button class="icon-btn" type="button" data-del="${i}" aria-label="Remove award">✕</button></td>
    </tr>`).join('');
}
$('#award-table').addEventListener('input', (e) => {
  const tr = e.target.closest('tr');
  const f = e.target.dataset.f;
  if (!tr || !f) return;
  const a = draft.config.awards[Number(tr.dataset.i)];
  a[f] = e.target.value;
  if (f === 'metric') {
    const m = knownMetrics().find((x) => x.key === a.metric);
    if (m?.unit) { a.unit = m.unit; renderAwards(); }
  }
  if (f === 'title') renderLayout();
  touch();
});
$('#award-table').addEventListener('click', (e) => {
  const i = e.target.closest('[data-del]')?.dataset.del;
  if (i === undefined) return;
  draft.config.awards.splice(Number(i), 1);
  renderAwards(); renderLayout(); touch();
});
$('#add-award').addEventListener('click', () => {
  draft.config.awards.push({ title: 'New award', metric: '', unit: 'count' });
  renderAwards(); renderLayout(); touch();
});

/* ---------- EVENT ---------- */
function renderEvent() {
  const c = draft.config;
  $('#rules-text').value = (c.rulesText || []).join('\n');
  $('#schedule-text').value = (c.schedule || []).join('\n');
  $('#top-count').value = c.topCount;
  $('#bottom-count').value = c.bottomCount;
  $('#refresh-seconds').value = c.refreshSeconds;
  $('#reveal-winner').checked = Boolean(c.revealWinner);
}
const lines = (v) => v.split('\n').map((s) => s.trim()).filter(Boolean);
$('#rules-text').addEventListener('input', (e) => { draft.config.rulesText = lines(e.target.value); touch(); });
$('#schedule-text').addEventListener('input', (e) => { draft.config.schedule = lines(e.target.value); touch(); });
const clampNum = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
$('#top-count').addEventListener('input', (e) => { draft.config.topCount = clampNum(e.target.value, 3, 20, 10); touch(); });
$('#bottom-count').addEventListener('input', (e) => { draft.config.bottomCount = clampNum(e.target.value, 0, 10, 5); touch(); });
$('#refresh-seconds').addEventListener('input', (e) => { draft.config.refreshSeconds = clampNum(e.target.value, 3, 300, 10); touch(); });
$('#reveal-winner').addEventListener('change', (e) => { draft.config.revealWinner = e.target.checked; touch(); });

/* ---------- BRANDING ---------- */
const BRAND_FIELDS = { 'b-title': 'title', 'b-subtitle': 'subtitle', 'b-logotext': 'logoText', 'b-bg': 'bg', 'b-panel': 'panel', 'b-accent': 'accent', 'b-text': 'text' };
function renderBranding() {
  const b = draft.config.branding;
  for (const [id, k] of Object.entries(BRAND_FIELDS)) $(`#${id}`).value = b[k] || '';
  $('#b-clock24').checked = b.clock24 !== false;
  const prev = $('#logo-preview');
  prev.style.background = b.logo ? '' : b.accent;
  prev.innerHTML = b.logo ? `<img src="${esc(b.logo)}" alt="Current logo">` : esc(b.logoText || '');
  $('.mini').style.background = b.bg;
}
for (const [id, k] of Object.entries(BRAND_FIELDS)) {
  $(`#${id}`).addEventListener('input', (e) => { draft.config.branding[k] = e.target.value; if (['logoText', 'accent', 'bg'].includes(k)) renderBranding(); touch(); });
}
$('#b-clock24').addEventListener('change', (e) => { draft.config.branding.clock24 = e.target.checked; touch(); });

/** Shrink a logo to 320px so it stays small enough to save. */
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 320 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * s));
      c.height = Math.max(1, Math.round(img.height * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be opened.')); };
    img.src = url;
  });
}
$('#logo-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    draft.config.branding.logo = await shrinkImage(f);
    renderBranding(); touch();
  } catch (err) { toast(err.message, true); }
});
$('#logo-clear').addEventListener('click', () => { draft.config.branding.logo = ''; renderBranding(); touch(); });

/* ---------- LAYOUT (editing happens on the TV board) ---------- */
function renderLayout() {
  const cfg = draft.config;
  const bad = clashes(cfg.layout);
  $('#mini').innerHTML = cfg.layout.filter((t) => t.show).map((t) => {
    const bg = t.type === 'team' ? cfg.teams[t.ref]?.colour : null;
    const style = `grid-column:${t.col} / span ${t.w};grid-row:${t.row} / span ${t.h};${bg ? `background:${bg};color:${inkFor(bg)}` : ''}`;
    return `<div class="${bad.has(t.id) ? 'clash' : ''}" style="${style}">${esc(tileLabel(cfg, t))}</div>`;
  }).join('') + '<div class="bar">Title bar and clock</div>';
}
$('#reset-layout').addEventListener('click', () => { draft.config.layout = defaultLayout(); renderLayout(); touch(); });
$('#edit-layout').addEventListener('click', (e) => {
  if (dirty()) { e.preventDefault(); toast('Save or undo your other changes first.', true); }
});

/* ---------- ACCESS ---------- */
function renderAccess() {
  const box = $('#access-body');
  if (mode === 'server') {
    box.innerHTML = `<p class="muted">PINs are kept on the server, not in this page. To change them, ask whoever set up hosting to run <code>npx wrangler secret put VIEW_PIN</code> (TVs) or <code>npx wrangler secret put ADMIN_PIN</code> (this page). After 10 wrong PINs a device is locked out for 10 minutes.</p>`;
    return;
  }
  const p = draft.config.localPins;
  box.innerHTML = `
    <p class="muted">Preview mode: this board is saved in this browser only. PINs here lock this browser’s TV view and settings. On the hosted version, PINs are set on the server instead.</p>
    <div class="form-grid">
      <label class="field"><span>TV PIN (leave empty for none)</span><input type="password" id="pin-view" inputmode="numeric" value="${esc(p.view)}" autocomplete="new-password"></label>
      <label class="field"><span>Admin PIN (leave empty for none)</span><input type="password" id="pin-admin" inputmode="numeric" value="${esc(p.admin)}" autocomplete="new-password"></label>
    </div>`;
  $('#pin-view').addEventListener('input', (e) => { draft.config.localPins.view = e.target.value.trim(); touch(); });
  $('#pin-admin').addEventListener('input', (e) => { draft.config.localPins.admin = e.target.value.trim(); touch(); });
}
$('#sign-out').addEventListener('click', () => {
  pins.setAdmin(''); pins.setView('');
  location.reload();
});
$('#export').addEventListener('click', () => {
  const data = clone(draft);
  data.config.localPins = { view: '', admin: '' };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `geko-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#import-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data.config) throw new Error('bad');
    const pinsKeep = draft.config.localPins;
    draft = { ...draft, config: { ...draft.config, ...data.config, localPins: pinsKeep }, mapping: data.mapping || draft.mapping, data: data.data || draft.data };
    renderAll();
    toast('Backup loaded. Save to update the TVs.');
  } catch { toast('That is not a Geko backup file.', true); }
});

/* ---------- Save ---------- */
async function doSave(message) {
  const btns = [$('#save'), $('#apply-import')];
  btns.forEach((b) => { b.disabled = true; });
  try {
    saved = await save(draft);
    if (mode === 'local' && saved.config.localPins.admin) pins.setAdmin(saved.config.localPins.admin);
    draft = clone(saved);
    renderDataSummary();
    dirty();
    toast(message);
  } catch (err) {
    toast(err.message, true);
    if (err instanceof PinError) showGate(err.message);
  } finally { btns.forEach((b) => { b.disabled = false; }); }
}
$('#save').addEventListener('click', () => doSave('Saved. The TVs will update within a few seconds.'));
$('#discard').addEventListener('click', () => { draft = clone(saved); pending = null; renderAll(); });
window.addEventListener('beforeunload', (e) => { if (draft && dirty()) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- Section highlight ---------- */
function markTab() {
  const id = (location.hash || '#data').slice(1);
  $$('#tabs a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${id}`));
}
window.addEventListener('hashchange', markTab);

/* ---------- Start ---------- */
function renderAll() {
  renderDataSummary(); renderMapper(); renderTeams(); renderScoring(); renderAwards();
  renderEvent(); renderBranding(); renderLayout(); renderAccess(); dirty(); markTab();
}

function showGate(msg) {
  $('#gate').hidden = false;
  $('#app').hidden = true;
  $('#gate-error').textContent = pins.admin() ? msg : '';
  $('#gate-pin').focus();
}
$('#gate-form').addEventListener('submit', (e) => {
  e.preventDefault();
  pins.setAdmin($('#gate-pin').value.trim());
  start();
});

async function start() {
  mode = await detectMode();
  try {
    saved = await load('admin', demoState);
  } catch (err) {
    if (err instanceof PinError) { showGate(err.message); return; }
    toast(err.message, true);
    return;
  }
  draft = clone(saved);
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#mode-note').textContent = mode === 'local'
    ? 'Preview mode: changes are saved in this browser, and TV tabs in this browser update straight away. Once Geko is hosted, every TV updates.'
    : '';
  renderAll();
}
start();
