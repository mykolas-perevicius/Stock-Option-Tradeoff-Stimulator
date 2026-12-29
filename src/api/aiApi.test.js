import { describe, it, expect } from 'vitest';
import { getFallbackInterpretation } from './aiApi';

const base = {
  isCall: true, strikePrice: 180, currentPrice: 175, breakeven: 183.79, daysToExpiry: 30,
  premium: 3.79, impliedVol: 28, stockPosition: 'long', optionPosition: 'long',
  stats: { optionProfitProb: 27, stockWinProb: 51, optionMaxLoss: -9854 },
};

describe('the built-in explanation', () => {
  it('says a bought option can only lose the premium', () => {
    expect(getFallbackInterpretation(base)).toMatch(/only lose the premium/);
  });

  it('never promises a seller limited risk (regression)', () => {
    const call = getFallbackInterpretation({
      ...base, optionPosition: 'short', stats: { ...base.stats, optionMaxLoss: null },
    });
    expect(call).not.toMatch(/limited risk|only lose|you pay/i);
    expect(call).toMatch(/no limit/);
    expect(call).toMatch(/stay below \$183\.79/);

    const put = getFallbackInterpretation({
      ...base, isCall: false, breakeven: 176.21, optionPosition: 'short', stats: { ...base.stats, optionMaxLoss: -458146 },
    });
    expect(put).not.toMatch(/limited risk|only lose|you pay/i);
    expect(put).toMatch(/\$458,146/);
    expect(put).toMatch(/stay above \$176\.21/);
  });

  it('names the stock side being compared', () => {
    expect(getFallbackInterpretation({ ...base, stockPosition: 'short' })).toMatch(/Shorting the stock/);
  });
});
