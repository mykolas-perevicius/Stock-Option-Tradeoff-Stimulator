import React, { useMemo } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts';
import { formatCurrency } from '../utils/statistics';
import { formatDate, marketDate } from '../utils/marketDate';
import { entryDate, isExpired } from '../utils/paperTrades';
import { extent, tradeHistory } from '../utils/tradeHistory';

const shortDate = (date) =>
  new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });

/**
 * The profit of a paper trade's two sides since it was tracked.
 * @param {Array|string|undefined} history - Daily prices, 'failed', or nothing yet
 * @param {number} [price] - The price now, or the settlement price
 */
export default function TradeChart({ trade, history, price, now }) {
  const bars = Array.isArray(history) ? history : null;
  const points = useMemo(() => (bars ? tradeHistory(trade, bars, price, now) : []), [trade, bars, price, now]);

  if (points.length < 2) {
    return (
      <p className="mb-3 text-xs text-gray-400">
        {entryDate(trade) === marketDate(now) ? 'A chart of this trade starts tomorrow.'
          : history === 'failed' ? "Couldn't load the past prices for a chart."
            : bars ? 'There are no prices for a chart yet.'
              : 'Loading the chart…'}
      </p>
    );
  }

  const option = extent(points, 'optionPL');
  const stock = extent(points, 'stockPL');
  const last = points.at(-1);
  const describe = ({ low, high, last: end }) =>
    `between ${formatCurrency(low)} and ${formatCurrency(high)}, ending at ${formatCurrency(end)}`;
  const label = `Profit from ${formatDate(points[0].date)} to ${formatDate(last.date)}. Option ${describe(option)}. Stock ${describe(stock)}.`;
  const dateOf = (day) => points.find((point) => point.day === day)?.date;

  return (
    <figure className="mb-3">
      <figcaption className="flex flex-wrap gap-x-3 text-xs text-gray-400 mb-1">
        <span>Profit since {shortDate(points[0].date)}:</span>
        <span><span aria-hidden="true" className="text-yellow-500">━</span> Option{isExpired(trade, now) ? '' : ' (modelled)'}</span>
        <span><span aria-hidden="true" className="text-green-500">━</span> Stock</span>
      </figcaption>
      <div role="img" aria-label={label}>
        <ResponsiveContainer width="100%" height={130}>
          <LineChart data={points} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <XAxis
              dataKey="day"
              type="number"
              domain={[0, last.day]}
              ticks={[0, last.day]}
              tickFormatter={(day) => (dateOf(day) ? shortDate(dateOf(day)) : '')}
              interval={0}
              stroke="#9CA3AF"
              fontSize={11}
            />
            <YAxis width={58} tickCount={4} tickFormatter={(value) => formatCurrency(value, false)} stroke="#9CA3AF" fontSize={11} />
            <Tooltip
              contentStyle={{ backgroundColor: '#1F2937', border: '1px solid #374151', borderRadius: '8px', fontSize: 12 }}
              formatter={(value, name) => [formatCurrency(value), name]}
              labelFormatter={(day) => (dateOf(day) ? formatDate(dateOf(day)) : '')}
            />
            <ReferenceLine y={0} stroke="#6B7280" strokeDasharray="5 5" />
            <Line dataKey="optionPL" name="Option" stroke="#F59E0B" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="stockPL" name="Stock" stroke="#10B981" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
