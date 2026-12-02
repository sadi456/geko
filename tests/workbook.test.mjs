import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usableSheets, teamLookup, toTable, guessMapping, applyMapping, suggestScoring, suggestAwards, buildBoard } from '../public/js/core.js';
import { emptyState } from '../public/js/defaults.js';

// Shaped like a real multi-sheet export (made-up people).
const sheets = [
  { name: 'People', rowArrays: [['Name', 'Team', 'Role'], ['Amy Reed', 'Senior T1', 'Seller'], ['Bo Chan', 'Junior T2', 'Seller'], ['Cat Ojo', 'Senior T1', 'Seller']] },
  { name: 'Deals Log', rowArrays: [['Date', 'Name', 'GP'], ['', '', '']] },
  { name: 'TODAY_Opps', rowArrays: [
    ['created_time', 'rep', 'opportunity', 'stage', 'amount'],
    ['2026-12-02', 'Amy Reed', 'Acme', 'Discovery', '10000'],
    ['2026-12-02', 'Amy Reed', 'Beta', 'Negotiating', '0'],
    ['2026-12-02', 'Bo Chan', 'Gamma', 'Discovery', '60000'],
  ] },
  { name: 'TODAY_Summary', rowArrays: [['date', 'opps_count'], ['2026-12-02', '3']] },
];

test('usableSheets keeps sheets that list people and skips empty or summary ones', () => {
  const names = usableSheets(sheets).map((s) => s.name).sort();
  assert.deepEqual(names, ['People', 'TODAY_Opps']);
});

test('teams come from the People sheet when the chosen sheet has none', () => {
  const usable = usableSheets(sheets);
  const opps = usable.find((s) => s.name === 'TODAY_Opps');
  const lookup = teamLookup(usable.filter((s) => s !== opps));
  assert.equal(lookup.sheet, 'People');
  const { headers, rows } = toTable(opps.rowArrays);
  const mapping = guessMapping(headers, rows);
  assert.equal(mapping.rep.role, 'name');
  const people = applyMapping(rows, mapping, { teamOf: lookup.map });
  const amy = people.find((p) => p.name === 'Amy Reed');
  assert.equal(amy.team, 'Senior T1');
  assert.equal(amy.metrics._rows, 2, 'counts one row per opp');
  assert.equal(amy.metrics.amount, 10000);
});

test('with no matching rules, Geko ranks by a count measure and builds fitting awards', () => {
  const opps = usableSheets(sheets).find((s) => s.name === 'TODAY_Opps');
  const { headers, rows } = toTable(opps.rowArrays);
  const mapping = guessMapping(headers, rows);
  const st = emptyState();
  const scoring = suggestScoring(mapping, st.config.scoring);
  assert.equal(scoring.mode, 'metric');
  const awards = suggestAwards(mapping, st.config.awards);
  assert.ok(awards.some((a) => a.metric === 'amount'));
  st.config.scoring = { ...scoring, metric: '_rows' };
  st.config.awards = awards;
  st.data.players = applyMapping(rows, mapping);
  const b = buildBoard(st);
  assert.equal(b.top[0].name, 'Amy Reed');
  assert.equal(b.top[0].score, 2);
});
