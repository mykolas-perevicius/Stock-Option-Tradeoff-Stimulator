import { describe, it, expect } from 'vitest';
import {
  calculateStats,
  generateChartData,
  generateDistributionData,
  expectedValues,
  formatCurrency,
  formatPercent,
  formatPrice,
  expectedMoveToIV,
  ivToExpectedMove,
} from './statistics';
import { optionPrice } from './blackScholes';
import { probAbove, probBelow } from './probability';
import { sizePosition } from './position';

describe('formatCurrency', () => {
  it('shows + sign for positive', () => {
    expect(formatCurrency(1500)).toBe('+$1,500');
  });

  it('shows - sign for negative', () => {
    expect(formatCurrency(-2300)).toBe('-$2,300');
  });

  it('omits the plus when requested, but never the minus (regression: chart axes)', () => {
    expect(formatCurrency(1500, false)).toBe('$1,500');
    expect(formatCurrency(-1500, false)).toBe('-$1,500');
  });
});

describe('formatPercent', () => {
  it('formats with default 1 decimal', () => {
    expect(formatPercent(12.345)).toBe('12.3%');
    expect(formatPercent(-0.04)).toBe('0.0%'); // not -0.0%
  });

  it('respects decimals override', () => {
    expect(formatPercent(12.345, 2)).toBe('12.35%');
  });
});

describe('formatPrice', () => {
  it('shows two decimals', () => {
    expect(formatPrice(100)).toBe('$100.00');
    expect(formatPrice(1234.5)).toBe('$1,234.50');
    expect(formatPrice(-0.05)).toBe('-$0.05');
    expect(formatPrice(-0.001)).toBe('$0.00');
  });
});

describe('expectedMoveToIV / ivToExpectedMove are inverses', () => {
  it('round-trips', () => {
    const T = 30 / 365;
    const iv = 25;
    const em = ivToExpectedMove(iv, T);
    expect(Math.abs(expectedMoveToIV(em, T) - iv)).toBeLessThan(1e-9);
  });

  it('returns 0 IV at T=0', () => {
    expect(expectedMoveToIV(5, 0)).toBe(0);
  });
});

describe('calculateStats', () => {
  // Build a tiny chartData fixture covering a few price points with
  // probabilities summing to 100%. The relevant fields here are
  // stockPL/optionPL/probability — the stat function aggregates.
  const chartData = [
    { price: 80, stockPL: -2000, optionPL: -500, probability: 20 },
    { price: 100, stockPL: 0, optionPL: -500, probability: 50 },
    { price: 120, stockPL: 2000, optionPL: 1500, probability: 30 },
  ];

  const baseParams = {
    currentPrice: 100,
    strikePrice: 100,
    premium: 5,
    investmentAmount: 10000,
    sharesOwned: 100,
    optionShares: 1000,
    totalPremiumPaid: 5000,
    T: 30 / 365,
    r: 0.05,
    sigma: 0.25,
    isCall: true,
    stockPosition: 'long',
    optionPosition: 'long',
  };

  it('uses K + premium for call breakeven', () => {
    const stats = calculateStats(chartData, { ...baseParams, isCall: true });
    expect(stats.breakeven).toBe(105);
  });

  it('uses K - premium for put breakeven (regression test)', () => {
    // Bug: hardcoded K + premium gave 105 for puts when correct is 95.
    const stats = calculateStats(chartData, { ...baseParams, isCall: false });
    expect(stats.breakeven).toBe(95);
  });

  it('long stock max loss = -investmentAmount', () => {
    const stats = calculateStats(chartData, { ...baseParams, stockPosition: 'long' });
    expect(stats.stockMaxLoss).toBe(-10000);
  });

  it('short stock max loss is null (unlimited)', () => {
    const stats = calculateStats(chartData, { ...baseParams, stockPosition: 'short' });
    expect(stats.stockMaxLoss).toBeNull();
  });

  it('long option max loss = -totalPremiumPaid', () => {
    const stats = calculateStats(chartData, { ...baseParams, optionPosition: 'long' });
    expect(stats.optionMaxLoss).toBe(-5000);
  });

  it('short call max loss is null (unlimited)', () => {
    const stats = calculateStats(chartData, {
      ...baseParams,
      isCall: true,
      optionPosition: 'short',
    });
    expect(stats.optionMaxLoss).toBeNull();
  });

  it('short put max loss is bounded', () => {
    const stats = calculateStats(chartData, {
      ...baseParams,
      isCall: false,
      optionPosition: 'short',
    });
    // -(strike * optionShares) + totalPremiumPaid = -(100*1000) + 5000 = -95000
    expect(stats.optionMaxLoss).toBe(-95000);
  });

  it('crossover is null for puts', () => {
    const stats = calculateStats(chartData, { ...baseParams, isCall: false });
    expect(stats.crossoverPrice).toBeNull();
  });
});

