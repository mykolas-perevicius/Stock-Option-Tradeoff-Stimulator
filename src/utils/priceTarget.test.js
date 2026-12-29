import { describe, it, expect } from 'vitest';
import { describeRanges, outcomeOn, pricesWhere, targetRanges } from './priceTarget';

// $10,000: 57.142857 shares at $175, or 26 contracts of the $180 call at $3.79.
const call = {
  currentPrice: 175, strikePrice: 180, daysToExpiry: 30, impliedVol: 28, riskFreeRate: 5, premium: 3.79,
  investmentAmount: 10000, isCall: true, stockPosition: 'long', optionPosition: 'long',
  sharesOwned: 10000 / 175, optionShares: 2600, totalPremium: 9854,
};
// 32 contracts of the $170 put at $3.12.
const put = { ...call, strikePrice: 170, premium: 3.12, isCall: false, optionShares: 3200, totalPremium: 9984 };

describe('outcomeOn', () => {
  it('uses intrinsic value on the expiry day', () => {
    // (190 - 180 - 3.79) x 2,600 = $16,146 and 57.142857 x 15 = $857.14.
    const at = outcomeOn(call, 30)(190);
    expect(at.optionValue).toBe(10);
    expect(at.optionPL).toBeCloseTo(16146, 6);
    expect(at.stockPL).toBeCloseTo(857.14, 2);
  });

  it('keeps time value before that', () => {
    // Black-Scholes by hand for S=185, K=180, 20 days, 28%, 5%: $8.0058.
    const at = outcomeOn(call, 10)(185);
    expect(at.optionValue).toBeCloseTo(8.0058, 3);
    expect(at.stockPL).toBeCloseTo(571.43, 2);
  });

  it('reverses for sold positions', () => {
    const at = outcomeOn({ ...call, stockPosition: 'short', optionPosition: 'short' }, 30)(190);
    expect(at.optionPL).toBeCloseTo(-16146, 6);
    expect(at.stockPL).toBeCloseTo(-857.14, 2);
  });
});

describe('targetRanges on the expiry day', () => {
  it('bought call against bought stock', () => {
    const { profits, beatsStock } = targetRanges(call, 30);
    expect(profits).toHaveLength(1);
    expect(profits[0].from).toBeCloseTo(183.79, 6);
    expect(profits[0].to).toBe(Infinity);
    // Up: 2600(S - 183.79) = 57.142857(S - 175) at S = 467854 / 2542.857143.
    // Down: the call loses $9,854 at most, the stock that much at 175 - 172.445.
    expect(beatsStock).toHaveLength(2);
    expect(beatsStock[0].from).toBe(0);
    expect(beatsStock[0].to).toBeCloseTo(2.555, 6);
    expect(beatsStock[1].from).toBeCloseTo(183.98753, 4);
  });

  it('bought put against bought stock', () => {
    // 3200(170 - S) - 9984 = 57.142857(S - 175) at S = 544016 / 3257.142857.
    const { profits, beatsStock } = targetRanges(put, 30);
    expect(profits).toHaveLength(1);
    expect(profits[0].to).toBeCloseTo(166.88, 6);
    expect(beatsStock).toHaveLength(1);
    expect(beatsStock[0].from).toBe(0);
    expect(beatsStock[0].to).toBeCloseTo(167.02246, 4);
  });

  it('sold put against bought stock wins only in between', () => {
    // Top: the $9,984 premium is what the stock makes at 175 + 174.72.
    // Bottom: 9984 - 3200(170 - S) = 57.142857(S - 175) at S = 524016 / 3142.857143.
    const { profits, beatsStock } = targetRanges({ ...put, optionPosition: 'short' }, 30);
    expect(profits[0].from).toBeCloseTo(166.88, 6);
    expect(beatsStock).toHaveLength(1);
    expect(beatsStock[0].from).toBeCloseTo(166.73236, 4);
    expect(beatsStock[0].to).toBeCloseTo(349.72, 6);
  });
});

describe('targetRanges before the expiry day', () => {
  it('needs a smaller move, because time value is left', () => {
    const soon = targetRanges(call, 10).profits[0].from;
    expect(soon).toBeGreaterThan(175);
    expect(soon).toBeLessThan(183.79);
    // The option is worth its premium there, so the profit is zero.
    expect(outcomeOn(call, 10)(soon).optionPL).toBeCloseTo(0, 6);
  });

  it('gives finite answers for tiny and huge numbers', () => {
    for (const [currentPrice, strikePrice] of [[0.01, 0.01], [0.01, 1e6], [1e6, 0.01], [1e6, 1e6]]) {
      const { profits, beatsStock } = targetRanges({ ...call, currentPrice, strikePrice, sharesOwned: 10000 / currentPrice }, 15);
      for (const { from, to } of [...profits, ...beatsStock]) {
        expect(from >= 0 && to > from).toBe(true);
      }
    }
  });
});

describe('describeRanges', () => {
  it('puts ranges in words', () => {
    expect(describeRanges([{ from: 183.79, to: Infinity }])).toBe('above $183.79');
    expect(describeRanges([{ from: 0, to: 2.555 }, { from: 184, to: Infinity }])).toBe('above $184.00 or below $2.56');
    expect(describeRanges([{ from: 10, to: 20 }])).toBe('between $10.00 and $20.00');
    expect(describeRanges(pricesWhere(() => -1, [100]))).toBe('at no price');
    expect(describeRanges(pricesWhere(() => 1, [100]))).toBe('at any price');
  });
});
