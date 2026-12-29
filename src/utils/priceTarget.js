import { optionPrice } from './blackScholes';
import { stockProfit, optionProfit } from './position';
import { formatPrice } from './statistics';

/**
 * Price target: what both sides make if the stock is at a price on a day.
 *
 * Before expiry the option's value is an estimate: Black-Scholes for the days
 * still left, at the volatility the setup was priced with.
 */

/**
 * The stock prices at which `gain` is above zero, as ranges from low to high.
 * `to` is Infinity, or `from` zero, when the range has no end on that side.
 * @param {(price: number) => number} gain - Continuous in the price
 * @param {number[]} around - Prices that matter; the search spans far past them
 */
export function pricesWhere(gain, around) {
  const low = Math.min(...around) / 1000;
  const high = Math.max(...around) * 1000;
  const steps = 2000;
  const grid = Array.from({ length: steps + 1 }, (_, i) => low * (high / low) ** (i / steps));
  const points = [...grid, ...around].sort((a, b) => a - b);

  const crossing = (a, b) => {
    const risesInto = gain(b) > 0;
    for (let i = 0; i < 60; i++) {
      const middle = (a + b) / 2;
      if ((gain(middle) > 0) === risesInto) b = middle;
      else a = middle;
    }
    return b;
  };

  const ranges = [];
  let from = gain(points[0]) > 0 ? 0 : null;
  for (let i = 1; i < points.length; i++) {
    const inside = gain(points[i]) > 0;
    if (inside && from === null) from = crossing(points[i - 1], points[i]);
    if (!inside && from !== null) {
      ranges.push({ from, to: crossing(points[i - 1], points[i]) });
      from = null;
    }
  }
  if (from !== null) ranges.push({ from, to: Infinity });
  return ranges;
}

/** 'above $184.62 or below $2.56' */
export function describeRanges(ranges) {
  const shown = ranges.filter(({ to }) => to >= 0.01); // nothing below one cent
  if (shown.length === 0) return 'at no price';
  return shown.map(({ from, to }) => {
    if (from === 0 && to === Infinity) return 'at any price';
    if (to === Infinity) return `above ${formatPrice(from)}`;
    if (from === 0) return `below ${formatPrice(to)}`;
    return `between ${formatPrice(from)} and ${formatPrice(to)}`;
  }).reverse().join(' or ');
}

/**
 * @param {object} setup - currentPrice, strikePrice, daysToExpiry, impliedVol (%),
 *   riskFreeRate (%), premium, investmentAmount, isCall, stockPosition,
 *   optionPosition, sharesOwned, optionShares, totalPremium
 * @param {number} days - Days from now, at most daysToExpiry
 * @returns {(price: number) => object} Value and profit of both sides at a price that day
 */
export function outcomeOn(setup, days) {
  const years = Math.max(0, setup.daysToExpiry - days) / 365;
  return (price) => {
    const optionValue = optionPrice(
      price, setup.strikePrice, years, setup.riskFreeRate / 100, setup.impliedVol / 100, setup.isCall,
    );
    return {
      price,
      optionValue,
      optionPL: optionProfit(optionValue, setup),
      stockPL: stockProfit(price, { ...setup, entryPrice: setup.currentPrice }),
    };
  };
}

/** Where on that day the option makes money, and where it beats the stock. */
export function targetRanges(setup, days) {
  const at = outcomeOn(setup, days);
  const around = [setup.currentPrice, setup.strikePrice];
  return {
    profits: pricesWhere((price) => at(price).optionPL, around),
    beatsStock: pricesWhere((price) => at(price).optionPL - at(price).stockPL, around),
  };
}