describe('statistics over the full distribution', () => {
  // The simulator's opening screen: $175 stock, 30 days, 28% IV, 5% rate, $10k.
  const setup = (overrides = {}) => {
    const p = {
      currentPrice: 175, strikePrice: 180, T: 30 / 365, r: 0.05, sigma: 0.28,
      isCall: true, stockPosition: 'long', optionPosition: 'long', investmentAmount: 10000,
      ...overrides,
    };
    p.premium = optionPrice(p.currentPrice, p.strikePrice, p.T, p.r, p.sigma, p.isCall);
    const { sharesOwned, optionShares, totalPremium } = sizePosition(p.investmentAmount, p.currentPrice, p.premium);
    return { ...p, sharesOwned, optionShares, totalPremiumPaid: totalPremium };
  };
  const statsFor = (p) => calculateStats(generateDistributionData(p), p);

  it('covers the whole distribution', () => {
    const total = generateDistributionData(setup()).reduce((sum, d) => sum + d.probability, 0);
    expect(total).toBeCloseTo(100, 3);
  });

  it('win rates agree with the closed-form probabilities', () => {
    const call = setup();
    const callStats = statsFor(call);
    expect(Math.abs(callStats.optionProfitProb - 100 * probAbove(call.strikePrice + call.premium, 175, call.T, 0.05, 0.28))).toBeLessThan(1.5);
    expect(Math.abs(callStats.stockWinProb - 100 * probAbove(175, 175, call.T, 0.05, 0.28))).toBeLessThan(1.5);
    expect(callStats.stockWinProb + callStats.stockLossProb).toBe(100);

    const put = setup({ isCall: false, strikePrice: 170 });
    const breakeven = put.strikePrice - put.premium;
    expect(Math.abs(statsFor(put).optionProfitProb - 100 * probBelow(breakeven, 175, put.T, 0.05, 0.28))).toBeLessThan(1.5);
  });

  it('expected values match risk-neutral pricing', () => {
    // A fairly priced position earns the risk-free rate, here about 0.41%.
    const p = setup();
    const growth = Math.exp(p.r * p.T) - 1;
    const stats = statsFor(p);
    expect(Math.abs(stats.stockEV - p.investmentAmount * growth)).toBeLessThan(5);
    expect(Math.abs(stats.optionEV - p.totalPremiumPaid * growth)).toBeLessThan(25);
  });

  it('stays accurate at extreme volatility', () => {
    const p = setup({ sigma: 3, T: 1 });
    const stats = statsFor(p);
    expect(Math.abs(stats.stockWinProb - 100 * probAbove(175, 175, 1, 0.05, 3))).toBeLessThan(1.5);
  });

  it('expected values do not drift at 300% volatility (regression)', () => {
    // A fair price earns the risk-free rate at any volatility: nothing at 0%,
    // and 10,000 x (e^0.05 - 1) = 512.71 on $10,000 for a year at 5%.
    // The old ±5σ sum gave -$227 and $274.
    expect(statsFor(setup({ sigma: 3, T: 1, r: 0 })).stockEV).toBe(0);
    expect(statsFor(setup({ sigma: 3, T: 1, r: 0 })).optionEV).toBeCloseTo(0, 0);
    const p = setup({ sigma: 3, T: 1 });
    expect(statsFor(p).stockEV).toBe(513);
    expect(Math.abs(statsFor(p).optionEV - p.totalPremiumPaid * 0.0512711)).toBeLessThan(1);
  });

  it('average wins and losses add up to the expected value at any volatility', () => {
    for (const [sigma, T] of [[0.28, 30 / 365], [3, 1], [5, 2]]) {
      const p = setup({ sigma, T });
      const points = generateDistributionData(p);
      const sum = (key) => points.reduce((total, d) => total + d[key] * d.probability / 100, 0);
      const exact = expectedValues(p);
      // Within 0.1% of the money invested.
      expect(Math.abs(sum('stockPL') - exact.stockEV)).toBeLessThan(10);
      expect(Math.abs(sum('optionPL') - exact.optionEV)).toBeLessThan(10);
    }
  });

  it('value at risk matches the 5% and 1% worst prices', () => {
    // Worst 5% of prices: 175 x exp((0.05 - 0.28²/2)T - 1.644854 x 0.28√T),
    // with T = 30/365, is 175 x 0.87709, a loss of $1,229 on $10,000.
    // For the worst 1%, 2.326348 gives 175 x 0.83039, a loss of $1,696.
    // The grid is 0.02σ wide, worth about $15 here.
    const long = statsFor(setup());
    expect(Math.abs(long.stockVaR95 - -1229)).toBeLessThan(15);
    expect(Math.abs(long.stockVaR99 - -1696)).toBeLessThan(15);
    // Being short loses when the price rises: 175 x 1.14216 at the top 5%.
    const short = statsFor(setup({ stockPosition: 'short' }));
    expect(Math.abs(short.stockVaR95 - -1422)).toBeLessThan(15);
    // The bought call ends worthless far more than 5% of the time.
    expect(long.optionVaR95).toBe(long.optionMaxLoss);
  });

  it('documents why a zoomed chart range must not be used (regression)', () => {
    // The auto-focused chart shows about $170-$189, which holds under half of
    // the probability. The panel used to report a 33% stock win rate from it.
    const p = setup();
    const visible = calculateStats(generateChartData({ ...p, minPrice: 169.75, maxPrice: 189 }), p);
    expect(visible.stockWinProb + visible.stockLossProb).toBeLessThan(60);
  });

  it('short positions mirror long ones', () => {
    const long = statsFor(setup());
    const short = statsFor(setup({ stockPosition: 'short', optionPosition: 'short' }));
    expect(short.stockEV).toBe(-long.stockEV);
    expect(short.optionEV).toBe(-long.optionEV);
    expect(short.optionProfitProb).toBe(long.optionLossProb);
  });

  it('has no infinite ratio when the losses round to nothing (regression)', () => {
    // At 500% volatility for ten years a $0.01 stock almost surely ends near
    // zero and a $1 put just pays back its $1. The value at risk is then zero.
    const p = setup({ currentPrice: 0.01, strikePrice: 0.01, T: 10, r: 0, sigma: 5, investmentAmount: 1, isCall: false });
    const stats = statsFor({ ...p, premium: 0.01, optionShares: 100, totalPremiumPaid: 1 });
    expect(stats.optionVaR95).toBe(0);
    expect(stats.optionSharpe).toBe(0);
  });

  it('put return targets sit below the strike (regression: used the call formula)', () => {
    const p = setup({ isCall: false, strikePrice: 170 });
    const stats = statsFor(p);
    expect(stats.optionPrice100Return).toBeLessThan(stats.breakeven);
    expect(stats.probOption100).toBeLessThan(stats.optionProfitProb);
    expect(stats.probOption100).toBeLessThan(stats.probOption50);
  });
});
