// Statistics calculations for risk/reward analysis
import { calculateVaR, calculateExpectedShortfall, priceForReturn, probAbove, probBelow, findCrossoverPrice, stockProbability, priceAtSigma } from './probability';
import { normalPDF, intrinsicValue, optionPrice } from './blackScholes';

/**
 * Expected profit of each position at expiration, in closed form.
 *
 * On average the stock ends at its forward price, and the option at its
 * Black-Scholes value grown to expiration. Adding up a price grid instead cuts
 * off the far right tail, where much of the average sits at high volatility.
 */
export function expectedValues({
  currentPrice, strikePrice, T, r, sigma, sharesOwned, optionShares, totalPremiumPaid,
  isCall = true, stockPosition = 'long', optionPosition = 'long',
}) {
  const growth = Math.exp(r * T);
  const payoff = growth * optionPrice(currentPrice, strikePrice, T, r, sigma, isCall);
  const stock = sharesOwned * currentPrice * (growth - 1);
  const option = optionShares * payoff - totalPremiumPaid;
  return {
    stockEV: stockPosition === 'long' ? stock : -stock,
    optionEV: optionPosition === 'long' ? option : -option,
  };
}

/**
 * Calculate comprehensive statistics for stock vs options comparison
 * @param {Array} chartData - Array of price points with stockPL, optionPL, probability.
 *   Must cover the whole distribution (see generateDistributionData), not a
 *   zoomed-in chart range, or every probability and expected value is cut short.
 * @param {object} params - Calculation parameters
 */
