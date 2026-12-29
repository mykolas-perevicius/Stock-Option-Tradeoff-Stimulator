// Opens the built site in a real browser and fails on errors, sideways
// scrolling or broken basics. Run `npm run build` first.
//
// Nothing here uses the network: every request that leaves the page is answered
// below, so results don't depend on the market or on the backend being awake.
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
import { chromium } from 'playwright';

const PARAMS = '?s=175&k=180&d=30&iv=28&r=5&amt=10000&type=call';
const problems = [];

mkdirSync('screenshots', { recursive: true });
const server = await preview({ preview: { port: 4173 } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch();

const isoDay = (date) => date.toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);

/** A year of weekday prices, up to yesterday, that wander around $175. */
const bars = [];
for (let n = 365; n >= 1; n--) {
  const day = daysAgo(n);
  if ([0, 6].includes(day.getUTCDay())) continue;
  const close = 175 + 20 * Math.sin(bars.length / 25) + 3 * Math.sin(bars.length * 1.7);
  bars.push({ date: `${isoDay(day)}T00:00:00-05:00`, open: close - 1, high: close + 2, low: close - 2, close, volume: 1000 });
}

/** Answer the backend's endpoints, and refuse everything else off the page. */
async function mockNetwork(context, market) {
  await context.route((url) => url.origin !== new URL(base).origin, (route) => {
    const { port, pathname } = new URL(route.request().url());
    if (port !== '8000') return route.abort();
    const [, endpoint, symbol] = pathname.split('/');
    const reply = (json, status = 200) =>
      route.fulfill({ status, json, headers: { 'access-control-allow-origin': '*' } });
    if (endpoint === 'health') return reply({ status: 'ok' });
    if (market.down) return reply({ detail: 'down' }, 503);
    if (endpoint === 'quote') {
      return reply({ symbol, price: market.price, previousClose: market.price - 1, shortName: `${symbol} Inc.` });
    }
    if (endpoint === 'iv') return reply({ symbol, iv: 28, source: 'options_chain' });
    if (endpoint === 'history') return reply({ symbol, data: market.bars });
    return reply({ detail: 'not mocked' }, 503);
  });
}

for (const [name, viewport] of Object.entries({
  desktop: { width: 1280, height: 900 },
  phone: { width: 390, height: 844 },
})) {
  const market = { price: 180, bars, down: false };
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  await mockNetwork(context, market);
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  const watch = (p) => {
    p.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
    p.on('dialog', (dialog) => dialog.accept());
  };
  watch(page);

  const check = (ok, message) => { if (!ok) problems.push(`${name} ${message}`); };
  /** Run one part. A part that breaks is reported, and the next one still runs. */
  const part = async (title, run) => {
    try {
      await run();
    } catch (error) {
      problems.push(`${name} ${title}: ${error.message.split('\n').slice(0, 4).join(' ')}`);
      await page.screenshot({ path: `screenshots/${name}-failed-${title.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
  };
  const open = async (path) => {
    await page.goto(base + path);
    await page.waitForLoadState('load');
  };
  const button = (label, scope = page) => scope.getByRole('button', { name: label });
  const shoot = (shot) => page.screenshot({ path: `screenshots/${name}-${shot}.png`, fullPage: true });

  /** Nothing sticks out sideways and no number is broken. */
  const checkPage = async (where) => {
    const { inner, scroll, wide } = await page.evaluate(() => {
      const scrolls = (el) => el && (/auto|scroll|hidden/.test(getComputedStyle(el).overflowX) || scrolls(el.parentElement));
      return {
        inner: window.innerWidth,
        scroll: document.documentElement.scrollWidth,
        wide: [...document.querySelectorAll('body *')]
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && !scrolls(el.parentElement))
          .slice(-3)
          .map((el) => `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> ${el.textContent.slice(0, 40)}`),
      };
    });
    check(scroll <= inner + 1, `${where}: page is ${scroll}px wide on a ${inner}px screen, because of ${wide.join(' | ')}`);
    const text = await page.innerText('body');
    const broken = text.match(/.{0,30}(NaN|undefined|Infinity|\+\+|\$-).{0,20}/);
    check(!broken, `${where}: shows "${broken?.[0]}"`);
  };

  await part('pages', async () => {
    for (const path of ['', 'volatility', 'options', 'valuation']) {
      await open(path + (path ? '' : PARAMS));
      await page.waitForTimeout(1500);
      await checkPage(`/${path}`);
      await shoot(path || 'home');
    }
  });

  await part('backend down', async () => {
    market.down = true;
    await open('');
    await page.waitForTimeout(1500);
    await checkPage('/ with the backend down');
    market.down = false;
  });

  await part('tabs', async () => {
    await open(PARAMS);
    for (const tab of await page.getByRole('tab').all()) {
      const label = await tab.innerText();
      await tab.click();
      await page.waitForTimeout(300);
      await checkPage(`tab ${label}`);
      await shoot(`tab-${label.replace(/\W+/g, '-').toLowerCase()}`);
    }
  });

  await part('losses on the chart axes', async () => {
    await open(PARAMS);
    const axis = await page.locator('.recharts-yAxis').first().textContent();
    check(axis.includes('-$'), `P&L axis has no minus sign: ${axis}`);
  });

  await part('sold call', async () => {
    await open(`${PARAMS}&op=short&sp=short`);
    const text = await page.innerText('main');
    check(!/defined risk|never lose more|can't lose more/i.test(text), 'sold call: the text promises limited losses');
    check(/no limit on losses/.test(text), 'sold call: the text does not say that losses are unlimited');

    // Both sales lose when the stock rises 10%.
    await page.getByRole('tab', { name: 'Scenarios' }).click();
    await button('+10%').click();
    for (const row of ['Short Stock P&L', 'Short Call P&L']) {
      const cells = await page.getByRole('row', { name: row }).innerText();
      check(/-\$[\d,]+\s*$/.test(cells), `scenario: ${row} should be a loss after +10%: ${cells}`);
    }
    const boxes = await Promise.all((await button(/^[+-]?\d+(%|d)?$/).all()).map(async (b) => ({
      text: await b.innerText(),
      fits: await b.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ...(await b.boundingBox()),
    })));
    check(boxes.length >= 13, `scenario: found only ${boxes.length} quick buttons`);
    boxes.forEach((a, i) => {
      check(a.fits, `scenario: "${a.text}" doesn't fit its button`);
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        check(apart, `scenario: "${a.text}" overlaps "${b.text}"`);
      }
    });
  });

  await part('small budget', async () => {
    await open(PARAMS.replace('amt=10000', 'amt=100'));
    const notice = page.getByText("doesn't cover one contract");
    check(await notice.isVisible(), 'budget: no notice that $100 is less than one contract');
    await button(/Set investment to/).click();
    check(await notice.count() === 0, 'budget: the notice stays after raising the investment');
  });

  await part('setups', async () => {
    const setups = async (p) => {
      if (await button('Save Current Setup', p).count() === 0) await button(/Setups/, p).click();
    };
    const save = async (p, title) => {
      await setups(p);
      await button('Save Current Setup', p).click();
      await p.getByLabel('Setup name').fill(title);
      await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    };
    const listed = (p, title) => p.getByRole('button', { name: new RegExp(`^${title}`) });

    await open(`${PARAMS}&op=short`);
    await page.evaluate(() => {
      localStorage.setItem('setup:damaged', 'null');
      localStorage.setItem('setup:cut off', '{"name":"cut');
    });
    const other = await context.newPage();
    watch(other);
    await other.goto(base + PARAMS);
    await setups(other);
    await save(page, 'First');
    await listed(other, 'First').waitFor(); // appears without a reload
    await save(other, 'Second');
    await listed(page, 'Second').waitFor();
    await other.close();

    await open(PARAMS);
    await setups(page);
    check(await page.getByText("couldn't be read").isVisible(), 'setups: says nothing about the damaged entries');
    await page.screenshot({ path: `screenshots/${name}-setups.png` });
    check(await button('Buy Call').getAttribute('aria-pressed') === 'true', 'setups: test should start on a bought call');
    await listed(page, 'First').click();
    check(await button(/Sell Call/).getAttribute('aria-pressed') === 'true', 'setups: a sold call came back as bought');

    await setups(page);
    await button('Delete setup First').click();
    check(await listed(page, 'First').count() === 0, 'setups: delete does nothing');
    check(await listed(page, 'Second').count() === 1, 'setups: delete removed another setup');
    const damaged = await page.evaluate(() => [localStorage.getItem('setup:damaged'), localStorage.getItem('setup:cut off')]);
    check(damaged[0] === 'null' && damaged[1] === '{"name":"cut', 'setups: damaged entries were changed');
  });

  await context.close();
}

await browser.close();
await server.close();
if (problems.length) {
  // An annotation, so that the reason shows on the run's page.
  for (const problem of problems) console.log(`::error::${problem.replace(/\s+/g, ' ')}`);
  process.exit(1);
}
console.log('Browser check passed.');
