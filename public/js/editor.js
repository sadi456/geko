// Drag-and-drop layout editing on the TV board.
// Admin only: entering edit mode loads the board with the admin PIN, and Save writes it back.
import { load, save, pins, PinError } from './store.js';
import { defaultLayout } from './defaults.js';
import { COLS, ROWS, tileLabel, clampTile, clashes, firstFree, withAllTeams } from './layout.js';
import { demoState } from './demo.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clone = (o) => JSON.parse(JSON.stringify(o));

let api = null;
let edit = null; // full board being edited
let before = null; // the board as it was, for Cancel
let drag = null;

/* ---------- DOM ---------- */
function buildUI() {
  const btn = document.createElement('button');
  btn.id = 'edit-link';
  btn.type = 'button';
  btn.textContent = 'Edit layout';
  btn.addEventListener('click', () => open());
  document.body.appendChild(btn);

  const bar = document.createElement('div');
  bar.id = 'editbar';
  bar.hidden = true;
  bar.innerHTML = `
    <div class="eb-main">
      <p class="eb-title">Editing layout</p>
      <p class="eb-help" id="eb-help">Drag a tile to move it. Drag the corner to resize. ✕ hides it.</p>
    </div>
    <div class="eb-tray" id="eb-tray" aria-label="Hidden tiles"></div>
    <div class="eb-actions">
      <button type="button" class="eb-btn" id="eb-reset">Reset</button>
      <button type="button" class="eb-btn" id="eb-cancel">Cancel</button>
      <button type="button" class="eb-btn primary" id="eb-save">Save</button>
    </div>`;
  document.body.appendChild(bar);
  $('#eb-cancel').addEventListener('click', cancel);
  $('#eb-save').addEventListener('click', commit);
  $('#eb-reset').addEventListener('click', () => {
    edit.config.layout = withAllTeams(edit.config, defaultLayout());
    redraw();
  });

  const gate = document.createElement('div');
  gate.id = 'edit-gate';
  gate.className = 'pin';
  gate.hidden = true;
  gate.innerHTML = `
    <form class="pin-card" id="edit-gate-form" autocomplete="off">
      <p class="pin-brand">Geko</p>
      <h2>Enter the admin PIN to edit the layout</h2>
      <input id="edit-pin" type="password" inputmode="numeric" maxlength="12" aria-label="Admin PIN">
      <p class="pin-error" id="edit-pin-error" role="alert"></p>
      <button type="submit" class="pin-go">Edit layout</button>
      <button type="button" class="eb-link" id="edit-gate-cancel">Cancel</button>
    </form>`;
  document.body.appendChild(gate);
  $('#edit-gate-form').addEventListener('submit', (e) => {
    e.preventDefault();
    pins.setAdmin($('#edit-pin').value.trim());
    open();
  });
  $('#edit-gate-cancel').addEventListener('click', () => { gate.hidden = true; });

  const grid = $('#grid');
  grid.addEventListener('pointerdown', onTilePointerDown);
  grid.addEventListener('click', onGridClick);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && edit) cancel(); });
}

/* ---------- Enter / leave ---------- */
async function open() {
  const gate = $('#edit-gate');
  try {
    const st = await load('admin', demoState);
    gate.hidden = true;
    edit = clone(st);
    before = clone(st);
    edit.config.layout = withAllTeams(edit.config, edit.config.layout);
    api.setEditing(true);
    $('#editbar').hidden = false;
    redraw();
  } catch (err) {
    if (err instanceof PinError) {
      gate.hidden = false;
      $('#edit-pin-error').textContent = pins.admin() ? err.message : '';
      $('#edit-pin').value = '';
      $('#edit-pin').focus();
    } else {
      flash(err.message);
    }
  }
}

function close() {
  edit = null;
  before = null;
  drag = null;
  $('#editbar').hidden = true;
  api.setEditing(false);
  if (location.hash === '#edit') history.replaceState(null, '', location.pathname + location.search);
}

function cancel() {
  if (!edit) return;
  api.show(before);
  close();
  api.done();
}

async function commit() {
  const bad = clashes(edit.config.layout);
  if (bad.size) { flash('Some tiles overlap. Move them apart, then save.'); return; }
  const btn = $('#eb-save');
  btn.disabled = true;
  try {
    const saved = await save(edit);
    api.show(saved);
    close();
    api.done();
  } catch (err) {
    flash(err instanceof PinError ? 'Your admin PIN is not right any more. Open edit mode again.' : err.message);
  } finally { btn.disabled = false; }
}

/* ---------- Drawing ---------- */
function redraw() {
  api.show(edit);
  const grid = $('#grid');
  const bad = clashes(edit.config.layout);
  // Grid guides behind the tiles.
  const guides = document.createElement('div');
  guides.className = 'guides';
  guides.innerHTML = Array.from({ length: COLS * ROWS }, () => '<span></span>').join('');
  grid.prepend(guides);
  grid.querySelectorAll('.tile[data-id]').forEach((el) => {
    el.classList.toggle('clash', bad.has(el.dataset.id));
    el.insertAdjacentHTML('beforeend', `
      <button type="button" class="t-hide" data-hide="${esc(el.dataset.id)}" aria-label="Hide this tile">✕</button>
      <span class="t-resize" data-resize="${esc(el.dataset.id)}" aria-hidden="true"></span>`);
  });
  renderTray();
  $('#eb-help').textContent = bad.size
    ? 'Some tiles overlap (shown in yellow). Move them apart before saving.'
    : 'Drag a tile to move it. Drag the corner to resize. ✕ hides it.';
}

