import { describe, it, expect } from 'vitest';
import { buildReplay, finishedBars, startRange, startIndexFor, latestFullStart, median, scoreReplays } from './replay';
import { addDays } from './marketDate';

/** Weekday bars from a Monday, one per close. */
const weekdays = (closes, from = '2026-01-05') => {
  let date = from;
  return closes.map((close) => {
    while ([0, 6].includes(new Date(date).getUTCDay())) date = addDays(date, 1);
    const bar = { date: `${date}T00:00:00-05:00`, close };
    date = addDays(date, 1);
    return bar;
  });
};

// 31 closes that swing between 100 and 101, then a climb to 110.
const swing = Array.from({ length: 31 }, (_, i) => (i % 2 ? 101 : 100));
const climb = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110];
const bars = weekdays([...swing, ...climb]);
const START = 30; // Monday Feb 16, at $100

const setup = {
  currentPrice: 200, strikePrice: 204, daysToExpiry: 7, riskFreeRate: 0, investmentAmount: 10000,
  isCall: true, stockPosition: 'long', optionPosition: 'long',
};

describe('buildReplay', () => {
  const replay = buildReplay(bars, START, setup);

  it('measures volatility over the 30 days before the start', () => {
    // Thirty returns of ±ln(1.01) = ±0.00995033 average zero, so their variance
    // is 0.00995033² x 30/29. A year has 252 of them: 16.07%.
    expect(replay.volatility).toBeCloseTo(16.07, 2);
  });

  it('uses nothing from after the start (no hindsight)', () => {
    const crash = bars.map((bar, i) => (i > START ? { ...bar, close: 20 } : bar));
    const other = buildReplay(crash, START, setup);
    for (const key of ['volatility', 'strike', 'premium', 'expiry']) expect(other[key]).toBe(replay[key]);
    expect(other.size).toEqual(replay.size);
    expect(other.steps[0]).toEqual(replay.steps[0]);
  });

  it('keeps the strike as far from the price as in the setup', () => {
    expect(replay.strike).toBe(102); // 2% above $100, as 204 is above 200
  });

  it('prices the option, sizes it and settles it at intrinsic value', () => {
    // Black-Scholes by hand for S=100, K=102, 7 days, 16.066%, 0%: $0.2298.
    expect(replay.premium).toBe(0.23);
    // $10,000 / $23 = 434 contracts.
    expect(replay.size.contracts).toBe(434);
    const last = replay.steps.at(-1);
    expect(last.date).toBe('2026-02-23');
    expect(last.daysLeft).toBe(0);
    // Five trading days later the stock is at $105: $3.00 on 43,400 shares,
    // less $0.23 each, is $120,218. 100 shares of stock made $500.
    expect(last.price).toBe(105);
    expect(last.optionValue).toBe(3);
    expect(last.optionPL).toBeCloseTo(120218, 4);
    expect(last.stockPL).toBeCloseTo(500, 6);
  });

  it('starts at zero and has one step per trading day', () => {
    expect(replay.steps.map((s) => s.day)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(replay.steps[0].optionPL).toBe(0);
    expect(replay.steps[0].stockPL).toBe(0);
    expect(replay.complete).toBe(true);
  });

  it('moves an expiry on a weekend to the next trading day', () => {
    // Five days after Monday is a Saturday.
    const weekend = buildReplay(bars, START, { ...setup, daysToExpiry: 5 });
    expect(weekend.expiry).toBe('2026-02-23');
    // So a Friday start with one day left still has a day to play.
    const friday = buildReplay(bars, START + 4, { ...setup, daysToExpiry: 1 });
    expect(friday.steps.map((s) => s.date)).toEqual(['2026-02-20', '2026-02-23']);
  });

  it('stops with time left when the history ends before the expiry', () => {
    const long = buildReplay(bars, START, { ...setup, daysToExpiry: 90 });
    expect(long.complete).toBe(false);
    expect(long.steps).toHaveLength(11);
    expect(long.steps.at(-1).daysLeft).toBe(76); // Mar 2 to May 17
    expect(long.steps.at(-1).optionValue).toBeGreaterThan(8); // above the $8 it is in the money
  });

  it('reverses for sold positions', () => {
    const sold = buildReplay(bars, START, { ...setup, stockPosition: 'short', optionPosition: 'short' });
    expect(sold.steps.at(-1).optionPL).toBeCloseTo(-120218, 4);
    expect(sold.steps.at(-1).stockPL).toBeCloseTo(-500, 6);
  });

  it('survives prices that never moved', () => {
    const flat = buildReplay(weekdays(Array(40).fill(50)), START, setup);
    expect(flat.volatility).toBe(0);
    expect(flat.steps.every((s) => Number.isFinite(s.optionPL) && Number.isFinite(s.stockPL))).toBe(true);
  });
});

describe('scoreReplays', () => {
  // $50 for 45 days, then one jump to $51. A price that never moved makes the
  // at-the-money call worth the $0.01 minimum: $10,000 buys 10,000 contracts.
  const jump = weekdays([...Array(45).fill(50), 51]);
  const atTheMoney = { ...setup, strikePrice: 200 };
  const counts = (score, side) => Object.fromEntries(score.groups.filter((g) => g[side]).map((g) => [g.label, g[side]]));

  it('counts every start whose option expires in time', () => {
    // Starts 30 to 40 end 5 trading days later, at days 35 to 45. Only the last
    // one sees the jump: (1 - 0.01) x 1,000,000 against 200 shares x $1.
    const score = scoreReplays(jump, atTheMoney);
    expect(score.count).toBe(11);
    expect(score.optionWins).toBe(1);
    expect(score.option.median).toBeCloseTo(-10000, 6);
    expect(score.stock.median).toBe(0);
    expect(score.option.worst.optionPL).toBeCloseTo(-10000, 6);
    expect(score.stock.worst.stockPL).toBe(0);
    expect(counts(score, 'option')).toEqual({ 'Made over 100%': 1, 'Lost 50 to 100%': 10 });
    expect(counts(score, 'stock')).toEqual({ 'Within 5%': 11 });
    // Feb 16 to Mar 9 is 21 days, which holds three separate weeks.
    expect(score.firstStart).toBe('2026-02-16');
    expect(score.separate).toBe(3);
  });

  it('turns around for sold positions', () => {
    const score = scoreReplays(jump, { ...atTheMoney, optionPosition: 'short' });
    expect(score.optionWins).toBe(10);
    expect(score.option.worst.optionPL).toBeCloseTo(-990000, 4);
    expect(score.option.worst.startDate).toBe('2026-03-02');
    expect(counts(score, 'option')['Lost over 100%']).toBe(1);
  });

  it('agrees with following each start day by day', () => {
    const score = scoreReplays(bars, setup);
    const ends = [30, 31, 32, 33, 34, 35].map((start) => buildReplay(bars, start, setup).steps.at(-1));
    expect(score.count).toBe(6);
    expect(score.optionWins).toBe(ends.filter((end) => end.optionPL > end.stockPL).length);
    expect(score.option.worst.optionPL).toBe(Math.min(...ends.map((end) => end.optionPL)));
    expect(score.stock.worst.stockPL).toBe(Math.min(...ends.map((end) => end.stockPL)));
  });

  it('is empty when no option would have expired yet', () => {
    expect(scoreReplays(bars, { ...setup, daysToExpiry: 90 })).toBeNull();
    expect(scoreReplays(bars.slice(0, 20), setup)).toBeNull();
  });

  it('takes the middle of an even count', () => {
    expect(median([10, 1, 3, 2])).toBe(2.5);
    expect(median([5, 1, 3])).toBe(3);
  });
});

describe('choosing a start', () => {
  it('needs 30 days before it and one after', () => {
    expect(startRange(bars)).toEqual({ first: 30, last: 39 });
    expect(startRange(bars.slice(0, 32))).toEqual({ first: 30, last: 30 });
    expect(startRange(bars.slice(0, 31))).toBeNull();
    expect(startRange([])).toBeNull();
  });

  it('snaps to the next trading day and stays in range', () => {
    expect(startIndexFor(bars, '2026-02-17')).toBe(31);
    expect(startIndexFor(bars, '2026-02-21')).toBe(35); // a Saturday
    expect(startIndexFor(bars, '2020-01-01')).toBe(30);
    expect(startIndexFor(bars, '2030-01-01')).toBe(39);
  });

  it('finds the latest start that still reaches the expiry', () => {
    // The history ends on Monday Mar 2, seven days after Feb 23.
    expect(latestFullStart(bars, 7)).toBe(35);
    expect(buildReplay(bars, 35, setup).complete).toBe(true);
    expect(buildReplay(bars, 36, setup).complete).toBe(false);
    expect(latestFullStart(bars, 300)).toBe(30);
  });

  it("leaves out today's unfinished bar and damaged ones", () => {
    const messy = [...bars, { date: '2026-03-03T00:00:00-05:00', close: 111 }, { date: null, close: 1 }, { date: '2026-02-01', close: null }];
    expect(finishedBars(messy, '2026-03-03')).toHaveLength(bars.length);
  });
});
