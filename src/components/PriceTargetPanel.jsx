import React, { useEffect, useMemo, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine, ResponsiveContainer,
} from 'recharts';
import { formatCurrency, formatPercent, formatPrice } from '../utils/statistics';
import { addDays, daysBetween, formatDate, marketDate } from '../utils/marketDate';
import { describeRanges, outcomeOn, targetRanges } from '../utils/priceTarget';
import Outcome from './Outcome';

const MAX_PRICE = 1_000_000;
const inputClass = 'bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm';

const makesOrLoses = (profit) => `${Math.round(profit) >= 0 ? 'makes' : 'loses'} ${formatCurrency(Math.abs(profit), false)}`;

/**
 * "I think it reaches $X by this date": what the stock and the option would
 * each make there.
 *
 * @param {{price: number|null, days: number|null, sharedOn?: string}} target -
 *   `days` counts from today, and null means the expiry day. `sharedOn` is the
 *   day the link with this target was made.
 * @param {object} setup - What outcomeOn needs
 */
export default function PriceTargetPanel({ symbol, setup, target, onTargetChange, onExtendExpiry, onCopyLink }) {
  const { currentPrice, daysToExpiry } = setup;
  const today = marketDate(Date.now());
  const days = target.days ?? daysToExpiry;
  const date = addDays(today, days);
  const lastDate = addDays(today, Math.max(730, daysToExpiry));

  // What is typed, which may be half a price or half a date.
  const [draftPrice, setDraftPrice] = useState(String(target.price ?? ''));
  const [draftDate, setDraftDate] = useState(date);
  const [copied, setCopied] = useState(null); // null, 'yes' or 'no'

  useEffect(() => {
    setDraftPrice((draft) => (Number(draft) === target.price ? draft : String(target.price ?? '')));
  }, [target.price]);
  useEffect(() => setDraftDate(date), [date]);
  useEffect(() => setCopied(null), [target, setup]);

  const isPrice = (n) => Number.isFinite(n) && n > 0 && n <= MAX_PRICE;
  const change = (part) => onTargetChange({ price: target.price, days: target.days, ...part });
  const handlePrice = (text) => {
    setDraftPrice(text);
    const price = Number(text);
    if (isPrice(price)) change({ price });
  };
  const handleDate = (value) => {
    setDraftDate(value);
    if (value > today && value <= lastDate) change({ days: daysBetween(today, value) });
  };
  const handleCopy = async () => {
    try {
      await onCopyLink();
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };

  const name = symbol || 'The stock';
  const badPrice = draftPrice !== '' && !isPrice(Number(draftPrice));
  const tooLate = days > daysToExpiry;

  return (
    <div className="bg-gray-900 rounded-lg p-4">
      <h3 className="text-lg font-semibold mb-1">Price Target</h3>
      <p className="text-sm text-gray-400 mb-3">
        Pick a price and a date, and see what the stock and the option would each make there.
      </p>

      <div className="flex flex-wrap items-end gap-x-3 gap-y-2 mb-3">
        <div>
          <label htmlFor="target-price" className="block text-xs text-gray-400 mb-1">{name} reaches $</label>
          <input
            id="target-price"
            type="number"
            inputMode="decimal"
            min="0.01"
            step="any"
            placeholder={currentPrice.toFixed(2)}
            value={draftPrice}
            aria-invalid={badPrice}
            aria-describedby={badPrice ? 'target-price-problem' : undefined}
            onChange={(e) => handlePrice(e.target.value)}
            onBlur={() => setDraftPrice(String(target.price ?? ''))}
            className={`${inputClass} w-28`}
          />
        </div>
        <div>
          <label htmlFor="target-date" className="block text-xs text-gray-400 mb-1">By this date</label>
          <input
            id="target-date"
            type="date"
            value={draftDate}
            min={addDays(today, 1)}
            max={lastDate}
            onChange={(e) => handleDate(e.target.value)}
            onBlur={() => setDraftDate(date)}
            style={{ colorScheme: 'dark' }}
            className={inputClass}
          />
        </div>
        <div role="group" aria-label="Move from today's price" className="flex gap-1">
          {[-10, -5, 5, 10].map((percent) => (
            <button
              key={percent}
              type="button"
              onClick={() => change({ price: Math.max(0.01, Math.round(currentPrice * (100 + percent)) / 100) })}
              className="px-2.5 py-2 text-xs bg-gray-700 hover:bg-gray-600 rounded transition-colors"
            >
              {percent > 0 ? '+' : ''}{percent}%
            </button>
          ))}
        </div>
      </div>
      {badPrice && (
        <p id="target-price-problem" className="mb-3 text-xs text-yellow-300">Enter a price between $0.01 and $1,000,000.</p>
      )}
      {target.sharedOn && target.sharedOn !== today && (
        <p className="mb-3 text-xs text-yellow-300">
          This link was made on {formatDate(target.sharedOn)}. Days count from today instead, so that the numbers
          match the ones that were shared.
        </p>
      )}

      {tooLate ? (
        <div role="status" className="p-3 bg-yellow-900/30 border border-yellow-500/50 rounded text-sm text-yellow-300">
          The option expires on {formatDate(addDays(today, daysToExpiry))}, before your date, so what it makes depends on
          the price on that earlier day.{' '}
          <button type="button" onClick={() => onExtendExpiry(days)} className="underline hover:text-yellow-100">
            Make the option expire on {formatDate(date)}
          </button>
        </div>
      ) : target.price === null ? (
        <p className="py-6 text-center text-gray-400">Enter a price to see both sides.</p>
      ) : (
        <Results name={name} setup={setup} price={target.price} days={days} date={date} />
      )}

      {!tooLate && target.price !== null && (
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <button type="button" onClick={handleCopy} className="px-3 py-1.5 text-sm bg-purple-600 hover:bg-purple-500 rounded transition-colors">
            🔗 Copy link to this target
          </button>
          <span role="status" className="text-xs text-gray-400">
            {copied === 'yes' && 'Link copied.'}
            {copied === 'no' && "Your browser didn't allow copying."}
          </span>
        </div>
      )}
    </div>
  );
}

function Results({ name, setup, price, days, date }) {
  const { currentPrice, investmentAmount, totalPremium } = setup;
  const at = useMemo(() => outcomeOn(setup, days), [setup, days]);
  const { profits, beatsStock } = useMemo(() => targetRanges(setup, days), [setup, days]);

  const { optionValue, optionPL, stockPL } = at(price);
  const lead = optionPL - stockPL;
  const move = (price / currentPrice - 1) * 100;
  const isExpiry = days === setup.daysToExpiry;

  const type = setup.isCall ? 'call' : 'put';
  const optionLabel = `${setup.optionPosition === 'short' ? 'Sold' : 'Bought'} ${type}`;
  const stockLabel = setup.stockPosition === 'short' ? 'Short stock' : 'Stock';
  const verdict = Math.abs(lead) < 0.5 ? 'Both do the same.'
    : `The ${lead > 0 ? 'option' : 'stock'} does better by ${formatCurrency(Math.abs(lead), false)}.`;

  // Wide enough for today's price, the target and the prices worth marking.
  const chart = useMemo(() => {
    const ends = [...profits, ...beatsStock].flatMap(({ from, to }) => [from, to]);
    const marks = [currentPrice, price, setup.strikePrice, ...ends]
      .filter((p) => p > currentPrice / 2 && p < currentPrice * 2)
      .concat(price);
    const room = Math.max((Math.max(...marks) - Math.min(...marks)) * 0.15, currentPrice * 0.02);
    const low = Math.max(0, Math.min(...marks) - room);
    const high = Math.max(...marks) + room;
    return { low, high, points: Array.from({ length: 61 }, (_, i) => at(low + ((high - low) * i) / 60)) };
  }, [at, profits, beatsStock, currentPrice, price, setup.strikePrice]);

  return (
    <>
      <p role="status" className="mb-3 text-sm text-gray-200">
        At {formatPrice(price)} on {formatDate(date)}, the option {makesOrLoses(optionPL)} and
        the stock {makesOrLoses(stockPL)}. <strong>{verdict}</strong>
      </p>
      <div className="grid grid-cols-2 gap-2 mb-2 bg-gray-800 rounded p-2">
        <Outcome label={optionLabel} profit={optionPL} percent={(optionPL / totalPremium) * 100} />
        <Outcome label={stockLabel} profit={stockPL} percent={(stockPL / investmentAmount) * 100} />
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 mb-3 text-sm">
        <Fact name="Option makes money (break-even)">{describeRanges(profits)}</Fact>
        <Fact name="Option matches or beats the stock">{describeRanges(beatsStock)}</Fact>
        <Fact name={`Option value then${isExpiry ? '' : ' (modelled)'}`}>
          {formatPrice(optionValue)}, now {formatPrice(setup.premium)}
        </Fact>
        <Fact name="Move from today">{move > 0 ? '+' : ''}{formatPercent(move)} in {days} {days === 1 ? 'day' : 'days'}</Fact>
      </dl>

      <div
        role="img"
        aria-label={`Profit on ${formatDate(date)} by stock price. The option makes money ${describeRanges(profits)} and beats the stock ${describeRanges(beatsStock)}.`}
      >
        <ResponsiveContainer width="100%" height={210}>
          <LineChart data={chart.points} margin={{ top: 16, right: 16, left: 4, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
            <XAxis
              dataKey="price"
              type="number"
              domain={[chart.low, chart.high]}
              tickFormatter={chart.high - chart.low < 10 ? formatPrice : (value) => formatCurrency(value, false)}
              stroke="#9CA3AF"
              fontSize={12}
            />
            <YAxis tickFormatter={(value) => formatCurrency(value, false)} stroke="#9CA3AF" fontSize={12} />
            <Tooltip
              contentStyle={{ backgroundColor: '#1F2937', border: '1px solid #374151', borderRadius: '8px' }}
              formatter={(value, label) => [formatCurrency(value), label]}
              labelFormatter={(value) => `${name} at ${formatPrice(value)}`}
            />
            <Legend />
            <ReferenceLine y={0} stroke="#6B7280" strokeDasharray="5 5" />
            <ReferenceLine x={price} stroke="#A855F7" strokeWidth={2} label={{ value: 'Target', position: 'top', fill: '#C084FC', fontSize: 12 }} />
            <Line dataKey="optionPL" name={optionLabel} stroke="#F59E0B" strokeWidth={3} dot={false} isAnimationActive={false} />
            <Line dataKey="stockPL" name={stockLabel} stroke="#10B981" strokeWidth={3} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <p className="mt-2 text-xs text-gray-400">
        {isExpiry
          ? "This is the option's expiry day, when it is worth only what it is in the money by."
          : `The option's value that day is modelled with Black-Scholes, at today's ${setup.impliedVol.toFixed(1)}% volatility. If volatility changes, so does the value.`}
        {' '}This says nothing about how likely the price is.
      </p>
    </>
  );
}

function Fact({ name, children }) {
  return (
    <div className="flex justify-between gap-3 border-b border-gray-800 pb-1">
      <dt className="text-gray-400">{name}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
