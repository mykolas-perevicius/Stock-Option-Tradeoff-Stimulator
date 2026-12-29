import { describe, it, expect } from 'vitest';
import { extent, historyPeriod, tradeHistory } from './tradeHistory';
import { valueTrade } from './paperTrades';

const DAY = 86_400_000;
const opened = Date.parse('2026-03-02T15:00:00Z'); // a Monday, 10:00 in New York

// $10,000 on AAPL at $175: 57.14 shares, or 26 contracts of the $180 call at $3.79.
const trade = {
  symbol: 'AAPL', openedAt: opened, entryPrice: 175, entryIsLive: true, strikePrice: 180,
  premium: 3.79, daysToExpiry: 30, impliedVol: 28, riskFreeRate: 5, investmentAmount: 10000,
  isCall: true, stockPosition: 'long', optionPosition: 'long',
};
const bar = (date, close) => ({ date: `${date}T00:00:00-05:00`, close });
const bars = [
  bar('2026-02-27', 170), bar('2026-03-02', 174), bar('2026-03-03', 176), bar('2026-03-12', 185),
  bar('2026-03-31', 170), bar('2026-04-01', 186.5), bar('2026-04-02', 300),
];

describe('tradeHistory', () => {
  it('starts at zero, follows the closes and ends at the price now', () => {
    const now = Date.parse('2026-03-13T15:00:00Z');
    const points = tradeHistory(trade, bars, 184, now);
    expect(points.map((p) => p.date)).toEqual(['2026-03-02', '2026-03-03', '2026-03-12', '2026-03-13']);
    expect(points.map((p) => p.day)).toEqual([0, 1, 10, 11]);
    expect(points[0].optionPL).toBe(0);
    // Mar 12 has 20 days left. By hand the call is worth $8.01 at $185:
    // (8.01 - 3.79) x 2,600 = $10,972, and the stock 57.142857 x $10.
    expect(points[2].optionPL).toBeCloseTo(10972, 6);
    expect(points[2].stockPL).toBeCloseTo(571.43, 2);
    // The last point is what the card says.
    expect(points[3].optionPL).toBe(valueTrade(trade, 184, now).optionPL);
  });

  it('ends an expired trade on the expiry day at intrinsic value', () => {
    const points = tradeHistory(trade, bars, 186.5, opened + 60 * DAY);
    expect(points.map((p) => p.date)).toEqual(['2026-03-02', '2026-03-03', '2026-03-12', '2026-03-31', '2026-04-01']);
    // (186.50 - 180 - 3.79) x 2,600 = $7,046.
    expect(points.at(-1).optionPL).toBeCloseTo(7046, 6);
  });

  it('settles on the date of an expiry without trading', () => {
    // 33 days after Mar 2 is Saturday Apr 4. Good Friday had no trading either.
    const saturday = { ...trade, daysToExpiry: 33 };
    const points = tradeHistory(saturday, bars.slice(0, 6), 186.5, opened + 60 * DAY);
    expect(points.at(-1).date).toBe('2026-04-04');
    expect(points.at(-2).date).toBe('2026-04-01');
  });

  it('is one point on the day of tracking and without prices', () => {
    expect(tradeHistory(trade, bars, 176, opened + 3600_000)).toHaveLength(1);
    expect(tradeHistory(trade, [], undefined, opened + 5 * DAY)).toHaveLength(1);
  });

  it('turns around for sold positions', () => {
    const now = Date.parse('2026-03-13T15:00:00Z');
    const sold = tradeHistory({ ...trade, stockPosition: 'short', optionPosition: 'short' }, bars, 184, now);
    expect(sold[2].optionPL).toBeCloseTo(-10972, 6);
    expect(sold[2].stockPL).toBeCloseTo(-571.43, 2);
  });
});

describe('extent', () => {
  it('finds the low, the high and the last', () => {
    const points = [0, -5, 7, 3].map((optionPL) => ({ optionPL }));
    expect(extent(points, 'optionPL')).toEqual({ low: -5, high: 7, last: 3 });
  });
});

describe('historyPeriod', () => {
  it('reaches back to the entry', () => {
    expect(historyPeriod(trade, opened + 100 * DAY)).toBe('1y');
    expect(historyPeriod(trade, opened + 360 * DAY)).toBe('5y');
  });
});
