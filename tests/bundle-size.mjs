// Fails when the built site gets too heavy. Run `npm run build` first.
//
// Sizes are gzipped, in kB. When a feature is worth more, raise its limit in the
// same commit, so that the growth is a decision and not an accident.
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const LIMITS = {
  firstLoad: 170, // the scripts index.html asks for: what a visitor waits for
  styles: 8,
  tab: 8, // each tab or page, on top of what is shared
  page: 12,
};
// Only downloaded when something needs them.
const LATER = ['vendor-charts', 'mainCharts', 'jspdf', 'html2canvas', 'ReplayPanel', 'TradesPanel', 'PriceTargetPanel'];

const assets = new URL('../dist/assets/', import.meta.url);
const files = readdirSync(assets).map((file) => ({
  file, size: gzipSync(readFileSync(new URL(file, assets))).length / 1000,
}));
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
const problems = [];
const limit = (name, size, most) => {
  console.log(`Size: ${name} ${size.toFixed(1)} kB of ${most} kB`);
  if (size > most) problems.push(`${name} is ${size.toFixed(1)} kB gzipped, over the limit of ${most} kB`);
};

const first = files.filter(({ file }) => file.endsWith('.js') && html.includes(`assets/${file}`));
for (const { file, size } of first) console.log(`Size:   ${file} ${size.toFixed(1)} kB`);
limit('first load', first.reduce((sum, { size }) => sum + size, 0), LIMITS.firstLoad);
limit('styles', files.filter(({ file }) => file.endsWith('.css')).reduce((sum, { size }) => sum + size, 0), LIMITS.styles);
for (const { file, size } of files) {
  if (/(Panel|Chart|Interpretation)-[\w-]+\.js$/.test(file)) limit(file, size, LIMITS.tab);
  if (/Page-[\w-]+\.js$/.test(file)) limit(file, size, LIMITS.page);
}

if (first.length === 0) problems.push('index.html loads no script from dist/assets');
for (const name of LATER) {
  if (!files.some(({ file }) => file.startsWith(name))) problems.push(`${name} has no file of its own any more`);
  if (first.some(({ file }) => file.startsWith(name))) problems.push(`${name} is part of the first load`);
}

for (const problem of problems) console.log(`::error::${problem}`);
process.exit(problems.length ? 1 : 0);
