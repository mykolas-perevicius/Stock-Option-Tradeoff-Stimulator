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

/** 1 when bought, -1 when sold. */
export const positionSign = (position) => (position === 'short' ? -1 : 1);

export function stockProfit(price, { entryPrice, sharesOwned, stockPosition }) {
  return positionSign(stockPosition) * sharesOwned * (price - entryPrice);
}

export function optionProfit(optionValue, { premium, optionShares, optionPosition }) {
  return positionSign(optionPosition) * optionShares * (optionValue - premium);
}