export function calculateStats(chartData, params) {
  const {
    currentPrice,
    strikePrice,
    premium,
    investmentAmount,
    sharesOwned,
    optionShares,
    totalPremiumPaid,
    T,
    r,
    sigma,
    isCall = true,
    stockPosition = 'long',
    optionPosition = 'long',
  } = params;

  const { stockEV, optionEV } = expectedValues(params);
  let stockLossProb = 0;
  let optionLossProb = 0;
  let stockWinSum = 0;
  let stockLossSum = 0;
  let optionWinSum = 0;
  let optionLossSum = 0;
  let stockWinProb = 0;
  let optionProfitProb = 0;

  const stockPLData = [];
  const optionPLData = [];

  chartData.forEach((p) => {
    const prob = p.probability / 100;

    stockPLData.push({ pl: p.stockPL, probability: prob });
    optionPLData.push({ pl: p.optionPL, probability: prob });

    if (p.stockPL < 0) {
      stockLossProb += prob;
      stockLossSum += p.stockPL * prob;
    } else {
      stockWinProb += prob;
      stockWinSum += p.stockPL * prob;
    }

    if (p.optionPL < 0) {
      optionLossProb += prob;
      optionLossSum += p.optionPL * prob;
    } else {
      optionProfitProb += prob;
      optionWinSum += p.optionPL * prob;
    }
  });

  // Calculate VaR and Expected Shortfall
  const stockVaR95 = calculateVaR(stockPLData, 0.95);
  const stockVaR99 = calculateVaR(stockPLData, 0.99);
  const optionVaR95 = calculateVaR(optionPLData, 0.95);
  const optionVaR99 = calculateVaR(optionPLData, 0.99);

  const stockES95 = calculateExpectedShortfall(stockPLData, 0.95);
  const optionES95 = calculateExpectedShortfall(optionPLData, 0.95);

  // Calculate return price targets. Breakeven differs by option type:
  // call needs price ≥ K+premium; put needs price ≤ K-premium. Hard-coding
  // the call form was making the put-side stats display the wrong target.
  const breakeven = isCall ? strikePrice + premium : strikePrice - premium;

  const stockPrice50Return = priceForReturn(currentPrice, investmentAmount, 0.5, true);
  const stockPrice100Return = priceForReturn(currentPrice, investmentAmount, 1.0, true);
  const stockPrice200Return = priceForReturn(currentPrice, investmentAmount, 2.0, true);

  const optionPrice50Return = priceForReturn(currentPrice, investmentAmount, 0.5, false, strikePrice, premium, Math.floor(optionShares / 100), isCall);
  const optionPrice100Return = priceForReturn(currentPrice, investmentAmount, 1.0, false, strikePrice, premium, Math.floor(optionShares / 100), isCall);
  const optionPrice200Return = priceForReturn(currentPrice, investmentAmount, 2.0, false, strikePrice, premium, Math.floor(optionShares / 100), isCall);

  // Calculate probabilities of reaching return targets
  const probStock50 = probAbove(stockPrice50Return, currentPrice, T, r, sigma) * 100;
  const probStock100 = probAbove(stockPrice100Return, currentPrice, T, r, sigma) * 100;
  const probReachesOptionTarget = isCall ? probAbove : probBelow;
  const probOption50 = probReachesOptionTarget(optionPrice50Return, currentPrice, T, r, sigma) * 100;
  const probOption100 = probReachesOptionTarget(optionPrice100Return, currentPrice, T, r, sigma) * 100;

  // Find crossover price (only meaningful for long-call vs long-stock —
  // helper returns null for puts and short positions).
  const crossoverPrice = findCrossoverPrice(
    currentPrice, strikePrice, premium, sharesOwned, optionShares,
    isCall, stockPosition, optionPosition
  );

  // Maximum losses - depend on position direction
  let stockMaxLoss, optionMaxLoss;

  if (stockPosition === 'long') {
    stockMaxLoss = -investmentAmount; // Long stock: max loss if stock goes to 0
  } else {
    stockMaxLoss = null; // Short stock: UNLIMITED loss (stock can rise indefinitely)
  }

  if (optionPosition === 'long') {
    optionMaxLoss = -totalPremiumPaid; // Long option: max loss is premium paid
  } else {
    // Short option: depends on call vs put
    if (isCall) {
      optionMaxLoss = null; // Short call: UNLIMITED loss (stock can rise indefinitely)
    } else {
      // Short put: max loss = (strike price × shares) - premium received
      // Worst case: stock goes to $0, you buy at strike
      optionMaxLoss = -(strikePrice * optionShares) + totalPremiumPaid;
    }
  }

  return {
    // Expected Values
    stockEV: Math.round(stockEV),
    optionEV: Math.round(optionEV),
    evDifference: Math.round(optionEV - stockEV),

    // Win/Loss Probabilities
    stockLossProb: Math.round(stockLossProb * 100),
    stockWinProb: Math.round(stockWinProb * 100),
    optionLossProb: Math.round(optionLossProb * 100),
    optionProfitProb: Math.round(optionProfitProb * 100),

    // Average Win/Loss
    stockAvgWin: stockWinProb > 0 ? Math.round(stockWinSum / stockWinProb) : 0,
    stockAvgLoss: stockLossProb > 0 ? Math.round(stockLossSum / stockLossProb) : 0,
    optionAvgWin: optionProfitProb > 0 ? Math.round(optionWinSum / optionProfitProb) : 0,
    optionAvgLoss: optionLossProb > 0 ? Math.round(optionLossSum / optionLossProb) : 0,

    // Maximum Losses (null = unlimited)
    stockMaxLoss: stockMaxLoss === null ? null : Math.round(stockMaxLoss),
    optionMaxLoss: optionMaxLoss === null ? null : Math.round(optionMaxLoss),

    // Value at Risk
    stockVaR95: Math.round(stockVaR95),
    stockVaR99: Math.round(stockVaR99),
    optionVaR95: Math.round(optionVaR95),
    optionVaR99: Math.round(optionVaR99),

    // Expected Shortfall
    stockES95: Math.round(stockES95),
    optionES95: Math.round(optionES95),

    // Key Price Levels
    breakeven: Math.round(breakeven * 100) / 100,
    crossoverPrice: crossoverPrice ? Math.round(crossoverPrice * 100) / 100 : null,

    // Return Targets - Stock
    stockPrice50Return: Math.round(stockPrice50Return * 100) / 100,
    stockPrice100Return: Math.round(stockPrice100Return * 100) / 100,
    stockPrice200Return: Math.round(stockPrice200Return * 100) / 100,
    probStock50: Math.round(probStock50 * 10) / 10,
    probStock100: Math.round(probStock100 * 10) / 10,

    // Return Targets - Options
    optionPrice50Return: Math.round(optionPrice50Return * 100) / 100,
    optionPrice100Return: Math.round(optionPrice100Return * 100) / 100,
    optionPrice200Return: Math.round(optionPrice200Return * 100) / 100,
    probOption50: Math.round(probOption50 * 10) / 10,
    probOption100: Math.round(probOption100 * 10) / 10,

    // Risk-adjusted metrics - Basic Sharpe (EV / VaR)
    stockSharpe: stockLossProb > 0 && stockVaR95 !== 0 ? Math.round((stockEV / Math.abs(stockVaR95)) * 100) / 100 : 0,
    optionSharpe: optionLossProb > 0 && optionVaR95 !== 0 ? Math.round((optionEV / Math.abs(optionVaR95)) * 100) / 100 : 0,

    // Sortino Ratio (EV / Downside Deviation) - only considers negative returns
    stockSortino: stockLossProb > 0 && stockLossSum < 0
      ? Math.round((stockEV / Math.abs(stockLossSum / stockLossProb)) * 100) / 100
      : stockEV > 0 ? 999 : 0, // Infinite if no downside
    optionSortino: optionLossProb > 0 && optionLossSum < 0
      ? Math.round((optionEV / Math.abs(optionLossSum / optionLossProb)) * 100) / 100
      : optionEV > 0 ? 999 : 0,

    // Kelly Criterion: f* = (p*b - q) / b where p=win prob, q=loss prob, b=win/loss ratio
    // Tells optimal fraction of capital to risk
    stockKelly: calculateKelly(stockWinProb, stockLossProb, stockWinSum, stockLossSum),
    optionKelly: calculateKelly(optionProfitProb, optionLossProb, optionWinSum, optionLossSum),

    // Omega Ratio: Sum of probability-weighted gains / Sum of probability-weighted losses
    stockOmega: stockLossSum < 0 ? Math.round((stockWinSum / Math.abs(stockLossSum)) * 100) / 100 : 999,
    optionOmega: optionLossSum < 0 ? Math.round((optionWinSum / Math.abs(optionLossSum)) * 100) / 100 : 999,

    // Risk/Reward Ratio: Avg Win / Avg Loss (absolute)
    stockRiskReward: stockLossProb > 0 && stockWinProb > 0 && stockLossSum < 0
      ? Math.round(Math.abs((stockWinSum / stockWinProb) / (stockLossSum / stockLossProb)) * 100) / 100
      : 0,
    optionRiskReward: optionLossProb > 0 && optionProfitProb > 0 && optionLossSum < 0
      ? Math.round(Math.abs((optionWinSum / optionProfitProb) / (optionLossSum / optionLossProb)) * 100) / 100
      : 0,

    // Calmar-like Ratio: EV / Max Loss (return vs worst case)
    stockCalmar: stockMaxLoss !== null && stockMaxLoss < 0
      ? Math.round((stockEV / Math.abs(stockMaxLoss)) * 100) / 100
      : 0,
    optionCalmar: optionMaxLoss !== null && optionMaxLoss < 0
      ? Math.round((optionEV / Math.abs(optionMaxLoss)) * 100) / 100
      : 0,
  };
}

