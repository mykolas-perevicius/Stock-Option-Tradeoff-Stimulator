import { describe, it, expect } from 'vitest';
import { defaultStrike, sizePosition, stockProfit, optionProfit } from './position';

describe('sizePosition', () => {
  it('buys as many whole contracts as the money covers', () => {
    // $10,000 / ($3.79 x 100) = 26.4, so 26 contracts for $9,854.
    const p = sizePosition(10000, 175, 3.79);
    expect(p.contracts).toBe(26);
    expect(p.optionShares).toBe(2600);
    expect(p.totalPremium).toBeCloseTo(9854, 6);
    expect(p.sharesOwned).toBeCloseTo(57.142857, 5);
    expect(p.overBudget).toBe(false);
  });

  it('says when one contract costs more than the money (regression: looked affordable)', () => {
    const p = sizePosition(100, 175, 3.79);
    expect(p.contracts).toBe(1);
    expect(p.totalPremium).toBeCloseTo(379, 6);
    expect(p.overBudget).toBe(true);
  });

  it('is not thrown off by rounding when the money is exactly enough', () => {
    // 3 x 0.07 x 100 is 21.000000000000004 and 0.07 x 100 is 7.000000000000001.
    expect(sizePosition(379, 175, 3.79).overBudget).toBe(false);
    expect(sizePosition(100, 175, 1.1).totalPremium).toBe(110); // not 110.00000000000001
    expect(sizePosition(3 * 0.07 * 100, 10, 0.07).contracts).toBe(3);
  });
});

describe('defaultStrike', () => {
  it('is $5 away for ordinary prices', () => {
    expect(defaultStrike(175.4, true)).toBe(180);
    expect(defaultStrike(175.4, false)).toBe(170);
  });

  it('stays close to a cheap stock and above zero (regression: a $3 put got -$2)', () => {
    expect(defaultStrike(3, false)).toBe(2.85);
    expect(defaultStrike(3, true)).toBe(3.15);
    expect(defaultStrike(20, true)).toBe(21);
    expect(defaultStrike(0.01, false)).toBe(0.01);
  });
});

describe('profit', () => {
  it('is mirrored between bought and sold', () => {
    // 100 shares up $10 is $1,000. An option from $4 to $7 on 200 shares is $600.
    const stock = { entryPrice: 50, sharesOwned: 100 };
    expect(stockProfit(60, { ...stock, stockPosition: 'long' })).toBe(1000);
    expect(stockProfit(60, { ...stock, stockPosition: 'short' })).toBe(-1000);
    const option = { premium: 4, optionShares: 200 };
    expect(optionProfit(7, { ...option, optionPosition: 'long' })).toBe(600);
    expect(optionProfit(7, { ...option, optionPosition: 'short' })).toBe(-600);
    // A sold option that expires worthless keeps the whole premium.
    expect(optionProfit(0, { ...option, optionPosition: 'short' })).toBe(800);
  });
});
