// Writes the example export files in /samples (made-up people, realistic shape).
// Run: npm run samples
import { writeFileSync } from 'node:fs';
import XLSX from 'xlsx';
import { sampleCSV, sampleRows, SAMPLE_HEADERS } from '../public/js/demo.js';

writeFileSync(new URL('../samples/sample-export.csv', import.meta.url), sampleCSV());

const rows = sampleRows(21);
const ws = XLSX.utils.aoa_to_sheet([
  ['Daily activity export'],
  [],
  SAMPLE_HEADERS,
  ...rows.map((r) => SAMPLE_HEADERS.map((h) => r[h])),
]);
ws['!cols'] = SAMPLE_HEADERS.map((h) => ({ wch: Math.max(10, h.length + 2) }));
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, 'Activity');
XLSX.writeFile(wb, new URL('../samples/sample-export.xlsx', import.meta.url).pathname);
console.log('Wrote samples/sample-export.csv and samples/sample-export.xlsx');
