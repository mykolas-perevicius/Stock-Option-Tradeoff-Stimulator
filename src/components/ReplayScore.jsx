import React, { useMemo } from 'react';
import { formatCurrency, formatPercent } from '../utils/statistics';
import { formatDate } from '../utils/marketDate';
import { scoreReplays } from '../utils/replay';
import { tone } from './Outcome';

/**
 * The current setup, run from every past start in the history: how often the
 * option beat the stock, and how the results were spread.
 * @param {Array} history - Finished daily prices, oldest first
 * @param {object} setup - What buildReplay needs
 */
export default function ReplayScore({ symbol, history, setup }) {
  const setupKey = JSON.stringify(setup);
  const score = useMemo(() => scoreReplays(history, setup), [history, setupKey]);

  return (
    <section aria-labelledby="replay-score" className="bg-gray-900 rounded-lg p-4 mt-4">
      <h3 id="replay-score" className="text-lg font-semibold mb-1">Replay Score</h3>
      {score ? (
        <Score symbol={symbol} setup={setup} score={score} />
      ) : (
        <p className="py-4 text-sm text-gray-400">
          No past start had its {setup.daysToExpiry}-day option expire within the price history that is loaded.
          A shorter expiry has a score.
        </p>
      )}
    </section>
  );
}

function Score({ symbol, setup, score }) {
  const { count, optionWins, option, stock, groups } = score;
  const optionLabel = `${setup.optionPosition === 'short' ? 'Sold' : 'Bought'} ${setup.isCall ? 'call' : 'put'}`;
  const stockLabel = setup.stockPosition === 'short' ? 'Short stock' : 'Stock';
  const money = `$${setup.investmentAmount.toLocaleString()}`;
  const most = Math.max(...groups.flatMap((group) => [group.option, group.stock]));

  return (
    <>
      <p className="text-sm text-gray-400 mb-3">
        Your setup taken on every trading day from {formatDate(score.firstStart)} to {formatDate(score.lastStart)}{' '}
        and held until the option expired.
      </p>
      <p className="text-lg mb-4">
        The option beat the stock in <strong className="text-yellow-400">{optionWins} of {count}</strong>{' '}
        {count === 1 ? 'start' : 'starts'} ({formatPercent((optionWins / count) * 100, 0)}).
      </p>

      <table className="w-full max-w-xl mb-4 text-sm">
        <caption className="sr-only">Median and worst result of each side</caption>
        <thead>
          <tr className="text-xs text-gray-400">
            <th className="font-normal text-left pb-1"><span className="sr-only">Result</span></th>
            <th className="font-normal text-right pb-1">{optionLabel}</th>
            <th className="font-normal text-right pb-1">{stockLabel}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-gray-800 align-top">
            <th className="font-normal text-left text-gray-400 py-2">Median</th>
            <Result profit={option.median} investment={setup.investmentAmount} />
            <Result profit={stock.median} investment={setup.investmentAmount} />
          </tr>
          <tr className="border-t border-gray-800 align-top">
            <th className="font-normal text-left text-gray-400 py-2">Worst</th>
            <Result profit={option.worst.optionPL} investment={setup.investmentAmount} from={option.worst.startDate} />
            <Result profit={stock.worst.stockPL} investment={setup.investmentAmount} from={stock.worst.startDate} />
          </tr>
        </tbody>
      </table>

      {/* A table with bars in it, so that every count can be read out too. */}
      <table className="w-full max-w-xl text-sm">
        <caption className="text-left text-sm text-gray-300 mb-1">
          How many starts ended where, as a share of {money}
        </caption>
        <thead>
          <tr className="text-xs text-gray-400">
            <th className="font-normal text-left w-28"><span className="sr-only">Result</span></th>
            <th className="font-normal text-left">{optionLabel}</th>
            <th className="font-normal text-left">{stockLabel}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.label}>
              <th className="font-normal text-left text-xs text-gray-400 py-0.5 whitespace-nowrap">{group.label}</th>
              <td className="py-0.5 pr-2"><Bar count={group.option} most={most} color="#F59E0B" /></td>
              <td className="py-0.5"><Bar count={group.stock} most={most} color="#10B981" /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 text-xs text-gray-400 space-y-1">
        <p>The option prices are modelled, not real quotes, in the same way as in the replay above.</p>
        <p>
          The starts overlap, so the results aren't independent: {count} {count === 1 ? 'start covers' : 'starts cover'} about{' '}
          {score.separate} separate {score.separate === 1 ? 'period' : 'periods'} of {setup.daysToExpiry} days.
        </p>
        <p>This is one stretch of {symbol}'s history. The past doesn't predict the future.</p>
        {score.overBudget > 0 && (
          <p>
            In {score.overBudget} {score.overBudget === 1 ? 'start' : 'starts'} one contract cost more than {money} and
            is counted anyway.
          </p>
        )}
      </div>
    </>
  );
}

function Result({ profit, investment, from }) {
  return (
    <td className="text-right py-2">
      <span className={`block font-mono ${tone(profit)}`}>{formatCurrency(profit)}</span>
      <span className="block text-xs text-gray-400">{formatPercent((profit / investment) * 100)}</span>
      {from && <span className="block text-xs text-gray-400">from {formatDate(from)}</span>}
    </td>
  );
}

function Bar({ count, most, color }) {
  const width = `${(count / most) * 100}%`;
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex-1 min-w-0" aria-hidden="true">
        <div className="h-3 rounded-sm" style={{ width, minWidth: count ? 2 : 0, backgroundColor: color }} />
      </div>
      <span className="w-8 text-right text-xs font-mono text-gray-300">{count}</span>
    </div>
  );
}
