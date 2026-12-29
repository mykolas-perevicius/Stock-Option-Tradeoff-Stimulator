import { describe, it, expect } from 'vitest';
import {
  realizedVolatility,
  parkinsonVolatility,
  garmanKlassVolatility,
  garchVolatility,
  calculateVolatility,
  getAllVolatilities,
  IV_METHODS,
} from './volatilityCalculations';

// Prices whose daily log return alternates between +size and -size.
const zigzag = (days, size, start = 100) =>
  Array.from({ length: days + 1 }, (_, i) => start * Math.exp(i % 2 ? size : 0));

const repeat = (n, bar) => Array.from({ length: n }, () => ({ ...bar }));

describe('realizedVolatility', () => {
  it('matches a hand calculation', () => {
    // Returns +1%, -1%: mean 0, sample variance 0.0002, annualized over 252 days.
    const prices = [100, 100 * Math.exp(0.01), 100];
    expect(realizedVolatility(prices)).toBeCloseTo(Math.sqrt(0.0002 * 252) * 100, 8);
  });

  it('is zero for constant growth, because the mean return is removed', () => {
    const prices = Array.from({ length: 20 }, (_, i) => 100 * Math.exp(0.01 * i));
    expect(realizedVolatility(prices)).toBeCloseTo(0, 5);
  });

  it('only looks at the most recent period', () => {
    const calmAfterStorm = [...zigzag(60, 0.1), ...Array(31).fill(100)];
    expect(realizedVolatility(calmAfterStorm, 30)).toBe(0);
    expect(realizedVolatility(calmAfterStorm, 90)).toBeGreaterThan(50);
  });

  it('uses what there is when history is shorter than the period', () => {
    const prices = zigzag(10, 0.01);
    expect(realizedVolatility(prices, 252)).toBe(realizedVolatility(prices, 10));
  });

  it('skips non-positive prices', () => {
    expect(Number.isFinite(realizedVolatility([100, 0, 101, 102, -5, 103, 104, 102]))).toBe(true);
  });

  it('returns 0 without enough data', () => {
    expect(realizedVolatility(null)).toBe(0);
    expect(realizedVolatility([])).toBe(0);
    expect(realizedVolatility([100])).toBe(0);
    expect(realizedVolatility([100, 101])).toBe(0); // one return has no variance
  });
});

describe('parkinsonVolatility', () => {
  it('matches the closed form for identical bars', () => {
    const range = Math.log(102 / 98);
    const expected = Math.sqrt((range ** 2 / (4 * Math.log(2))) * 252) * 100;
    expect(parkinsonVolatility(repeat(10, { high: 102, low: 98 }))).toBeCloseTo(expected, 8);
  });

  it('is zero when high equals low', () => {
    expect(parkinsonVolatility(repeat(5, { high: 100, low: 100 }))).toBe(0);
  });

  it('ignores invalid bars instead of diluting the average', () => {
    const good = repeat(5, { high: 102, low: 98 });
    const bad = [{ high: 0, low: 0 }, { high: 98, low: 102 }];
    expect(parkinsonVolatility([...good, ...bad])).toBeCloseTo(parkinsonVolatility(good), 10);
  });

  it('returns 0 without enough data', () => {
    expect(parkinsonVolatility(null)).toBe(0);
    expect(parkinsonVolatility([{ high: 102, low: 98 }])).toBe(0);
  });
});

describe('garmanKlassVolatility', () => {
  it('matches the closed form for identical bars', () => {
    const daily = 0.5 * Math.log(103 / 98) ** 2 - (2 * Math.log(2) - 1) * Math.log(101 / 100) ** 2;
    const bars = repeat(10, { open: 100, high: 103, low: 98, close: 101 });
    expect(garmanKlassVolatility(bars)).toBeCloseTo(Math.sqrt(daily * 252) * 100, 8);
  });

  it('is never NaN on bad ticks (regression)', () => {
    // A close outside the high-low range makes the estimator's sum negative.
    const bars = repeat(5, { open: 10, high: 10, low: 10, close: 11 });
    expect(garmanKlassVolatility(bars)).toBe(0);
  });

  it('ignores bars with missing prices', () => {
    const good = repeat(5, { open: 100, high: 103, low: 98, close: 101 });
    const bad = [{ open: 0, high: 103, low: 98, close: 101 }];
    expect(garmanKlassVolatility([...good, ...bad])).toBeCloseTo(garmanKlassVolatility(good), 10);
  });

  it('returns 0 without enough data', () => {
    expect(garmanKlassVolatility(undefined)).toBe(0);
    expect(garmanKlassVolatility([{ open: 100, high: 103, low: 98, close: 101 }])).toBe(0);
  });
});

describe('garchVolatility', () => {
  it('converges to the fixed point of the recursion', () => {
    // variance = omega + alpha*r^2 + beta*variance, with r^2 constant
    const variance = (0.000001 + 0.1 * 0.02 ** 2) / (1 - 0.88);
    expect(garchVolatility(zigzag(400, 0.02))).toBeCloseTo(Math.sqrt(variance * 252) * 100, 6);
  });

  it('weights recent moves more than old ones', () => {
    const calm = zigzag(60, 0.002);
    const wild = zigzag(60, 0.04);
    expect(garchVolatility([...calm, ...wild])).toBeGreaterThan(garchVolatility([...wild, ...calm]));
  });

  it('needs at least 30 prices', () => {
    expect(garchVolatility(null)).toBe(0);
    expect(garchVolatility(zigzag(28, 0.01))).toBe(0);
    expect(garchVolatility(zigzag(29, 0.01))).toBeGreaterThan(0);
  });
});

describe('calculateVolatility / getAllVolatilities', () => {
  const closePrices = [...zigzag(200, 0.03), ...zigzag(60, 0.01)];
  const ohlcData = [
    ...repeat(50, { open: 100, high: 130, low: 80, close: 101 }),
    ...repeat(30, { open: 100, high: 102, low: 99, close: 101 }),
  ];
  const data = { marketIV: 28, closePrices, ohlcData };

  it('returns market IV for the market method and for unknown methods', () => {
    expect(calculateVolatility('market', data)).toBe(28);
    expect(calculateVolatility('nope', data)).toBe(28);
  });

  it('uses the right window for each historical method', () => {
    expect(calculateVolatility('hist30', data)).toBe(realizedVolatility(closePrices, 30));
    expect(calculateVolatility('hist90', data)).toBe(realizedVolatility(closePrices, 90));
    expect(calculateVolatility('hist1y', data)).toBe(realizedVolatility(closePrices, 252));
  });

  it('uses only the last 30 bars for the range methods', () => {
    const recent = ohlcData.slice(-30);
    expect(calculateVolatility('parkinson', data)).toBe(parkinsonVolatility(recent));
    expect(calculateVolatility('garmanKlass', data)).toBe(garmanKlassVolatility(recent));
  });

  it('covers every listed method, and gives 0 when there is no history', () => {
    const all = getAllVolatilities({ marketIV: 28 });
    expect(Object.keys(all).sort()).toEqual(Object.keys(IV_METHODS).sort());
    expect(all).toEqual({
      market: 28, hist30: 0, hist90: 0, hist1y: 0, parkinson: 0, garmanKlass: 0, garch: 0,
    });
  });
});