/**
 * Calculate Kelly Criterion for optimal position sizing
 * f* = (p*b - q) / b
 * p = probability of win, q = probability of loss, b = win/loss ratio
 */
function calculateKelly(winProb, lossProb, winSum, lossSum) {
  if (lossProb <= 0 || winProb <= 0 || lossSum >= 0 || winSum <= 0) return 0;

  const p = winProb;
  const q = lossProb;
  const avgWin = winSum / winProb;
  const avgLoss = Math.abs(lossSum / lossProb);
  const b = avgWin / avgLoss; // Win/loss ratio

  const kelly = (p * b - q) / b;

  // Kelly can be negative (don't bet) or very high (leverage)
  // Clamp to reasonable range: -100% to +100%
  return Math.round(Math.max(-1, Math.min(1, kelly)) * 100);
}

/**
 * Generate chart data points for P&L visualization
 */
export function generateChartData(params) {
  const {
    currentPrice,
    strikePrice,
    minPrice,
    maxPrice,
    T,
    r,
    sigma,
    sharesOwned,
    optionShares,
    totalPremiumPaid,
    isCall = true,
    steps = 100,
  } = params;

  const priceStep = (maxPrice - minPrice) / steps;
  const points = [];

  for (let i = 0; i <= steps; i++) {
    const price = minPrice + i * priceStep;

    // Stock P&L - linear
    const stockPL = sharesOwned * (price - currentPrice);

    // Option P&L - nonlinear
    let optionIntrinsic;
    if (isCall) {
      optionIntrinsic = Math.max(0, price - strikePrice) * optionShares;
    } else {
      optionIntrinsic = Math.max(0, strikePrice - price) * optionShares;
    }
    const optionPL = optionIntrinsic - totalPremiumPaid;

    const prob = stockProbability(price, currentPrice, T, r, sigma) * priceStep;

    points.push({
      price: Math.round(price * 100) / 100,
      probability: Math.round(prob * 10000) / 100,
      stockPL: Math.round(stockPL),
      optionPL: Math.round(optionPL),
    });
  }

  return points;
}

