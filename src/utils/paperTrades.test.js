import { describe, it, expect } from 'vitest';
import { canTrack, isTrade, entryDate, expiryDate, daysLeft, isExpired, valueTrade, settlementClose, tradeSize } from './paperTrades';

const DAY = 86_400_000;
const opened = Date.parse('2026-03-02T15:00:00Z'); // a Monday, 10:00 in New York

// $10,000 on AAPL at $175: 57.14 shares, or 26 contracts of the $180 call at $3.79.
const trade = {
  symbol: 'AAPL', openedAt: opened, entryPrice: 175, entryIsLive: true, strikePrice: 180,
  premium: 3.79, daysToExpiry: 30, impliedVol: 28, riskFreeRate: 5, investmentAmount: 10000,
  isCall: true, stockPosition: 'long', optionPosition: 'long',
};

describe('trade dates', () => {
  it('run from the entry to the expiry date in New York', () => {
    expect(entryDate(trade)).toBe('2026-03-02');
    expect(expiryDate(trade)).toBe('2026-04-01');
    // 02:00 UTC is still the evening before in New York.
    expect(entryDate({ ...trade, openedAt: Date.parse('2026-03-03T02:00:00Z') })).toBe('2026-03-02');
  });

  it('count calendar days when the clocks change in between (regression)', () => {
    // 23:30 in New York on Feb 28. Thirty times 24 hours later it is already
    // 00:30 on Mar 31 there, because Mar 8 had only 23 hours.
    const spring = { ...trade, openedAt: Date.parse('2026-03-01T04:30:00Z') };
    expect(entryDate(spring)).toBe('2026-02-28');
    expect(expiryDate(spring)).toBe('2026-03-30');
    // 00:15 on Oct 20. Nov 1 has 25 hours, so it came out as Nov 18.
    const autumn = { ...trade, openedAt: Date.parse('2026-10-20T04:15:00Z') };
    expect(expiryDate(autumn)).toBe('2026-11-19');
  });

  it('count the days left, and expire only when the expiry day is over', () => {
    expect(daysLeft(trade, opened)).toBe(30);
    expect(daysLeft(trade, opened + 10 * DAY)).toBe(20);
    const lastEvening = Date.parse('2026-04-02T03:00:00Z'); // Apr 1, 23:00 in New York
    expect(daysLeft(trade, lastEvening)).toBe(0);
    expect(isExpired(trade, lastEvening)).toBe(false);
    expect(isExpired(trade, lastEvening + 2 * 3600_000)).toBe(true);
  });
});

describe('valueTrade', () => {
  it('is zero at the moment of entry', () => {
    const v = valueTrade(trade, 175, opened);
    expect(v.optionValue).toBe(3.79);
    expect(v.optionPL).toBe(0);
    expect(v.stockPL).toBe(0);
  });

  it('uses the time left and the volatility from the entry', () => {
    // Black-Scholes by hand for S=185, K=180, 20 days, 28%, 5%: $8.0058.
    // Option: (8.01 - 3.79) x 2,600 = $10,972, or 111.3% of the $9,854 premium.
    // Stock: 57.142857 x $10 = $571.43, or 5.71%.
    const v = valueTrade(trade, 185, opened + 10 * DAY);
    expect(v.optionValue).toBe(8.01);
    expect(v.optionPL).toBeCloseTo(10972, 6);
    expect(v.optionReturn).toBeCloseTo(111.35, 2);
    expect(v.stockPL).toBeCloseTo(571.43, 2);
    expect(v.stockReturn).toBeCloseTo(5.71, 2);
  });

  it('reverses for sold positions', () => {
    const sold = { ...trade, stockPosition: 'short', optionPosition: 'short' };
    const v = valueTrade(sold, 185, opened + 10 * DAY);
    expect(v.optionPL).toBeCloseTo(-10972, 6);
    expect(v.stockPL).toBeCloseTo(-571.43, 2);
  });

  it('settles at intrinsic value after expiry', () => {
    const later = opened + 40 * DAY;
    // $186.50 - $180 = $6.50: (6.50 - 3.79) x 2,600 = $7,046.
    expect(valueTrade(trade, 186.5, later).optionPL).toBeCloseTo(7046, 6);
    // Below the strike the whole premium is gone, and nothing more.
    expect(valueTrade(trade, 100, later).optionValue).toBe(0);
    expect(valueTrade(trade, 100, later).optionPL).toBeCloseTo(-9854, 6);
    const put = { ...trade, isCall: false, strikePrice: 170, premium: 3.12 };
    // $10,000 / $312 = 32 contracts; (170 - 160 - 3.12) x 3,200 = $22,016.
    expect(tradeSize(put).contracts).toBe(32);
    expect(valueTrade(put, 160, later).optionPL).toBeCloseTo(22016, 6);
  });
});

describe('settlementClose', () => {
  const bar = (date, close) => ({ date: `${date}T00:00:00-05:00`, close });
  const week = [bar('2026-04-01', 10), bar('2026-04-02', 11), bar('2026-04-06', 12)]; // Apr 3 was Good Friday

  it('takes the close of the expiry day', () => {
    expect(settlementClose(week, '2026-04-02')).toBe(11);
  });

  it('takes the last close before a day without trading', () => {
    expect(settlementClose(week, '2026-04-04')).toBe(11);
  });

  it('waits until the history reaches the expiry day', () => {
    expect(settlementClose(week, '2026-04-07')).toBeNull();
    expect(settlementClose([], '2026-04-02')).toBeNull();
  });

  it('gives nothing when the history starts after the expiry day', () => {
    expect(settlementClose(week, '2026-03-20')).toBeNull();
  });
});

describe('isTrade', () => {
  it('says beforehand whether a setup can be tracked', () => {
    const { openedAt, ...setup } = trade;
    expect(canTrack(setup)).toBe(true);
    expect(canTrack({ ...setup, strikePrice: -2 })).toBe(false);
  });

  it('accepts a trade and rejects damaged ones', () => {
    expect(isTrade(trade)).toBe(true);
    expect(isTrade({ ...trade, settlementPrice: 186.5 })).toBe(true);
    for (const damage of [
      { symbol: null }, { symbol: '' }, { entryPrice: '175' }, { premium: 0 }, { openedAt: undefined },
      { openedAt: 1e300 }, { isCall: 'yes' }, { optionPosition: 'both' }, { settlementPrice: 'x' },
    ]) {
      expect(isTrade({ ...trade, ...damage })).toBe(false);
    }
  });
});
