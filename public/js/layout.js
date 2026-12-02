// Grid layout helpers shared by the TV editor and the Settings page.
import { TILE_NAMES } from './defaults.js';

export const COLS = 5;
export const ROWS = 6;

export function tileLabel(cfg, t) {
  if (t.type === 'team') return cfg.teams[t.ref]?.name || `Team ${Number(t.ref) + 1}`;
  if (t.type === 'award') return cfg.awards[t.ref]?.title || `Award ${Number(t.ref) + 1}`;
  return TILE_NAMES[t.type] || t.type;
}

/** Keep a tile inside the grid. */
export function clampTile(t) {
  t.w = Math.max(1, Math.min(COLS, Math.round(t.w)));
  t.h = Math.max(1, Math.min(ROWS, Math.round(t.h)));
  t.col = Math.max(1, Math.min(COLS - t.w + 1, Math.round(t.col)));
  t.row = Math.max(1, Math.min(ROWS - t.h + 1, Math.round(t.row)));
  return t;
}

const cells = (t) => {
  const out = [];
  for (let c = t.col; c < t.col + t.w; c++) for (let r = t.row; r < t.row + t.h; r++) out.push(`${c},${r}`);
  return out;
};

/** Ids of shown tiles that overlap another shown tile. */
export function clashes(layout) {
  const count = new Map();
  const shown = layout.filter((t) => t.show);
  shown.forEach((t) => cells(t).forEach((k) => count.set(k, (count.get(k) || 0) + 1)));
  return new Set(shown.filter((t) => cells(t).some((k) => count.get(k) > 1)).map((t) => t.id));
}

/** First free spot for a w x h tile, shrinking it if nothing fits. */
export function firstFree(layout, w, h, ignoreId) {
  const taken = new Set(layout.filter((t) => t.show && t.id !== ignoreId).flatMap(cells));
  for (let size = 0; size < 12; size++) {
    const tw = Math.max(1, w - (size % 2 === 1 ? Math.ceil(size / 2) : size / 2));
    const th = Math.max(1, h - Math.floor(size / 2));
    for (let r = 1; r <= ROWS - th + 1; r++) {
      for (let c = 1; c <= COLS - tw + 1; c++) {
        const t = { col: c, row: r, w: tw, h: th };
        if (!cells(t).some((k) => taken.has(k))) return t;
      }
    }
  }
  return null;
}

/** Make sure every team has a tile entry (hidden if new), so it can be added from the tray. */
export function withAllTeams(cfg, layout) {
  const out = layout.map((t) => ({ ...t }));
  cfg.teams.forEach((_, i) => {
    if (!out.some((t) => t.type === 'team' && Number(t.ref) === i)) {
      out.push({ id: `team-${i}-${Date.now()}`, type: 'team', ref: i, col: 1, row: 3, w: 1, h: 3, show: false });
    }
  });
  // Drop tiles for teams that no longer exist.
  return out.filter((t) => t.type !== 'team' || Number(t.ref) < cfg.teams.length);
}
