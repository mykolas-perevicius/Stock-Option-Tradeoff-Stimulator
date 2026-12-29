import { valueAt, valueTrade, entryDate, expiryDate, isExpired } from './paperTrades';
import { finishedBars } from './replay';
import { addDays, barDate, daysBetween, marketDate } from './marketDate';

/** How much history reaches back to the day a trade was tracked. */
export const historyPeriod = (trade, now = Date.now()) =>
  (entryDate(trade) > addDays(marketDate(now), -350) ? '1y' : '5y');

/**
 * The profit of both sides from the entry until now, or until the expiry.
 *
 * It starts at zero, has one point for every close after the entry day, and
 * ends with the same figures as valueTrade. The entry day's own close is left
 * out, since it can be older than the trade.
 *
 * @param {object} trade
 * @param {Array<{date: string, close: number}>} bars - Oldest first
 * @param {number} [price] - The price now, or the settlement price
 * @returns {Array<{day: number, date: string, optionPL: number, stockPL: number}>}
 */
export function tradeHistory(trade, bars, price, now = Date.now()) {
  const opened = entryDate(trade);
  const expiry = expiryDate(trade);
  const today = marketDate(now);
  const point = (date, { optionPL, stockPL }) => ({ day: daysBetween(opened, date), date, optionPL, stockPL });

  const points = [point(opened, { optionPL: 0, stockPL: 0 })];
  for (const bar of finishedBars(bars, today)) {
    const date = barDate(bar);
    if (date > opened && date < expiry) {
      points.push(point(date, valueAt(trade, bar.close, daysBetween(date, expiry) / 365)));
    }
  }
  if (Number.isFinite(price)) {
    const end = isExpired(trade, now) ? expiry : today;
    if (end > opened) points.push(point(end, valueTrade(trade, price, now)));
  }
  return points;
}

/** The lowest, highest and last value of one side. */
export function extent(points, key) {
  const values = points.map((point) => point[key]);
  return { low: Math.min(...values), high: Math.max(...values), last: values.at(-1) };
}
