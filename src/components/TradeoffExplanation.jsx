import React from 'react';
import { formatCurrency, formatPercent, formatPrice } from '../utils/statistics';

/**
 * Detailed tradeoff explanation with educational content
 * Shows when options vs stock is favorable based on expected move vs implied move
 */
export default function TradeoffExplanation({
  stats,
  currentPrice,
  strikePrice,
  premium,
  investmentAmount,
  totalPremiumPaid,
  sharesOwned,
  optionShares,
  isCall,
  impliedVol,
  daysToExpiry,
  expectedMove,
  stockPosition = 'long',
  optionPosition = 'long',
}) {
  const isSold = optionPosition === 'short';
  const stockIsShort = stockPosition === 'short';
  const optionType = isCall ? 'call' : 'put';
  // A bought call and a sold put both want the stock up.
  const optionWantsUp = isCall !== isSold;

  // Calculate key metrics
  const T = Math.max(0.001, daysToExpiry / 365);
  const sigma = impliedVol / 100;
  const impliedMovePercent = sigma * Math.sqrt(T) * 100;
  const userExpectedMove = expectedMove !== null ? expectedMove : impliedMovePercent;

  // Shares controlled per dollar of premium, against per dollar of stock.
  const leverageRatio = premium > 0 ? currentPrice / premium : 0;

  // Capital efficiency
  const capitalFreed = investmentAmount - totalPremiumPaid;
  const capitalEfficiency = investmentAmount > 0
    ? (capitalFreed / investmentAmount) * 100
    : 0;

  // Determine recommendation based on expected vs implied move. When IV → 0
  // the implied move is 0 and the ratio is Infinity → falsely triggers the
  // "options have edge" branch. Treat as "even" instead.
  const moveRatio = impliedMovePercent > 0
    ? userExpectedMove / impliedMovePercent
    : 1;

  let recommendation;
  let recommendationColor;
  let recommendationIcon;

  if (isSold) {
    recommendation = moveRatio > 1.2 ? 'A move that big works against a seller'
      : moveRatio < 0.8 ? 'A small move works for a seller'
      : 'Tradeoffs are roughly even';
    recommendationColor = moveRatio > 1.2 ? 'text-yellow-400' : moveRatio < 0.8 ? 'text-green-400' : 'text-blue-400';
    recommendationIcon = '⚖️';
  } else if (moveRatio > 1.2) {
    recommendation = "Options may have an edge";
    recommendationColor = "text-yellow-400";
    recommendationIcon = "🎯";
  } else if (moveRatio < 0.8) {
    recommendation = "Stock appears more favorable";
    recommendationColor = "text-green-400";
    recommendationIcon = "📊";
  } else {
    recommendation = "Tradeoffs are roughly even";
    recommendationColor = "text-blue-400";
    recommendationIcon = "⚖️";
  }

  return (
    <div className="space-y-4">
      {/* Main Recommendation */}
      <div className={`p-4 bg-gray-800 rounded-lg border-l-4 ${
        moveRatio > 1.2 ? 'border-yellow-500' : moveRatio < 0.8 ? 'border-green-500' : 'border-blue-500'
      }`}>
        <div className="flex items-center gap-2 mb-2">
          <span className="text-2xl">{recommendationIcon}</span>
          <h4 className={`text-lg font-semibold ${recommendationColor}`}>{recommendation}</h4>
        </div>
        <p className="text-sm text-gray-300">
          {moveRatio > 1.2 ? (
            <>
              You expect the stock to move <strong className="text-yellow-400">{userExpectedMove.toFixed(1)}%</strong> but
              the market is only pricing in <strong>{impliedMovePercent.toFixed(1)}%</strong> (IV: {impliedVol}%).
              {isSold
                ? `If you're right, you collected too little for the ${optionType} you sold.`
                : "If you're right, options offer leveraged exposure to an underpriced move."}
            </>
          ) : moveRatio < 0.8 ? (
            <>
              You expect the stock to move <strong className="text-green-400">{userExpectedMove.toFixed(1)}%</strong> but
              the market is pricing in <strong>{impliedMovePercent.toFixed(1)}%</strong> (IV: {impliedVol}%).
              {isSold
                ? `If you're right, the ${optionType} you sold brought in more than it was worth.`
                : 'Options look expensive relative to your expected move.'}
            </>
          ) : (
            <>
              Your expected move (<strong>{userExpectedMove.toFixed(1)}%</strong>) roughly matches what the
              market is pricing (<strong>{impliedMovePercent.toFixed(1)}%</strong>).
              Neither side has an edge from volatility alone.
            </>
          )}
        </p>
      </div>

      {/* Leverage Explanation */}
      <div className="p-3 bg-gray-800 rounded">
        <h4 className="font-medium text-blue-400 mb-2">Leverage Effect</h4>
        <p className="text-sm text-gray-300 mb-2">
          What the money controls:
        </p>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <span className="text-green-400">Stock:</span> {sharesOwned.toFixed(1)} shares for ${investmentAmount.toLocaleString()}
          </div>
          <div>
            <span className="text-yellow-400">Options:</span> {optionShares.toLocaleString()} shares for {formatCurrency(totalPremiumPaid, false)}
          </div>
        </div>
        <p className="text-xs text-gray-500 mt-2">
          Per dollar, the option covers {leverageRatio.toFixed(1)}x as many shares.
          This amplifies both gains and losses above the breakeven price.
        </p>
      </div>

      {/* Probability Analysis */}
      <div className="p-3 bg-gray-800 rounded">
        <h4 className="font-medium text-purple-400 mb-2">Probability Differences</h4>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-gray-400">{stockIsShort ? 'Short stock' : 'Stock'} profits when price {stockIsShort ? 'falls below' : 'rises above'}:</span>
            <span className="text-green-400">{formatPrice(currentPrice)} (current price)</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">{isSold ? `The ${optionType} you sold` : 'Option'} profits when price {isSold ? 'stays' : optionWantsUp ? 'rises' : 'falls'} {optionWantsUp ? 'above' : 'below'}:</span>
            <span className="text-yellow-400">{formatPrice(stats.breakeven)} (breakeven)</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">{isSold ? 'Move that would start to lose money' : 'Extra move needed for option to profit'}:</span>
            <span className="text-orange-400">
              {isCall ? '+' : '-'}{formatPercent(Math.abs((stats.breakeven - currentPrice) / currentPrice * 100))}
            </span>
          </div>
        </div>
        <p className="text-xs text-gray-500 mt-2">
          The option makes money {formatPercent(stats.optionProfitProb)} of the time and the stock {formatPercent(stats.stockWinProb)}.{' '}
          {isSold
            ? 'The premium you collect is a cushion, but a loss can be far larger than that premium.'
            : 'The stock has to move further for the option, to cover the premium paid.'}
        </p>
      </div>

      {/* Risk/Reward Matrix */}
      <div className="p-3 bg-gray-800 rounded">
        <h4 className="font-medium text-red-400 mb-2">Risk/Reward Profile</h4>
        <div className="grid grid-cols-2 gap-4 text-sm mb-2">
          <div>
            <p className="text-gray-400 mb-1">Maximum Loss</p>
            <p className="text-green-400">
              Stock: {stats.stockMaxLoss === null ? 'unlimited (the price can keep rising)' : `${formatCurrency(stats.stockMaxLoss)} (if it goes to $0)`}
            </p>
            <p className="text-yellow-400">
              Option: {stats.optionMaxLoss === null ? 'unlimited (the price can keep rising)'
                : `${formatCurrency(stats.optionMaxLoss)} (${isSold ? 'if the stock goes to $0' : 'premium only'})`}
            </p>
          </div>
          <div>
            <p className="text-gray-400 mb-1">Capital at Risk</p>
            <p className="text-green-400">Stock: {stockIsShort ? 'more than the investment' : '100% of investment'}</p>
            <p className="text-yellow-400">
              Option: {isSold ? 'more than the premium you collect' : `${formatPercent(totalPremiumPaid / investmentAmount * 100)} of investment`}
            </p>
          </div>
        </div>
        <p className="text-xs text-gray-500">
          {isSold && isCall && 'Selling a call without owning the shares has no limit on losses, because the stock can keep rising.'}
          {isSold && !isCall && 'Selling a put can cost almost the whole strike price, less the premium, if the stock collapses.'}
          {!isSold && "A bought option has defined risk: you can't lose more than the premium paid."}
          {!isSold && capitalFreed >= 1 && ` That leaves ${formatCurrency(capitalFreed, false)} (${formatPercent(capitalEfficiency)}) of the investment unspent.`}
        </p>
      </div>

      {/* When to Use Each */}
      <div className="p-3 bg-gray-800 rounded">
        <h4 className="font-medium text-green-400 mb-2">When Each Strategy Makes Sense</h4>
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-green-400 font-medium mb-1">Choose Stock When:</p>
            <ul className="text-gray-400 space-y-1 text-xs">
              <li>- You expect gradual appreciation over time</li>
              <li>- You want dividend income</li>
              <li>- You prefer higher probability of profit</li>
              <li>- You plan to hold long-term</li>
              <li>- IV seems high (options expensive)</li>
              <li>- You have no strong directional conviction</li>
            </ul>
          </div>
          <div>
            <p className="text-yellow-400 font-medium mb-1">Choose Buying Options When:</p>
            <ul className="text-gray-400 space-y-1 text-xs">
              <li>- You expect a significant move within the timeframe</li>
              <li>- You want to limit downside risk</li>
              <li>- You want capital efficiency (leverage)</li>
              <li>- You have a specific catalyst in mind (earnings, FDA, etc.)</li>
              <li>- IV seems low relative to expected move</li>
              <li>- You accept lower probability for higher reward</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Disclaimer */}
      <div className="p-3 bg-red-900/20 border border-red-500/30 rounded">
        <h4 className="font-medium text-red-400 mb-2 flex items-center gap-2">
          <span>⚠️</span> Important Disclaimer
        </h4>
        <div className="text-xs text-gray-400 space-y-2">
          <p>
            <strong>Expected Value calculations are theoretical</strong> and based on the Black-Scholes model
            and log-normal distribution, which assume:
          </p>
          <ul className="list-disc list-inside ml-2 space-y-1">
            <li>Markets are efficient and options are fairly priced</li>
            <li>Future volatility equals implied volatility</li>
            <li>Stock returns follow a log-normal distribution</li>
            <li>No transaction costs, slippage, or bid-ask spreads</li>
          </ul>
          <p className="mt-2">
            <strong>In reality:</strong> Options can be mispriced (cheap or expensive). Your expected move
            may differ from the market's implied move. The "better" choice depends on your specific edge,
            risk tolerance, and investment horizon.
          </p>
          <p className="text-red-400 font-medium mt-2">
            This tool is for EDUCATION ONLY. Not financial advice. Consult a qualified financial
            advisor before making investment decisions. Buying options risks the whole
            premium, and selling them can lose far more.
          </p>
        </div>
      </div>
    </div>
  );
}
