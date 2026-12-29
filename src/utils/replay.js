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
 * Follow a setup from a past day until the option expires or the history ends.
 *
 * The strike sits as far from the stock price as in the setup, in percent. The
 * option is priced with nothing from after the start: its volatility comes from
 * the closes up to and including that day, and stays the same throughout. An
 * expiry on a day without trading moves to the next trading day.
 *
 * @param {Array<{date: string, close: number}>} bars - Oldest first
 * @param {number} start - Position in `bars`, within startRange
 * @param {object} setup - currentPrice, strikePrice, daysToExpiry, riskFreeRate (%),
 *   investmentAmount, isCall, stockPosition, optionPosition
 */
export function buildReplay(bars, start, setup) {
  const startDate = barDate(bars[start]);
  const entryPrice = bars[start].close;
  const target = addDays(startDate, setup.daysToExpiry);
  const expiryBar = bars.findIndex((bar, i) => i > start && barDate(bar) >= target);
  const complete = expiryBar !== -1;
  const expiry = complete ? barDate(bars[expiryBar]) : target;

  const volatility = realizedVolatility(bars.slice(0, start + 1).map((bar) => bar.close), VOL_WINDOW);
  const strike = roundStrike(entryPrice * (setup.strikePrice / setup.currentPrice));
  const valueOn = (date, price) => toCents(optionPrice(
    price, strike, daysBetween(date, expiry) / 365, setup.riskFreeRate / 100, volatility / 100, setup.isCall,
  ));

  const premium = Math.max(0.01, valueOn(startDate, entryPrice));
  const size = sizePosition(setup.investmentAmount, entryPrice, premium);
  const steps = bars.slice(start, complete ? expiryBar + 1 : undefined).map((bar, day) => {
    const date = barDate(bar);
    const optionValue = day === 0 ? premium : valueOn(date, bar.close);
    return {
      day,
      date,
      price: bar.close,
      daysLeft: daysBetween(date, expiry),
      optionValue,
      optionPL: optionProfit(optionValue, { ...setup, premium, optionShares: size.optionShares }),
      stockPL: stockProfit(bar.close, { ...setup, entryPrice, sharesOwned: size.sharesOwned }),
    };
  });

  return { startDate, expiry, complete, volatility, strike, premium, entryPrice, size, steps };
}
