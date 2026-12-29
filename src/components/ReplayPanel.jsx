import React, { useEffect, useMemo, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine, ResponsiveContainer,
} from 'recharts';
import { formatCurrency, formatPercent, formatPrice } from '../utils/statistics';
import { barDate, formatDate, marketDate } from '../utils/marketDate';
import { VOL_WINDOW, buildReplay, finishedBars, latestFullStart, startIndexFor, startRange } from '../utils/replay';
import Outcome from './Outcome';
import ReplayScore from './ReplayScore';

const shortDate = (date) =>
  new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });

const madeOrLost = (profit) => `${profit >= 0 ? 'made' : 'lost'} ${formatCurrency(Math.abs(profit), false)}`;

/**
 * Follow the current setup from a past day, one trading day at a time.
 * @param {Array} bars - Daily prices for `symbol`, oldest first
 * @param {object} setup - What buildReplay needs
 */
export default function ReplayPanel({ symbol, bars, isLoading, failed, onRetry, setup }) {
  const history = useMemo(() => finishedBars(bars, marketDate(Date.now())), [bars]);
  const range = startRange(history);

  if (!symbol || isLoading || !range) {
    return (
      <Frame>
        {!symbol ? (
          <p className="py-8 text-center text-gray-400">Load a stock symbol to replay its history.</p>
        ) : isLoading ? (
          <p role="status" className="py-8 text-center text-gray-400">
            Loading a year of {symbol} prices. This can take a minute if the data server was asleep.
          </p>
        ) : failed || history.length === 0 ? (
          <div className="py-8 text-center">
            <p role="status" className="text-gray-400 mb-3">Couldn't load past prices for {symbol}.</p>
            <button type="button" onClick={onRetry} className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-500 rounded transition-colors">
              Try again
            </button>
          </div>
        ) : (
          <p className="py-8 text-center text-gray-400">
            {symbol} has only {history.length} days of past prices. A replay needs {VOL_WINDOW + 2}: {VOL_WINDOW} days
            to measure volatility, then a start and a day after it.
          </p>
        )}
      </Frame>
    );
  }

  // A new symbol starts over, with its own dates.
  return (
    <>
      <Player key={symbol} symbol={symbol} history={history} range={range} setup={setup} />
      <ReplayScore symbol={symbol} history={history} setup={setup} />
    </>
  );
}

function Frame({ children }) {
  return (
    <div className="bg-gray-900 rounded-lg p-4">
      <h3 className="text-lg font-semibold mb-1">Replay History</h3>
      <p className="text-sm text-gray-400 mb-4">
        Take your setup back to a past day and watch the stock and the option play out.
      </p>
      {children}
    </div>
  );
}