function renderTray() {
  const hidden = edit.config.layout.filter((t) => !t.show);
  $('#eb-tray').innerHTML = hidden.length
    ? hidden.map((t) => `<button type="button" class="chip" data-add="${esc(t.id)}" title="Drag onto the board, or click to add">${esc(tileLabel(edit.config, t))}</button>`).join('')
    : '<span class="eb-empty">All tiles are on the board</span>';
  $('#eb-tray').querySelectorAll('[data-add]').forEach((chip) => chip.addEventListener('pointerdown', onChipPointerDown));
}

function flash(msg) {
  const help = $('#eb-help');
  if (!help) return;
  help.textContent = msg;
  help.classList.add('warn');
  setTimeout(() => help.classList.remove('warn'), 3000);
}

/* ---------- Pointer maths ---------- */
/** Grid cell (1-based, may be outside the grid) under a pointer position. */
function cellAt(x, y) {
  const r = $('#grid').getBoundingClientRect();
  return {
    col: Math.floor(((x - r.left) / r.width) * COLS) + 1,
    row: Math.floor(((y - r.top) / r.height) * ROWS) + 1,
    inside: x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
  };
}

const tileById = (id) => edit.config.layout.find((t) => t.id === id);

function liveStyle(t) {
  const el = $(`#grid .tile[data-id="${CSS.escape(t.id)}"]`);
  if (el) el.style.gridArea = `${t.row} / ${t.col} / span ${t.h} / span ${t.w}`;
}

/* ---------- Drag handlers ---------- */
function onTilePointerDown(e) {
  if (!edit || e.button > 0) return;
  if (e.target.closest('[data-hide]')) return;
  const el = e.target.closest('.tile[data-id]');
  if (!el) return;
  e.preventDefault();
  const t = tileById(el.dataset.id);
  const c = cellAt(e.clientX, e.clientY);
  drag = e.target.closest('[data-resize]')
    ? { mode: 'resize', t }
    : { mode: 'move', t, dc: c.col - t.col, dr: c.row - t.row };
  el.classList.add('grabbed');
  document.body.classList.add('dragging');
}

function onChipPointerDown(e) {
  if (!edit) return;
  e.preventDefault();
  drag = { mode: 'add', t: tileById(e.currentTarget.dataset.add), placed: false, sx: e.clientX, sy: e.clientY };
  document.body.classList.add('dragging');
}

function onPointerMove(e) {
  if (!drag || !edit) return;
  const c = cellAt(e.clientX, e.clientY);
  const t = drag.t;
  if (drag.mode === 'add') {
    if (!drag.placed && c.inside) {
      // Dropped onto the board: show it under the pointer, then keep moving it.
      t.show = true;
      t.w = Math.min(t.w || 1, 2);
      t.h = Math.min(t.h || 1, 2);
      Object.assign(t, { col: c.col, row: c.row });
      clampTile(t);
      drag = { mode: 'move', t, dc: 0, dr: 0, fromTray: true };
      redraw();
      $(`#grid .tile[data-id="${CSS.escape(t.id)}"]`)?.classList.add('grabbed');
    }
    return;
  }
  if (drag.mode === 'move') {
    t.col = c.col - drag.dc;
    t.row = c.row - drag.dr;
  } else {
    t.w = c.col - t.col + 1;
    t.h = c.row - t.row + 1;
  }
  clampTile(t);
  liveStyle(t);
}

function onPointerUp() {
  if (!drag || !edit) return;
  const d = drag;
  drag = null;
  document.body.classList.remove('dragging');
  if (d.mode === 'add') {
    // A click on a tray chip: drop it into the first free space.
    const spot = firstFree(edit.config.layout, d.t.w || 1, d.t.h || 1, d.t.id);
    if (!spot) { flash('There’s no free space. Hide or shrink a tile first.'); return; }
    Object.assign(d.t, spot, { show: true });
  }
  redraw();
}

function onGridClick(e) {
  const id = e.target.closest('[data-hide]')?.dataset.hide;
  if (!id || !edit) return;
  tileById(id).show = false;
  redraw();
}

/* ---------- Setup ---------- */
export function setupEditor(hooks) {
  api = hooks;
  buildUI();
  window.addEventListener('hashchange', () => { if (location.hash === '#edit' && !edit && api.getState()) open(); });
  if (location.hash === '#edit') {
    // Opened from Settings: wait for the board to load, then enter edit mode.
    const wait = setInterval(() => {
      if (api.getState()) { clearInterval(wait); open(); }
    }, 300);
    setTimeout(() => clearInterval(wait), 15000);
  }
}
