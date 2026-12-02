import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampTile, clashes, firstFree, withAllTeams } from '../public/js/layout.js';
import { defaultConfig, defaultLayout } from '../public/js/defaults.js';

test('the standard layout has no overlapping tiles', () => {
  assert.equal(clashes(defaultLayout()).size, 0);
});

test('clampTile keeps tiles on the 5x6 grid', () => {
  assert.deepEqual(clampTile({ col: 5, row: 6, w: 3, h: 4 }), { col: 3, row: 3, w: 3, h: 4 });
  assert.deepEqual(clampTile({ col: -2, row: 0, w: 0, h: 9 }), { col: 1, row: 1, w: 1, h: 6 });
});

test('clashes finds overlapping shown tiles only', () => {
  const L = [
    { id: 'a', col: 1, row: 1, w: 2, h: 2, show: true },
    { id: 'b', col: 2, row: 2, w: 1, h: 1, show: true },
    { id: 'c', col: 1, row: 1, w: 1, h: 1, show: false },
  ];
  assert.deepEqual([...clashes(L)].sort(), ['a', 'b']);
});

test('firstFree finds a gap, or shrinks the tile to fit', () => {
  const L = defaultLayout();
  assert.equal(firstFree(L, 1, 1), null, 'standard layout is full');
  const hidden = L.map((t) => (t.id === 'top' ? { ...t, show: false } : t));
  assert.deepEqual(firstFree(hidden, 1, 5), { col: 5, row: 1, w: 1, h: 5 });
  assert.deepEqual(firstFree(hidden, 2, 2), { col: 5, row: 1, w: 1, h: 2 });
});

test('withAllTeams adds hidden tiles for extra teams and drops removed ones', () => {
  const cfg = defaultConfig();
  cfg.teams.push({ name: 'New', colour: '#f00' });
  const L = withAllTeams(cfg, defaultLayout());
  const extra = L.find((t) => t.type === 'team' && t.ref === 4);
  assert.ok(extra && extra.show === false);
  cfg.teams = cfg.teams.slice(0, 2);
  assert.equal(withAllTeams(cfg, defaultLayout()).filter((t) => t.type === 'team').length, 2);
});