/**
 * Generate P&L points covering the whole price distribution, for use with
 * calculateStats. Unlike generateChartData this ignores the visible chart
 * range, so zooming the chart can't change the win rate, expected value or VaR.
 * Points are evenly spaced in σ, which stays accurate at very high volatility.
 */
export function generateDistributionData(params) {
  const {
    currentPrice,
    strikePrice,
    T,
    r,
    sigma,
    sharesOwned,
    optionShares,
    totalPremiumPaid,
    isCall = true,
    stockPosition = 'long',
    optionPosition = 'long',
  } = params;

  // ±5σ holds all the probability. Dollar averages are weighted by price too,
  // which moves their centre up by σ√T, so the top end moves up with it.
  const minZ = -5;
  const maxZ = 5 + sigma * Math.sqrt(T);
  const steps = Math.ceil((maxZ - minZ) / 0.02);
  const dz = (maxZ - minZ) / steps;
  const stockSign = stockPosition === 'long' ? 1 : -1;
  const optionSign = optionPosition === 'long' ? 1 : -1;
  const points = [];

  for (let i = 0; i < steps; i++) {
    const z = minZ + (i + 0.5) * dz;
    const price = priceAtSigma(currentPrice, T, r, sigma, z);
    points.push({
      price,
      probability: normalPDF(z) * dz * 100,
      stockPL: stockSign * sharesOwned * (price - currentPrice),
      optionPL: optionSign * (intrinsicValue(price, strikePrice, isCall) * optionShares - totalPremiumPaid),
    });
  }

  return points;
}

/**
 * Format currency values for display
 * @param {boolean} includeSign - Whether gains get a plus sign
 */
export function formatCurrency(val, includeSign = true) {
  const rounded = Math.round(val); // so that -0.4 isn't shown as -$0
  const formatted = Math.abs(rounded).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });

  // The minus always shows: without it, a loss reads as a gain.
  if (rounded < 0) return `-$${formatted}`;
  return includeSign ? `+$${formatted}` : `$${formatted}`;
}

/**
 * Format percentage values
 */
export function formatPercent(val, decimals = 1) {
  const text = val.toFixed(decimals);
  return `${Number(text) === 0 ? text.replace('-', '') : text}%`; // no "-0.0%"
}

/**
 * Format price values
 */
export function formatPrice(val) {
  const formatted = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  // Checked after rounding, so that -0.001 isn't shown as -$0.00.
  return val < 0 && Number(formatted) !== 0 ? `-$${formatted}` : `$${formatted}`;
}

/**
 * Convert Expected Move percentage to Implied Volatility
 * Formula: IV = ExpectedMove% / sqrt(T)
 * @param {number} expectedMovePercent - Expected move as percentage (e.g., 8.5 for 8.5%)
 * @param {number} T - Time to expiry in years
 * @returns {number} Implied volatility as percentage (e.g., 25 for 25%)
 */
export function expectedMoveToIV(expectedMovePercent, T) {
  if (T <= 0) return 0;
  return expectedMovePercent / Math.sqrt(T);
}

/**
 * Convert Implied Volatility to Expected Move percentage
 * Formula: ExpectedMove% = IV * sqrt(T)
 * @param {number} ivPercent - IV as percentage (e.g., 25 for 25%)
 * @param {number} T - Time to expiry in years
 * @returns {number} Expected move as percentage (e.g., 8.5 for 8.5%)
 */
export function ivToExpectedMove(ivPercent, T) {
  return ivPercent * Math.sqrt(T);
}
