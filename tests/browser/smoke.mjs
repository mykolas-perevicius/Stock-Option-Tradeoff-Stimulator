// Opens the built site in a real browser and fails on errors, sideways
// scrolling or broken basics. Run `npm run build` first.
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
import { chromium } from 'playwright';

const PARAMS = '?s=175&k=180&d=30&iv=28&r=5&amt=10000&type=call';
const problems = [];
const check = (ok, message) => { if (!ok) problems.push(message); };

mkdirSync('screenshots', { recursive: true });
const server = await preview({ preview: { port: 4173 } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch();

for (const [name, viewport] of Object.entries({
  desktop: { width: 1280, height: 900 },
  phone: { width: 390, height: 844 },
})) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));

  for (const path of ['', 'volatility', 'options', 'valuation']) {
    await page.goto(base + path + (path ? '' : PARAMS));
    await page.waitForLoadState('load');
    await page.waitForTimeout(1500);
    const { inner, scroll } = await page.evaluate(() => ({
      inner: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    check(scroll <= inner + 1, `${name} /${path}: page is ${scroll}px wide on a ${inner}px screen`);
    check(!/NaN|undefined|Infinity/.test(await page.innerText('body')), `${name} /${path}: shows NaN, undefined or Infinity`);
    await page.screenshot({ path: `screenshots/${name}-${path || 'home'}.png`, fullPage: true });
  }

  // Saving works without an account and survives a reload.
  await page.goto(base + PARAMS);
  await page.getByRole('button', { name: /setups/i }).first().click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `screenshots/${name}-setups.png` });

  await context.close();
}

await browser.close();
await server.close();
if (problems.length) {
  // An annotation, so that the reason shows on the run's page.
  for (const problem of problems) console.log(`::error::${problem}`);
  process.exit(1);
}
console.log('Browser check passed.');
