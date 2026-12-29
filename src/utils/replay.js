import { optionPrice } from './blackScholes';
import { realizedVolatility } from './volatilityCalculations';
import { sizePosition, stockProfit, optionProfit } from './position';
import { addDays, barDate, daysBetween } from './marketDate';

/**
 * Replay: take a position on a past day and follow it on the stock's real
 * closing prices. Past option prices aren't available, so those are modelled.
 */

/** Trading days before the start that the volatility is measured over. */
export const VOL_WINDOW = 30;

/** Bars with a usable close, without the unfinished one of `today`. */
export const finishedBars = (bars, today) =>
  bars.filter((bar) => bar.close > 0 && bar.date && barDate(bar) < today);

/** The first and last day a replay can start on, as positions in `bars`, or null. */
export function startRange(bars) {
  const last = bars.length - 2; // at least one more day has to follow
  return last >= VOL_WINDOW ? { first: VOL_WINDOW, last } : null;
}

/** The trading day on or after a date, within the range. */
export function startIndexFor(bars, date) {
  const { first, last } = startRange(bars);
  const found = bars.findIndex((bar) => barDate(bar) >= date);
  return found === -1 ? last : Math.min(last, Math.max(first, found));
}

/** The latest start from which the option still expires within the history. */
export function latestFullStart(bars, days) {
  const { first } = startRange(bars);
  const target = addDays(barDate(bars.at(-1)), -days);
  const after = bars.findIndex((bar) => barDate(bar) > target);
  return Math.max(first, after - 1);
}

/** Round to a strike that could exist: whole dollars, or less for cheap stocks. */
function roundStrike(price) {
  const step = price >= 100 ? 1 : price >= 10 ? 0.5 : 0.05;
  return Math.round(Math.max(1, Math.round(price / step)) * step * 100) / 100;
}

const toCents = (n) => Math.round(n * 100) / 100;

/**
 * Take a position on a past day.
 *
 * The strike sits as far from the stock price as in the setup, in percent. The
 * option is priced with nothing from after the start: its volatility comes from
 * the closes up to and including that day, and stays the same throughout. An
 * expiry on a day without trading moves to the next trading day.
 */
function enterTrade(bars, start, setup) {
  const startDate = barDate(bars[start]);
  const entryPrice = bars[start].close;
  const target = addDays(startDate, setup.daysToExpiry);
  const expiryBar = bars.findIndex((bar, i) => i > start && barDate(bar) >= target);
  const complete = expiryBar !== -1;
  const expiry = complete ? barDate(bars[expiryBar]) : target;

  const recent = bars.slice(Math.max(0, start - VOL_WINDOW), start + 1);
  const volatility = realizedVolatility(recent.map((bar) => bar.close), VOL_WINDOW);
  const strike = roundStrike(entryPrice * (setup.strikePrice / setup.currentPrice));
  const valueOn = (date, price) => toCents(optionPrice(
    price, strike, daysBetween(date, expiry) / 365, setup.riskFreeRate / 100, volatility / 100, setup.isCall,
  ));

  const premium = Math.max(0.01, valueOn(startDate, entryPrice));
  const size = sizePosition(setup.investmentAmount, entryPrice, premium);
  const profits = (optionValue, price) => ({
    optionPL: optionProfit(optionValue, { ...setup, premium, optionShares: size.optionShares }),
    stockPL: stockProfit(price, { ...setup, entryPrice, sharesOwned: size.sharesOwned }),
  });

  return { startDate, expiry, expiryBar, complete, volatility, strike, premium, entryPrice, size, valueOn, profits };
}

/**
 * Follow a setup from a past day until the option expires or the history ends.
 *
 * @param {Array<{date: string, close: number}>} bars - Oldest first
 * @param {number} start - Position in `bars`, within startRange
 * @param {object} setup - currentPrice, strikePrice, daysToExpiry, riskFreeRate (%),
 *   investmentAmount, isCall, stockPosition, optionPosition
 */
export function buildReplay(bars, start, setup) {
  const { expiryBar, valueOn, profits, ...entry } = enterTrade(bars, start, setup);
  const steps = bars.slice(start, entry.complete ? expiryBar + 1 : undefined).map((bar, day) => {
    const date = barDate(bar);
    const optionValue = day === 0 ? entry.premium : valueOn(date, bar.close);
    return {
      day,
      date,
      price: bar.close,
      daysLeft: daysBetween(date, entry.expiry),
      optionValue,
      ...profits(optionValue, bar.close),
    };
  });
  return { ...entry, steps };
}

export function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Groups for the results, best first. `above` is a percentage of the investment. */
const GROUPS = [
  { label: 'Made over 100%', above: 100 },
  { label: 'Made 50 to 100%', above: 50 },
  { label: 'Made 20 to 50%', above: 20 },
  { label: 'Made 5 to 20%', above: 5 },
  { label: 'Within 5%', above: -5 },
  { label: 'Lost 5 to 20%', above: -20 },
  { label: 'Lost 20 to 50%', above: -50 },
  { label: 'Lost 50 to 100%', above: -100 },
  { label: 'Lost over 100%', above: -Infinity },
];

/**
 * Run the setup from every past start whose option expires within the history.
 * @returns {object|null} Null when there is no such start
 */
export function scoreReplays(bars, setup) {
  const range = startRange(bars);
  if (!range) return null;

  const last = latestFullStart(bars, setup.daysToExpiry);
  const results = [];
  for (let start = range.first; start <= last; start++) {
    const { complete, startDate, expiry, expiryBar, size, valueOn, profits } = enterTrade(bars, start, setup);
    if (!complete) continue;
    const { close } = bars[expiryBar];
    results.push({ startDate, expiry, overBudget: size.overBudget, ...profits(valueOn(expiry, close), close) });
  }
  if (results.length === 0) return null;

  const summary = (key) => ({
    median: median(results.map((result) => result[key])),
    worst: results.reduce((worst, result) => (result[key] < worst[key] ? result : worst)),
  });
  // A hair of slack, so that losing exactly everything isn't "over 100%".
  const groupOf = (profit) => GROUPS.findIndex(({ above }) => (profit / setup.investmentAmount) * 100 > above - 1e-6);
  const groups = GROUPS.map(({ label }) => ({ label, option: 0, stock: 0 }));
  for (const { optionPL, stockPL } of results) {
    groups[groupOf(optionPL)].option++;
    groups[groupOf(stockPL)].stock++;
  }

  return {
    count: results.length,
    // Half a cent, because equal profits can differ in the last digit.
    optionWins: results.filter(({ optionPL, stockPL }) => optionPL - stockPL > 0.005).length,
    overBudget: results.filter((result) => result.overBudget).length,
    firstStart: results[0].startDate,
    lastStart: results.at(-1).startDate,
    // How many times the option's life fits in the period without overlapping.
    separate: Math.max(1, Math.floor(daysBetween(results[0].startDate, results.at(-1).expiry) / setup.daysToExpiry)),
    option: summary('optionPL'),
    stock: summary('stockPL'),
    groups,
  };
}
