// Re-fetches the API now and recomputes every number written into the page,
// then compares with what dist/ shows. Matching values prove the page numbers
// come straight from the API; small gaps are the market moving since "data as of".
//
// Usage: npm run verify            (compares against dist/numbers.json)
import { readFile } from 'node:fs/promises';
import { fetchSnapshot } from './fetch.mjs';
import { derive } from './derive.mjs';
import { build } from './build.mjs';

const shown = JSON.parse(await readFile('dist/numbers.json', 'utf8'));
const live = build(derive(await fetchSnapshot())).registry;
const byLabel = Object.fromEntries(live.map((r) => [r.label, r]));
let same = 0;
const rows = [];
for (const n of shown.numbers) {
  const now = byLabel[n.label];
  const ok = now && now.display === n.display;
  if (ok) same++;
  rows.push(`${ok ? 'same ' : 'moved'}  ${n.display.padStart(12)}  ${(now ? now.display : 'n/a').padStart(12)}  ${n.label}`);
}
console.log(`page data as of ${shown.asOf}; API re-checked ${new Date().toISOString()}`);
console.log('status        page           api now  number');
console.log(rows.join('\n'));
console.log(`\n${same}/${shown.numbers.length} numbers identical to a fresh API read.`);
