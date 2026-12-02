// Example data with made-up people, shaped like a typical dialler / CRM export.
// Used for the sample files in /samples and to fill the preview so it never opens empty.

import { guessMapping, applyMapping, rememberMapping, metricsFromMapping } from './core.js';
import { emptyState } from './defaults.js';

const TEAMS = {
  'Excalibur Scavenger': ['Stacey Moore', 'Tom Whitfield', 'Kiran Patel', 'Amira Hassan', 'Luke Brennan (WFH)', 'Omar Siddiqui', 'Holly Barker', 'Jack Doyle'],
  'Everyone Earns': ['Ben Carter', 'Ella Fraser', 'Victor Mensah', 'Dan Hughes', 'Grace Okafor', 'Harry Nolan', 'Gemma Ward', 'Wes Morgan'],
  'EE Stars': ['Sophie Grant', 'Max Sutton (WFH)', 'Yusuf Ali', 'Leah Lambert', 'Rob Lawson', 'Nadia Shah', 'Isaac Jarvis', 'Hannah Young'],
  'Roaming Rascals': ['Priya Nair', 'Blessing Adeyemi', 'Hugo Prentice', 'Nikhil Kapoor', 'George Kelly', 'Jade Lewis', 'Lucy McAllister', 'Sam Okoye'],
};

export const SAMPLE_HEADERS = [
  'Agent Name', 'Team', 'Session', 'Mobile Sales >10K SOV', 'Mobile Sales <10K SOV', 'Mobile Leads Created',
  'Mobile Landscapes', 'Meetings Booked', 'Dials', 'Talk Time', 'Biggest Mobile SOV (£)', 'Biggest Mobile Volume (Lines)',
];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hms(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = Math.floor(totalMinutes % 60);
  const s = Math.floor((totalMinutes * 60) % 60);
  return [h, m, s].map((x) => String(x).padStart(2, '0')).join(':');
}

/** One row per person per session (morning and afternoon), so Geko has to add them up. */
export function sampleRows(seed = 21) {
  const r = rng(seed);
  const pick = (max, bias = 1) => Math.floor(Math.pow(r(), bias) * (max + 1));
  const rows = [];
  for (const session of ['Morning', 'Afternoon']) {
    for (const [team, people] of Object.entries(TEAMS)) {
      for (const name of people) {
        const big = pick(1, 2.5);
        const small = pick(2, 1.6);
        const lines = big + small ? 2 + pick(18) : 0;
        rows.push({
          'Agent Name': name,
          Team: team,
          Session: session,
          'Mobile Sales >10K SOV': big,
          'Mobile Sales <10K SOV': small,
          'Mobile Leads Created': pick(3, 1.4),
          'Mobile Landscapes': pick(4, 1.2),
          'Meetings Booked': pick(4, 1.3),
          Dials: 20 + pick(110),
          'Talk Time': hms(10 + r() * 75),
          'Biggest Mobile SOV (£)': big ? 10000 + Math.round(r() * 40) * 500 : small ? 1500 + Math.round(r() * 16) * 500 : 0,
          'Biggest Mobile Volume (Lines)': lines,
        });
      }
    }
  }
  return rows;
}

export function sampleCSV(seed) {
  const esc = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [SAMPLE_HEADERS.join(','), ...sampleRows(seed).map((row) => SAMPLE_HEADERS.map((h) => esc(row[h])).join(','))].join('\n') + '\n';
}

/** A ready-made board using the sample data, for preview mode. */
export function demoState() {
  const st = emptyState();
  const rows = sampleRows();
  const mapping = guessMapping(SAMPLE_HEADERS, rows, {});
  st.mapping = rememberMapping(mapping, {});
  st.config.metrics = metricsFromMapping(mapping);
  st.data = { players: applyMapping(rows, mapping), source: 'sample-export.csv (example data)', importedAt: new Date().toISOString() };
  return st;
}