function Player({ symbol, history, range, setup }) {
  const [start, setStart] = useState(() => latestFullStart(history, setup.daysToExpiry));
  const [step, setStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const startDate = barDate(history[start]);
  // What is typed in the date box, which may be half a date.
  const [draftDate, setDraftDate] = useState(startDate);

  const setupKey = JSON.stringify(setup);
  const replay = useMemo(() => buildReplay(history, start, setup), [history, start, setupKey]);
  const last = replay.steps.length - 1;
  const at = Math.min(step, last);
  const now = replay.steps[at];
  const isDone = at === last;

  // Any change of plan goes back to the first day.
  useEffect(() => {
    setStep(0);
    setIsPlaying(false);
    setDraftDate(startDate);
  }, [replay]);

  useEffect(() => {
    if (!isPlaying) return;
    // About eight seconds in all, but never too fast or slow to follow.
    const delay = Math.min(400, Math.max(40, 8000 / last));
    const timer = setInterval(() => setStep((s) => Math.min(s + 1, last)), delay);
    return () => clearInterval(timer);
  }, [isPlaying, last]);

  useEffect(() => { if (isDone) setIsPlaying(false); }, [isDone]);

  const goTo = (day) => {
    setIsPlaying(false);
    setStep(day);
  };
  const minDate = barDate(history[range.first]);
  const maxDate = barDate(history[range.last]);
  const handleDate = (value) => {
    setDraftDate(value);
    if (value >= minDate && value <= maxDate) setStart(startIndexFor(history, value));
  };
  const handleRandom = () => {
    const latest = latestFullStart(history, setup.daysToExpiry);
    const choices = latest - range.first + 1;
    let pick = range.first + Math.floor(Math.random() * choices);
    if (pick === start && choices > 1) pick = pick === latest ? range.first : pick + 1;
    setStart(pick);
  };
  const handlePlay = () => {
    if (isDone) setStep(0);
    setIsPlaying(!isPlaying);
  };

  const type = setup.isCall ? 'call' : 'put';
  const sold = setup.optionPosition === 'short';
  const stockShort = setup.stockPosition === 'short';
  const { contracts, totalPremium, overBudget } = replay.size;
  // Room around zero, so that the first days aren't a flat line on the frame.
  const margin = totalPremium * 0.1;
  const ticks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(part * last)))];
  const stepButton = 'px-3 py-2 text-sm bg-gray-700 hover:bg-gray-600 disabled:opacity-40 rounded transition-colors';

  return (
    <Frame>
      <div className="flex flex-wrap items-end gap-2 mb-4">
        <div>
          <label htmlFor="replay-start" className="block text-xs text-gray-400 mb-1">Start date</label>
          <input
            id="replay-start"
            type="date"
            value={draftDate}
            min={minDate}
            max={maxDate}
            onChange={(e) => handleDate(e.target.value)}
            onBlur={() => setDraftDate(startDate)}
            style={{ colorScheme: 'dark' }}
            className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm"
          />
        </div>
        <button type="button" onClick={handleRandom} className={stepButton}>🎲 Random day</button>
      </div>

      <p className="text-sm text-gray-300 mb-4">
        On {formatDate(startDate)}, {symbol} closed at {formatPrice(replay.entryPrice)}.{' '}
        You {sold ? 'sell' : 'buy'} {contracts.toLocaleString()} {contracts === 1 ? 'contract' : 'contracts'} of the{' '}
        ${replay.strike} {type} at {formatPrice(replay.premium)}, or {stockShort ? 'short' : 'buy'}{' '}
        ${setup.investmentAmount.toLocaleString()} of stock.
        {overBudget && ` One contract costs ${formatPrice(totalPremium)}, more than your investment, and is shown anyway.`}
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-2">
        <button
          type="button"
          onClick={handlePlay}
          aria-label={isPlaying ? 'Pause replay' : isDone ? 'Play replay again' : 'Play replay'}
          className={`px-4 py-2 text-sm rounded font-medium transition-colors ${isPlaying ? 'bg-red-600 hover:bg-red-500' : 'bg-green-600 hover:bg-green-500'}`}
        >
          {isPlaying ? '⏸ Pause' : isDone ? '↺ Play again' : '▶ Play'}
        </button>
        <button type="button" onClick={() => goTo(at - 1)} disabled={at === 0} className={stepButton}>Previous day</button>
        <button type="button" onClick={() => goTo(at + 1)} disabled={isDone} className={stepButton}>Next day</button>
      </div>
      <input
        type="range"
        aria-label="Day of the replay"
        aria-valuetext={`${formatDate(now.date)}, day ${at} of ${last}`}
        min={0}
        max={last}
        value={at}
        onChange={(e) => goTo(Number(e.target.value))}
        className="w-full h-2 mb-4 bg-gray-700 rounded-lg cursor-pointer accent-yellow-500"
      />

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2 text-sm">
        <Fact name="Date">{formatDate(now.date)}</Fact>
        <Fact name="Stock">{formatPrice(now.price)}</Fact>
        <Fact name="Option (modelled)">{formatPrice(now.optionValue)}</Fact>
        <Fact name="Days to expiry">{now.daysLeft}</Fact>
      </dl>
      <div className="grid grid-cols-2 gap-2 mb-4 bg-gray-800 rounded p-2">
        <Outcome label={`${sold ? 'Sold' : 'Bought'} ${type}`} profit={now.optionPL} percent={(now.optionPL / totalPremium) * 100} />
        <Outcome label={stockShort ? 'Short stock' : 'Stock'} profit={now.stockPL} percent={(now.stockPL / setup.investmentAmount) * 100} />
      </div>

      <div
        role="img"
        aria-label={`Profit of the option and the stock from ${formatDate(startDate)} to ${formatDate(now.date)}. The figures for the last day are above.`}
      >
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={replay.steps.slice(0, at + 1)} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
            <XAxis
              dataKey="day"
              type="number"
              domain={[0, last]}
              ticks={ticks}
              tickFormatter={(day) => (replay.steps[day] ? shortDate(replay.steps[day].date) : '')}
              stroke="#9CA3AF"
              fontSize={12}
            />
            <YAxis
              domain={[(min) => Math.min(min, -margin), (max) => Math.max(max, margin)]}
              tickFormatter={(value) => formatCurrency(value, false)}
              stroke="#9CA3AF"
              fontSize={12}
            />
            <Tooltip
              contentStyle={{ backgroundColor: '#1F2937', border: '1px solid #374151', borderRadius: '8px' }}
              formatter={(value, name) => [formatCurrency(value), name]}
              labelFormatter={(day) => (replay.steps[day] ? formatDate(replay.steps[day].date) : '')}
            />
            <Legend />
            <ReferenceLine y={0} stroke="#6B7280" strokeDasharray="5 5" />
            <Line dataKey="optionPL" name={`${sold ? 'Sold' : 'Bought'} ${type} (modelled)`} stroke="#F59E0B" strokeWidth={3} dot={endDot(at, '#F59E0B')} isAnimationActive={false} />
            <Line dataKey="stockPL" name={stockShort ? 'Short stock' : 'Stock'} stroke="#10B981" strokeWidth={3} dot={endDot(at, '#10B981')} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <p role="status" className="min-h-[1.5rem] mt-2 text-sm text-center text-gray-200">
        {isDone && `By ${formatDate(now.date)} the option ${madeOrLost(now.optionPL)} and the stock ${madeOrLost(now.stockPL)}.`}
        {isDone && !replay.complete && ` The price history ends here, ${now.daysLeft} days before the option would expire.`}
      </p>

      <p className="mt-4 text-xs text-gray-400">
        The stock prices are real closing prices, adjusted for splits and dividends. The option prices are modelled
        and are not real quotes. They come from Black-Scholes with {formatPercent(replay.volatility)} volatility, which
        is how much the stock moved over the {VOL_WINDOW} trading days up to the start, so nothing that happened later
        is used. That volatility stays the same throughout, and the interest rate is your {setup.riskFreeRate}%
        setting. What options really cost on those days was different.
      </p>
    </Frame>
  );
}

function Fact({ name, children }) {
  return (
    <div className="bg-gray-800 rounded p-2 min-w-0">
      <dt className="text-xs text-gray-400">{name}</dt>
      <dd className="font-mono">{children}</dd>
    </div>
  );
}

/** Marks only the newest point, so that a single day is visible too. */
const endDot = (at, color) => ({ cx, cy, index }) =>
  (index === at ? <circle key={index} cx={cx} cy={cy} r={4} fill={color} /> : <g key={index} />);
