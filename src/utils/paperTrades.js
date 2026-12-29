import { createLocalStore } from './localStore';
import { optionPrice, intrinsicValue } from './blackScholes';
import { sizePosition, stockProfit, optionProfit } from './position';
import { addDays, marketDate, barDate, daysBetween } from './marketDate';

/**
 * Paper trades: a setup from the simulator, remembered with the day and prices
 * it was tracked at, and valued again later. Kept in this browser only.
 */

const YEAR_MS = 365 * 86_400_000;
const positive = (n) => Number.isFinite(n) && n > 0;
const position = (p) => p === 'long' || p === 'short';

export const isTrade = (t) =>
  typeof t.symbol === 'string' && t.symbol !== ''
  && [t.openedAt, t.entryPrice, t.strikePrice, t.premium, t.daysToExpiry, t.impliedVol, t.investmentAmount].every(positive)
  && Number.isFinite(t.riskFreeRate)
  && typeof t.isCall === 'boolean'
  && position(t.stockPosition) && position(t.optionPosition)
  && (t.settlementPrice === undefined || positive(t.settlementPrice))
  && Number.isFinite(new Date(expiryTime(t)).getTime()); // a date that exists

export const tradeStore = createLocalStore('trade:', isTrade);

/** Whether a setup has numbers that a trade can be valued with. */
export const canTrack = (trade, now = Date.now()) => isTrade({ ...trade, openedAt: now });

/**
 * @param {object} trade - entryPrice, strikePrice, premium, daysToExpiry, impliedVol (%),
 *   riskFreeRate (%), investmentAmount, isCall, stockPosition, optionPosition, symbol,
 *   and entryIsLive: whether entryPrice came from a live quote.
 * @returns {string} The new trade's id
 */
export function trackTrade(trade, now = Date.now()) {
  const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
  tradeStore.save(id, { ...trade, openedAt: now });
  return id;
}

const expiryTime = (trade) => trade.openedAt + (trade.daysToExpiry / 365) * YEAR_MS;

export const entryDate = (trade) => marketDate(trade.openedAt);
// Counted in calendar days. Adding hours instead lands a day off when the clocks
// change in between and the trade was tracked around midnight.
export const expiryDate = (trade) => addDays(entryDate(trade), Math.round(trade.daysToExpiry));

/** Calendar days until the expiry date. Below zero once that day is over. */
export const daysLeft = (trade, now = Date.now()) => daysBetween(marketDate(now), expiryDate(trade));

export const isExpired = (trade, now = Date.now()) => daysLeft(trade, now) < 0;

export const tradeSize = (trade) => sizePosition(trade.investmentAmount, trade.entryPrice, trade.premium);

/** Profit of both sides with the stock at `price` and `years` left on the option. */
export function valueAt(trade, price, years) {
  const optionValue = years > 0
    ? optionPrice(price, trade.strikePrice, years, trade.riskFreeRate / 100, trade.impliedVol / 100, trade.isCall)
    : intrinsicValue(price, trade.strikePrice, trade.isCall);
  const value = Math.round(optionValue * 100) / 100; // to the cent, like the premium
  const size = tradeSize(trade);
  const optionPL = optionProfit(value, { ...trade, optionShares: size.optionShares });
  const stockPL = stockProfit(price, { ...trade, sharesOwned: size.sharesOwned });
  return {
    price,
    optionValue: value,
    optionPL,
    optionReturn: (optionPL / size.totalPremium) * 100,
    stockPL,
    stockReturn: (stockPL / trade.investmentAmount) * 100,
  };
}

/**
 * Profit of both sides with the stock at `price`, at a moment in time.
 *
 * Until expiry the option's value is an estimate: Black-Scholes for the time
 * left, with the volatility from the day the trade was tracked. An expired
 * option is worth exactly its intrinsic value, so pass the closing price of the
 * expiry day, not today's.
 */
export function valueTrade(trade, price, now = Date.now()) {
  return valueAt(trade, price, isExpired(trade, now) ? 0 : (expiryTime(trade) - now) / YEAR_MS);
}

/**
 * The closing price an expired trade settles at: the last one on or before the
 * expiry date. Null while the history doesn't reach that date yet, because an
 * earlier close would settle the trade for good at the wrong price.
 */
export function settlementClose(bars, date) {
  if (!bars.some((bar) => barDate(bar) >= date)) return null;
  return bars.filter((bar) => barDate(bar) <= date).at(-1)?.close ?? null;
}
