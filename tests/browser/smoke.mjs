// Opens the built site in a real browser and fails on errors, sideways
// scrolling or broken basics. Build first, with the VITE_SUPABASE_ settings of
// the browser job in ci.yml: they switch accounts on.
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

const LAST_SESSION = {
  id: 'row-1', user_id: 'user-1', name: '__last_state__', symbol: null, current_price: 300, strike_price: 310,
  days_to_expiry: 45, market_iv: 50, risk_free_rate: 4, investment_amount: 5000, is_call: true,
  user_expected_move: null, axis_settings: null,
};

/** The account database: one saved last session, and a list of what the page saves. */
function answerAccount(route, query, pathname, market) {
  const request = route.request();
  const headers = {
    'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
  };
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
  if (!pathname.endsWith('/user_simulations')) return route.fulfill({ json: [], headers });
  if (request.method() !== 'GET') {
    market.saves.push(request.postDataJSON());
    return route.fulfill({ status: 201, headers });
  }
  return route.fulfill({ json: query.get('name') === 'eq.__last_state__' ? LAST_SESSION : [], headers });
}

/** Sign a browser context in, the way supabase-js keeps a session. */
async function signIn(context) {
  const part = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const expires_at = Math.floor(Date.now() / 1000) + 86_400;
  const user = { id: 'user-1', email: 'visitor@example.com', aud: 'authenticated', app_metadata: {}, user_metadata: {} };
  const session = {
    access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, exp: expires_at })}.${part('fake')}`,
    refresh_token: 'fake', token_type: 'bearer', expires_in: 86_400, expires_at, user,
  };
  await context.addInitScript((value) => localStorage.setItem('sb-smoke-test-auth-token', value), JSON.stringify(session));
}

const newYorkDay = (time) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(time);
/** The bars the app uses: in New York it may still be the day of the last one. */
const finished = bars.filter((bar) => bar.date.slice(0, 10) < newYorkDay(Date.now()));
const dayFromToday = (n) => isoDay(new Date(Date.parse(newYorkDay(Date.now())) + n * 86_400_000));

/** Answer the backend's endpoints, and refuse everything else off the page. */
async function mockNetwork(context, market) {
  await context.route((url) => url.origin !== new URL(base).origin, (route) => {
    const { port, pathname, hostname, searchParams } = new URL(route.request().url());
    if (hostname === 'smoke-test.supabase.co') return answerAccount(route, searchParams, pathname, market);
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
  const market = { price: 180, bars, down: false, saves: [] };
  const context = await browser.newContext({ viewport, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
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
  /** Whether an input gets a value. It can take a moment to follow the page. */
  const becomes = async (input, value) => {
    for (let i = 0; i < 20 && await input.inputValue() !== value; i++) await page.waitForTimeout(100);
    return await input.inputValue() === value;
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

  await part('before the charts arrive', async () => {
    const slow = await context.newPage();
    watch(slow);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await slow.route(/assets\/mainCharts/, async (route) => { await held; await route.continue(); });
    await slow.goto(base + PARAMS);
    await slow.getByRole('status', { name: 'Loading the charts' }).waitFor();
    await slow.getByLabel('Strike Price $').fill('185');
    await slow.getByText('$187.', { exact: false }).first().waitFor(); // the break-even follows
    const height = () => slow.getByRole('tablist').evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = await height();
    release();
    await slow.locator('.recharts-line path').first().waitFor({ state: 'attached' });
    const jump = Math.round(await height() - before);
    console.log(`${name}: the page below the charts moves ${jump}px when they arrive`);
    check(Math.abs(jump) <= 60, `charts: everything below jumps ${jump}px when they arrive`);
    await slow.close();
  });

  await part('a tab that fails to load', async () => {
    const broken = await context.newPage();
    await broken.route(/assets\/ReplayPanel/, (route) => route.abort());
    await broken.goto(base + PARAMS);
    await broken.getByRole('tab', { name: 'Replay History' }).click();
    await broken.getByText('Something went wrong in this tab').waitFor();
    await broken.getByRole('tab', { name: 'Greeks' }).click();
    await broken.getByRole('tabpanel', { name: 'Greeks' }).getByText('Delta').first().waitFor();
    check(await broken.getByLabel('Strike Price $').isVisible(), 'failed tab: the inputs are gone too');
    await broken.close();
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

  await part('tabs by keyboard', async () => {
    await open(PARAMS);
    await page.getByRole('tab', { name: 'Risk/Reward' }).focus();
    await page.keyboard.press('ArrowLeft'); // round to the last one
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    check(await page.getByRole('tabpanel', { name: 'Price Target' }).count() === 1, 'tabs: arrow keys and Enter should open Price Target');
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
    check(/^\d+(\.\d{1,2})?$/.test(await page.getByLabel('What if IV is...').inputValue()), 'scenario: the volatility is not a tidy number');
    check(boxes.length >= 13, `scenario: found only ${boxes.length} quick buttons`);
    boxes.forEach((a, i) => {
      check(a.fits, `scenario: "${a.text}" doesn't fit its button`);
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        check(apart, `scenario: "${a.text}" overlaps "${b.text}"`);
      }
    });
  });

  await part('link while signed in', async () => {
    const account = await browser.newContext({ viewport });
    await mockNetwork(account, market);
    await signIn(account);
    const visitor = await account.newPage();
    watch(visitor);
    const strike = visitor.getByLabel('Strike Price $');
    const shows = (value) => visitor.waitForFunction((wanted) =>
      [...document.querySelectorAll('input')].some((input) => input.value === wanted), value);
    await visitor.goto(base);
    await shows('310'); // the last session comes back without a link

    await visitor.goto(base + PARAMS);
    await visitor.getByText('visitor@example.com').first().waitFor({ state: 'attached' });
    market.saves.length = 0;
    await visitor.waitForTimeout(3000); // longer than auto-save waits
    check(await strike.inputValue() === '180', `link: the last session replaced it, strike ${await strike.inputValue()}`);
    check(market.saves.length === 0, 'link: opening one overwrote the last session');
    await strike.fill('185');
    await visitor.waitForTimeout(3000);
    check(market.saves.at(-1)?.strike_price === 185, 'link: changes made after opening one are not saved');
    await account.close();
  });

  await part('volatility wording', async () => {
    await open('volatility');
    await button(/Direct IV/).click();
    for (const [iv, words] of [['90', 'More movement than the market'], ['5', 'Less movement than the market']]) {
      await page.getByLabel(/Your IV Forecast/).fill(iv);
      await page.getByText(words).waitFor();
      check(!/consider (buying|selling)/i.test(await page.innerText('body')), `volatility: gives advice at ${iv}%`);
    }
  });

  await part('fewer days while on Scenarios', async () => {
    await open(PARAMS);
    await page.getByRole('tab', { name: 'Scenarios' }).click();
    await page.getByLabel('What if days left...').waitFor();
    await page.getByLabel('Days to Expiry').fill('10');
    check(await becomes(page.getByLabel('What if days left...'), '10'), 'scenario: keeps more days than the option has left');
    check(!/in -\d+ days/.test(await page.innerText('main')), 'scenario: goes back in time');
  });

  await part('cheap stock', async () => {
    market.price = 3;
    await open(PARAMS.replace('type=call', 'type=put'));
    await button('TSLA').click();
    await page.getByText('Live', { exact: true }).waitFor();
    check(await becomes(page.getByLabel('Strike Price $'), '2.85'), `cheap stock: strike ${await page.getByLabel('Strike Price $').inputValue()} for a $3 put`);
    await checkPage('a $3 stock');
    market.price = 180;
  });

  await part('blocked storage', async () => {
    const blocked = await context.newPage();
    watch(blocked);
    await blocked.addInitScript(() => {
      Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    });
    await blocked.goto(`${base}${PARAMS}&sym=AAPL`);
    await button('Track this trade', blocked).click();
    await blocked.getByText("didn't let the page save this trade").waitFor();
    await button(/yfinance/, blocked).click();
    await button(/Finnhub/, blocked).click();
    await blocked.getByText('Needs API Key').first().waitFor();
    await blocked.close();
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

  await part('paper trades', async () => {
    const card = page.getByRole('listitem', { name: 'AAPL $180 call trade' });
    await open(PARAMS);
    check(await button('Track this trade').isDisabled(), 'trades: a setup without a symbol can be tracked');

    // By keyboard, at $175. The quote below says $180.
    await open(`${PARAMS}&sym=AAPL`);
    await button('Track this trade').focus();
    await page.keyboard.press('Enter');
    await page.getByText('Tracking AAPL from today').waitFor();
    check(await button('✓ Tracked').isDisabled(), 'trades: the same trade can be tracked twice by accident');

    await open(`${PARAMS}&sym=AAPL`);
    await button('My trades (1)').click();
    // $5 up on 57.14 shares is $286. The $180 call with 30 days left is worth
    // $6.13 at $180, up from $3.79, on 2,600 shares: $6,084.
    await card.getByText('+$286').waitFor();
    const text = await card.innerText();
    for (const expected of ['30 days left', '$175.00', '$180.00', '$3.79', '$6.13', '+$6,084', 'estimate', 'not a live quote']) {
      check(text.includes(expected), `trades: the card doesn't say "${expected}": ${text}`);
    }
    await checkPage('My Trades');
    await shoot('trades');

    check(text.includes('A chart of this trade starts tomorrow'), `trades: a new trade should say when its chart starts: ${text}`);

    // Opening it brings back the setup it was tracked with.
    await page.getByLabel('Strike Price $').fill('150');
    await card.getByRole('button', { name: /Open/ }).click();
    check(await becomes(page.getByLabel('Strike Price $'), '180'), 'trades: open in simulator keeps the old strike');
    check(await becomes(page.getByLabel('Stock Price $'), '175'), 'trades: open in simulator keeps the old price');

    // Tracked 10 days ago, it has a chart that ends at the $180 quote. The
    // stock side of it is simple enough to work out here.
    const moveBack = (days) => page.evaluate((ms) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('trade:'));
      const trade = JSON.parse(localStorage.getItem(key));
      trade.openedAt -= ms;
      localStorage.setItem(key, JSON.stringify(trade));
      return trade.openedAt;
    }, days * 86_400_000);
    const entry = newYorkDay(await moveBack(10));
    const stock = [175, ...finished.filter((bar) => bar.date.slice(0, 10) > entry).map((bar) => bar.close), 180]
      .map((price) => Math.round((10000 / 175) * (price - 175)));
    const signed = (n) => `${n < 0 ? '-' : '+'}$${Math.abs(n).toLocaleString('en-US')}`;
    await open(PARAMS);
    await button('My trades (1)').click();
    const chart = card.getByRole('img', { name: /^Profit from/ });
    const expected = `Stock between ${signed(Math.min(...stock))} and ${signed(Math.max(...stock))}, ending at +$286.`;
    await card.getByText('+$286').waitFor();
    await chart.waitFor();
    const label = await chart.getAttribute('aria-label');
    check(label.includes(expected), `trades: the chart says "${label}" and not "${expected}"`);
    await chart.locator('.recharts-line path').first().waitFor({ state: 'attached' });
    await checkPage('My Trades with a chart');
    await shoot('trades-chart');
    await moveBack(-10);

    // Move it 60 days back, so that it expired 30 days ago.
    const expiry = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('trade:'));
      const trade = JSON.parse(localStorage.getItem(key));
      trade.openedAt -= 60 * 86_400_000;
      localStorage.setItem(key, JSON.stringify(trade));
      localStorage.setItem('trade:damaged', 'null');
      return trade.openedAt + 30 * 86_400_000;
    });
    const { close } = bars.filter((bar) => bar.date.slice(0, 10) <= newYorkDay(expiry)).at(-1);
    const profit = Math.round((Math.round(Math.max(0, close - 180) * 100) / 100 - 3.79) * 2600);
    const settled = `${profit < 0 ? '-' : '+'}$${Math.abs(profit).toLocaleString('en-US')}`;
    await open(PARAMS);
    await button('My trades (1)').click();
    await card.getByText('Option, settled').waitFor();
    await chart.waitFor();
    check((await chart.getAttribute('aria-label')).includes(`ending at ${settled}. Stock`), `trades: the chart of an expired trade should end at ${settled}: ${await chart.getAttribute('aria-label')}`);
    check((await card.innerText()).includes(settled), `trades: expired at $${close.toFixed(2)}, so expected ${settled}: ${await card.innerText()}`);
    check(await page.getByText("couldn't be read").isVisible(), 'trades: says nothing about the damaged entry');
    await shoot('trades-expired');

    // Once settled it no longer needs the backend. An open trade does, and says so.
    market.down = true;
    await open(`${PARAMS}&sym=MSFT&op=short`);
    await button('Track this trade').click();
    await button('My trades (2)').click();
    await page.getByText("Couldn't get a live price").waitFor();
    check((await card.innerText()).includes(settled), 'trades: a settled trade needs the backend again');
    await checkPage('My Trades with the backend down');
    market.down = false;

    await card.getByRole('button', { name: /Remove/ }).click();
    await card.waitFor({ state: 'detached' });
    check(await page.getByRole('listitem', { name: 'MSFT $180 call trade' }).count() === 1, 'trades: remove took another trade too');
    check(await page.evaluate(() => localStorage.getItem('trade:damaged')) === 'null', 'trades: the damaged entry was changed');
  });

  await part('price target', async () => {
    const panel = page.getByRole('tabpanel');
    const says = async (...expected) => {
      const text = await panel.innerText();
      for (const words of expected) check(text.includes(words), `target: doesn't say "${words}": ${text}`);
    };
    await open(`${PARAMS}&sym=AAPL`);
    await page.getByRole('tab', { name: 'Price Target' }).click();
    await panel.getByText('Enter a price to see both sides').waitFor();

    // On the expiry day the $180 call is worth $10 at $190: (10 - 3.79) x 2,600.
    // Break-even is 180 + 3.79. The two sides meet at 467,854 / 2,542.857.
    await page.getByLabel('AAPL reaches $').fill('190');
    await panel.getByText('The option does better by $15,289.').waitFor();
    await says('the option makes $16,146', 'the stock makes $857', 'above $183.79', 'above $183.99 or below $2.55', '+8.6% in 30 days');
    await checkPage('Price Target');
    const { height } = await panel.boundingBox();
    console.log(`${name}: Price Target is ${Math.round(height)}px high`);
    check(height <= viewport.height, `target: ${Math.round(height)}px high, more than one screen`);
    await shoot('target');

    // Ten days from now, with 20 left, it is worth $8.0058 at $185.
    await page.getByLabel('AAPL reaches $').fill('185');
    await page.getByLabel('By this date').fill(dayFromToday(10));
    await panel.getByText('the option makes $10,961').waitFor();
    await says('the stock makes $571', '$8.01', 'modelled');

    await button('Copy link to this target').click();
    await panel.getByText('Link copied').waitFor();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    await page.goto(link);
    await panel.getByText('the option makes $10,961').waitFor();
    check(!(await panel.innerText()).includes('This link was made'), 'target: a link made today talks about another day');
    const top = await page.getByRole('tablist').evaluate((el) => el.getBoundingClientRect().top);
    check(Math.abs(top) < viewport.height, 'target: a link with a target opens somewhere else on the page');
    await page.goto(link.replace(/on=[\d-]+/, 'on=2026-01-15'));
    await panel.getByText('This link was made on Jan 15, 2026').waitFor();
    await says('the option makes $10,961');

    // A date after the expiry needs a longer option.
    await page.getByLabel('By this date').fill(dayFromToday(40));
    await panel.getByText('The option expires on').waitFor();
    await button(/Make the option expire on/).click();
    check(await becomes(page.getByLabel('Days to Expiry'), '40'), 'target: the expiry does not follow the date');
    await panel.getByText(/The (option|stock) does better/).waitFor();

    await button('TSLA').click();
    await panel.getByText('Enter a price to see both sides').waitFor();
    await page.getByLabel('TSLA reaches $').fill('-4');
    await panel.getByText('Enter a price between').waitFor();
  });

  await part('replay', async () => {
    const usd = (n) => `$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
    const dayName = (bar) => new Date(bar.date.slice(0, 10))
      .toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
    const panel = page.locator('main');
    const replayTab = page.getByRole('tab', { name: 'Replay History' });
    await open(`${PARAMS}&sym=AAPL`);
    await replayTab.click();

    const start = bars[100];
    const expiryDay = isoDay(new Date(Date.parse(start.date.slice(0, 10)) + 30 * 86_400_000));
    const final = bars.find((bar) => bar.date.slice(0, 10) >= expiryDay);
    await page.getByLabel('Start date').fill(start.date.slice(0, 10));
    await panel.getByText(`On ${dayName(start)}, AAPL closed at $${start.close.toFixed(2)}`).waitFor();
    check(await panel.getByText('are modelled and are not real quotes').isVisible(), 'replay: does not say that option prices are modelled');

    // Step with the button, then with the keyboard.
    await button('Next day').click();
    await panel.locator('dd', { hasText: dayName(bars[101]) }).waitFor();
    const slider = page.getByLabel('Day of the replay');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    check(await slider.inputValue() === '2', `replay: the arrow key should reach day 2, not ${await slider.inputValue()}`);
    check(await panel.locator('dd', { hasText: dayName(bars[102]) }).count() === 1, 'replay: day 2 shows another date');
    await checkPage('Replay History');

    // Play to the end. The stock side is simple enough to work out here.
    await button('Play replay').click();
    const stock = (10000 / start.close) * (final.close - start.close);
    await panel.getByText(`By ${dayName(final)} the option`).waitFor({ timeout: 20_000 });
    const summary = await panel.getByText(`By ${dayName(final)} the option`).innerText();
    check(summary.includes(`the stock ${stock >= 0 ? 'made' : 'lost'} ${usd(stock)}.`), `replay: expected the stock at ${usd(stock)}: ${summary}`);
    check(await panel.locator('.recharts-line path').count() >= 2, 'replay: the chart has no lines');
    await shoot('replay');

    // Every start from day 30 whose 30-day option expired by the last bar. The
    // stock's median is simple enough to work out here.
    const score = page.getByRole('region', { name: 'Replay Score' });
    const day = (bar) => bar.date.slice(0, 10);
    const gains = finished.slice(30).flatMap((from) => {
      const ends = isoDay(new Date(Date.parse(day(from)) + 30 * 86_400_000));
      const to = finished.find((bar) => day(bar) >= ends);
      return to ? [(10000 / from.close) * (to.close - from.close)] : [];
    }).sort((a, b) => a - b);
    const middle = (gains[Math.floor((gains.length - 1) / 2)] + gains[Math.ceil((gains.length - 1) / 2)]) / 2;
    const scoreText = await score.innerText();
    const signed = (n) => `${Math.round(n) < 0 ? '-' : '+'}${usd(n)}`;
    for (const words of [`of ${gains.length} starts`, signed(middle), signed(gains[0]), 'modelled', "aren't independent", "doesn't predict the future"]) {
      check(scoreText.includes(words), `score: doesn't say "${words}": ${scoreText}`);
    }
    const counted = await score.getByRole('table').last().locator('tbody td:last-child').allInnerTexts();
    check(counted.reduce((sum, n) => sum + Number(n), 0) === gains.length, `score: the groups add up to ${counted.join('+')}`);
    await page.getByLabel('Days to Expiry').fill('400');
    await score.getByText('No past start had its 400-day option').waitFor();
    await page.getByLabel('Days to Expiry').fill('30');
    await score.getByText('The option beat the stock in').waitFor();

    const before = await page.getByLabel('Start date').inputValue();
    await button('Random day').click();
    await page.waitForFunction((old) => document.getElementById('replay-start').value !== old, before);
    check(await slider.inputValue() === '0', 'replay: a new start should go back to day 0');

    // Another symbol must not show these prices.
    market.bars = bars.map((bar) => ({ ...bar, close: 50, open: 50, high: 50, low: 50 }));
    await button('TSLA').click();
    await panel.getByText('TSLA closed at $50.00').waitFor();

    market.bars = bars.slice(-20);
    await open(`${PARAMS}&sym=NEW`);
    await replayTab.click();
    await panel.getByText(/NEW has only \d+ days of past prices/).waitFor();
    market.bars = bars;

    market.down = true;
    await open(`${PARAMS}&sym=AAPL`);
    await replayTab.click();
    await panel.getByText("Couldn't load past prices for AAPL").waitFor();
    await checkPage('Replay History with the backend down');
    market.down = false;
    await button('Try again').click();
    await page.getByLabel('Start date').waitFor();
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
