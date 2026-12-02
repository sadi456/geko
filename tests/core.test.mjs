import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseCSV, toTable, parseValue, guessMapping, applyMapping, rememberMapping,
  scoreFromRules, buildBoard, formatValue, slug,
} from '../public/js/core.js';
import { emptyState, defaultConfig } from '../public/js/defaults.js';
import { demoState, sampleRows } from '../public/js/demo.js';

test('parseCSV handles quotes, commas in cells and semicolons', () => {
  assert.deepEqual(parseCSV('a,b\n"x, y","he said ""hi"""\n'), [['a', 'b'], ['x, y', 'he said "hi"']]);
  assert.deepEqual(parseCSV('a;b\r\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCSV('﻿Name\tPts\nAmy\t3\n\n'), [['Name', 'Pts'], ['Amy', '3']]);
});

test('toTable skips title rows above the real header', () => {
  const t = toTable([['Daily export'], [], ['Name', 'Team', 'Dials'], ['Amy', 'Red', '10']].filter((r) => r.length));
  assert.deepEqual(t.headers, ['Name', 'Team', 'Dials']);
  assert.equal(t.rows[0].Dials, '10');
});

test('parseValue reads money, thousands, k, and durations as minutes', () => {
  assert.equal(parseValue('£12,500'), 12500);
  assert.equal(parseValue('12.5k'), 12500);
  assert.equal(parseValue('01:30:00'), 90);
  assert.equal(parseValue('1:15'), 75);
  assert.equal(parseValue('1h 30m'), 90);
  assert.equal(parseValue('45m'), 45);
  assert.equal(parseValue(''), 0);
  assert.ok(Number.isNaN(parseValue('Morning')));
});

test('slug keeps over/under apart', () => {
  assert.equal(slug('Mobile Sales >10K SOV'), 'mobile_sales_over_10k_sov');
  assert.equal(slug('Mobile Sales <10K SOV'), 'mobile_sales_under_10k_sov');
});

test('guessMapping finds name, team, points and metrics', () => {
  const headers = ['Agent', 'Squad', 'Total Points', 'Dials', 'Talk Time', 'Biggest Deal (£)', 'Notes'];
  const rows = [{ Agent: 'Amy', Squad: 'Red', 'Total Points': '5', Dials: '100', 'Talk Time': '01:00:00', 'Biggest Deal (£)': '£5,000', Notes: 'good' }];
  const m = guessMapping(headers, rows);
  assert.equal(m.Agent.role, 'name');
  assert.equal(m.Squad.role, 'team');
  assert.equal(m['Total Points'].role, 'points');
  assert.equal(m.Dials.role, 'metric');
  assert.equal(m['Talk Time'].unit, 'duration');
  assert.equal(m['Biggest Deal (£)'].agg, 'max');
  assert.equal(m['Biggest Deal (£)'].unit, 'money');
  assert.equal(m.Notes.role, 'ignore');
});

test('a remembered mapping wins over guessing', () => {
  const headers = ['Who', 'Calls'];
  const rows = [{ Who: 'Amy', Calls: '3' }];
  const saved = rememberMapping({ Who: { role: 'name' }, Calls: { role: 'metric', key: 'dials', label: 'Dials', agg: 'sum', unit: 'count' } });
  const m = guessMapping(headers, rows, saved);
  assert.equal(m.Calls.key, 'dials');
  assert.equal(m.Who.role, 'name');
});

test('applyMapping adds up repeat rows and keeps the max for "biggest" columns', () => {
  const mapping = {
    Name: { role: 'name' }, Team: { role: 'team' },
    Dials: { role: 'metric', key: 'dials', agg: 'sum' },
    Big: { role: 'metric', key: 'big', agg: 'max' },
  };
  const rows = [
    { Name: 'Amy', Team: 'Red', Dials: '50', Big: '100' },
    { Name: 'amy ', Team: '', Dials: '70', Big: '300' },
    { Name: 'Total', Team: '', Dials: '120', Big: '' },
  ];
  const players = applyMapping(rows, mapping);
  assert.equal(players.length, 1);
  assert.equal(players[0].metrics.dials, 120);
  assert.equal(players[0].metrics.big, 300);
  assert.equal(players[0].team, 'Red');
});

test('scoring rules: per-unit, every-N and caps', () => {
  const rules = [
    { metric: 'sales', points: 3, every: 1 },
    { metric: 'dials', points: 1, every: 100 },
    { metric: 'talk', points: 1, every: 60, cap: 2 },
  ];
  assert.equal(scoreFromRules({ sales: 2, dials: 250, talk: 200 }, rules), 6 + 2 + 2);
  assert.equal(scoreFromRules({}, rules), 0);
});

test('empty board shows rosters with zero and no winners', () => {
  const st = emptyState();
  st.config.teams[0].roster = ['Amy', 'Bo'];
  const b = buildBoard(st);
  assert.equal(b.teams[0].players.length, 2);
  assert.equal(b.anyScore, false);
  assert.equal(b.bottom.length, 0);
  assert.equal(b.leadingTeam, null);
  assert.ok(b.awards.every((a) => a.winners.length === 0));
});

test('demo board: every sample person lands in a team and totals add up', () => {
  const st = demoState();
  const b = buildBoard(st);
  assert.equal(b.ranked.length, 32);
  assert.equal(b.teams.reduce((n, t) => n + t.players.length, 0), 32);
  for (const t of b.teams) assert.equal(t.total, t.players.reduce((s, p) => s + p.score, 0));
  assert.ok(b.teams.every((t) => t.players[0].captain), 'captain listed first');
  assert.ok(b.awards.every((a) => a.winners.length > 0));
  assert.equal(b.top.length, 10);
  assert.ok(b.top[0].score >= b.top[9].score);
});

test('the sample CSV file imports to the same result as the demo data', () => {
  const text = readFileSync(new URL('../samples/sample-export.csv', import.meta.url), 'utf8');
  const { headers, rows } = toTable(parseCSV(text));
  assert.equal(rows.length, sampleRows().length);
  const players = applyMapping(rows, guessMapping(headers, rows));
  const demo = demoState().data.players;
  assert.equal(players.length, demo.length);
  const amy = (list) => list.find((p) => p.name === 'Stacey Moore');
  assert.deepEqual(Object.keys(amy(players).metrics).sort(), Object.keys(amy(demo).metrics).sort());
  assert.equal(amy(players).metrics.dials, amy(demo).metrics.dials);
});

test('points column mode uses the file’s own points', () => {
  const st = emptyState();
  st.config.scoring.mode = 'column';
  st.data.players = [{ name: 'Amy', team: 'EE Stars', points: 12, metrics: { mobile_landscapes: 1 } }];
  const b = buildBoard(st);
  assert.equal(b.ranked[0].score, 12);
});

test('team names match loosely', () => {
  const st = emptyState();
  st.data.players = [{ name: 'Amy', team: 'roaming-rascals', points: null, metrics: { mobile_landscapes: 2 } }];
  const b = buildBoard(st);
  assert.equal(b.teams[3].players.some((p) => p.name === 'Amy'), true);
});

test('formatValue', () => {
  assert.equal(formatValue(151.2, 'duration'), '2h 31m');
  assert.equal(formatValue(29000, 'money'), '£29,000');
  assert.equal(formatValue(7, 'count'), '7');
  assert.ok(defaultConfig().layout.length > 0);
});
