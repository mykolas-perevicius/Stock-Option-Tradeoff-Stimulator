// Position sizing, and profit for bought and sold positions.

/**
 * Split a budget into shares and whole option contracts.
 *
 * At least one contract is always modelled, so there is something to chart, but
 * `overBudget` says when the money doesn't cover it.
 */
export function sizePosition(investment, stockPrice, premium) {
  const affordable = premium > 0 ? Math.floor(investment / (premium * 100) + 1e-9) : 0;
  const contracts = Math.max(1, affordable);
  return {
    sharesOwned: stockPrice > 0 ? investment / stockPrice : 0,
    contracts,
    optionShares: contracts * 100,
    totalPremium: Math.round(contracts * premium * 10_000) / 100, // whole cents
    overBudget: affordable < 1,
  };
}

/**
 * The strike a freshly loaded quote starts with: $5 out of the money, or about
 * 5% for stocks where $5 would be a huge move or take a put below zero.
 */
export function defaultStrike(price, isCall) {
  const direction = isCall ? 1 : -1;
  if (price >= 50) return Math.round(price) + direction * 5;
  const step = price >= 10 ? 0.5 : price >= 1 ? 0.05 : 0.01;
  const strike = Math.round((price * (1 + direction * 0.05)) / step) * step;
  return Math.max(0.01, Math.round(strike * 100) / 100);
}

/** 1 when bought, -1 when sold. */
export const positionSign = (position) => (position === 'short' ? -1 : 1);

export function stockProfit(price, { entryPrice, sharesOwned, stockPosition }) {
  return positionSign(stockPosition) * sharesOwned * (price - entryPrice);
}

export function optionProfit(optionValue, { premium, optionShares, optionPosition }) {
  return positionSign(optionPosition) * optionShares * (optionValue - premium);
}
