import React, { useEffect, useRef, useState } from 'react';
import { fetchQuote } from '../api/stockQuote';
import { yfinanceProvider } from '../api/providers/yfinance';
import { useLocalStore } from '../hooks/useLocalStore';
import { formatCurrency, formatPrice } from '../utils/statistics';
import { formatDate, marketDate } from '../utils/marketDate';
import { historyPeriod } from '../utils/tradeHistory';
import {
  tradeStore, valueTrade, settlementClose, tradeSize,
  entryDate, expiryDate, daysLeft, isExpired,
} from '../utils/paperTrades';
import Outcome, { tone } from './Outcome';
import TradeChart from './TradeChart';

/**
 * Paper trades and what they are worth now.
 * @param {(trade: object) => void} onOpen - Put a trade's setup in the simulator
 */
export default function TradesPanel({ provider, apiKeys, onOpen }) {
  const { items: trades, unreadable } = useLocalStore(tradeStore);
  const [now, setNow] = useState(() => Date.now());
  // Live price by symbol: a number, 'loading' or 'failed'.
  const [prices, setPrices] = useState({});
  // Trades whose closing price couldn't be fetched, by id.
  const [unsettled, setUnsettled] = useState({});
  // Daily prices for the charts by historyKey: bars or 'failed'.
  const [histories, setHistories] = useState({});
  const [round, setRound] = useState(0); // counts presses of Refresh
  const apiKeysRef = useRef(apiKeys);
  apiKeysRef.current = apiKeys;

  const openSymbols = [...new Set(trades.filter((t) => !isExpired(t, now)).map((t) => t.symbol))].sort().join(',');
  const historyKey = (trade) => `${trade.symbol} ${historyPeriod(trade, now)}`;
  const chartsNeed = [...new Set(trades.filter((t) => entryDate(t) < marketDate(now)).map(historyKey))].sort().join(',');
  const toSettle = trades.filter((t) => isExpired(t, now) && t.settlementPrice === undefined).map((t) => t.id).sort().join(',');

  useEffect(() => {
    if (!openSymbols) return;
    let cancelled = false;
    const setPrice = (symbol, price) => {
      if (!cancelled) setPrices((prev) => ({ ...prev, [symbol]: price }));
    };
    for (const symbol of openSymbols.split(',')) {
      setPrice(symbol, 'loading');
      fetchQuote(symbol, { provider, apiKeys: apiKeysRef.current })
        // The offline fallback is a fixed, out-of-date price: no use here.
        .then((quote) => setPrice(symbol, quote.live ? quote.price : 'failed'))
        .catch(() => setPrice(symbol, 'failed'));
    }
    return () => { cancelled = true; };
  }, [openSymbols, provider, round]);

  // An expired trade settles once, at the close of its expiry day.
  useEffect(() => {
    if (!toSettle) return;
    let cancelled = false;
    const settle = async (trade) => {
      const date = expiryDate(trade);
      const history = await yfinanceProvider.fetchHistory(trade.symbol, historyPeriod(trade));
      const settlementPrice = settlementClose(history.ohlcData, date);
      if (settlementPrice === null) throw new Error(`No close for ${trade.symbol} on ${date} yet`);
      // It may have been removed, here or in another tab, while this loaded.
      const stored = tradeStore.list().items.find((t) => t.id === trade.id);
      if (stored) tradeStore.save(trade.id, { ...stored, settlementPrice });
    };
    setUnsettled({});
    for (const id of toSettle.split(',')) {
      const trade = trades.find((t) => t.id === id);
      settle(trade).catch((error) => {
        console.warn('Could not settle a trade:', error.message);
        if (!cancelled) setUnsettled((prev) => ({ ...prev, [id]: true }));
      });
    }
    return () => { cancelled = true; };
  }, [toSettle, round]);

  // One after another: the free backend handles few requests at a time.
  useEffect(() => {
    if (!chartsNeed) return;
    let cancelled = false;
    const load = async () => {
      for (const key of chartsNeed.split(',')) {
        const cut = key.lastIndexOf(' ');
        const result = await yfinanceProvider.fetchHistory(key.slice(0, cut), key.slice(cut + 1)).then((h) => h.ohlcData, () => 'failed');
        if (cancelled) return;
        // Prices that were loaded before beat none at all.
        setHistories((prev) => ({ ...prev, [key]: result === 'failed' ? prev[key] ?? result : result }));
      }
    };
    load();
    return () => { cancelled = true; };
  }, [chartsNeed, round]);

  // A trade tracked while this tab is open is newer than the time it opened.
  useEffect(() => setNow(Date.now()), [trades.length]);

  const refresh = () => {
    setNow(Date.now());
    setRound((n) => n + 1);
  };

  const remove = (trade) => {
    if (confirm(`Remove the ${trade.symbol} trade from ${formatDate(entryDate(trade))}?`)) tradeStore.remove(trade.id);
  };

  const valued = trades.map((trade) => {
    const expired = isExpired(trade, now);
    const price = expired ? trade.settlementPrice : prices[trade.symbol];
    return { trade, expired, price, result: Number.isFinite(price) ? valueTrade(trade, price, now) : null };
  });
  const known = valued.filter((v) => v.result);
  const total = (key) => known.reduce((sum, v) => sum + v.result[key], 0);

  return (
    <div className="bg-gray-900 rounded-lg p-4">
      <div className="flex items-center justify-between gap-2 mb-1">
        <h3 className="text-lg font-semibold">My Trades</h3>
        {trades.length > 0 && (
          <button type="button" onClick={refresh} className="px-3 py-1.5 text-sm bg-gray-700 hover:bg-gray-600 rounded transition-colors">
            Refresh prices
          </button>
        )}
      </div>
      <p className="text-sm text-gray-400 mb-4">
        Paper trades, kept in this browser only. No money is involved.
      </p>

      {trades.length === 0 && (
        <p className="py-8 text-center text-gray-400">
          Nothing tracked yet. Set up a position above and press "Track this trade".
        </p>
      )}

      {known.length > 1 && (
        <p className="mb-4 p-3 bg-gray-800 rounded text-sm">
          Across {known.length} trades: options{' '}
          <strong className={tone(total('optionPL'))}>{formatCurrency(total('optionPL'))}</strong>, stock instead{' '}
          <strong className={tone(total('stockPL'))}>{formatCurrency(total('stockPL'))}</strong>.
        </p>
      )}

      <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {valued.map((v) => (
          <TradeCard
            key={v.trade.id}
            {...v}
            now={now}
            history={histories[historyKey(v.trade)]}
            failed={v.expired ? !!unsettled[v.trade.id] : v.price === 'failed'}
            onOpen={() => onOpen(v.trade)}
            onRemove={() => remove(v.trade)}
          />
        ))}
      </ul>

      {unreadable > 0 && (
        <p className="mt-4 text-xs text-gray-400">
          {unreadable} saved {unreadable === 1 ? 'trade' : 'trades'} couldn't be read.
        </p>
      )}
      {trades.length > 0 && (
        <p className="mt-4 text-xs text-gray-400">
          Until a trade expires, its option value is an estimate and not a real quote: Black-Scholes for the time
          left, with the volatility from the day you tracked it. An expired option is settled at the stock's
          closing price that day. The charts use each day's closing price, adjusted for splits and dividends, and
          the same estimate. In the figures above them, splits, dividends, fees and early exercise aren't counted.
        </p>
      )}
    </div>
  );
}

function TradeCard({ trade, expired, price, result, history, failed, now, onOpen, onRemove }) {
  const left = daysLeft(trade, now);
  const size = tradeSize(trade);
  const type = trade.isCall ? 'call' : 'put';
  const sold = trade.optionPosition === 'short';
  const name = `${trade.symbol} $${trade.strikePrice} ${type}`;
  const status = expired ? `Expired ${formatDate(expiryDate(trade))}`
    : left === 0 ? 'Expires today'
      : `${left} ${left === 1 ? 'day' : 'days'} left`;

  return (
    <li aria-label={`${name} trade`} className="bg-gray-800 rounded-lg p-4 text-sm min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h4 className="font-semibold text-base break-words">{sold ? 'Sold' : 'Bought'} {name}</h4>
        <span className={expired ? 'text-gray-400' : left <= 7 ? 'text-yellow-400' : 'text-blue-400'}>{status}</span>
      </div>
      <p className="text-xs text-gray-400 mb-3">
        {size.contracts} {size.contracts === 1 ? 'contract' : 'contracts'}, {formatPrice(size.totalPremium)}{' '}
        {sold ? 'collected' : 'paid'}, tracked {formatDate(entryDate(trade))}
        {!trade.entryIsLive && ' at a price that was not a live quote'}
      </p>

      <table className="w-full mb-3">
        <thead>
          <tr className="text-xs text-gray-400">
            <th className="font-normal text-left"><span className="sr-only">Price</span></th>
            <th className="font-normal text-right">Entry</th>
            <th className="font-normal text-right">{expired ? 'At expiry' : 'Now'}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th className="font-normal text-left text-gray-400">Stock</th>
            <td className="text-right font-mono">{formatPrice(trade.entryPrice)}</td>
            <td className="text-right font-mono">{result ? formatPrice(result.price) : '…'}</td>
          </tr>
          <tr>
            <th className="font-normal text-left text-gray-400">Option{!expired && ' (estimate)'}</th>
            <td className="text-right font-mono">{formatPrice(trade.premium)}</td>
            <td className="text-right font-mono">{result ? formatPrice(result.optionValue) : '…'}</td>
          </tr>
        </tbody>
      </table>

      {result ? (
        <div className="grid grid-cols-2 gap-2 mb-3">
          <Outcome label={expired ? 'Option, settled' : 'Option, estimated'} profit={result.optionPL} percent={result.optionReturn} />
          <Outcome
            label={trade.stockPosition === 'short' ? 'Shorting stock instead' : 'Stock instead'}
            profit={result.stockPL}
            percent={result.stockReturn}
          />
        </div>
      ) : (
        <p role="status" className={`mb-3 ${failed ? 'text-yellow-300' : 'text-gray-400'}`}>
          {expired
            ? failed ? "The closing price for that day isn't available yet. Try refreshing later." : 'Getting the closing price…'
            : failed ? "Couldn't get a live price. Try refreshing in a minute." : 'Getting the price…'}
        </p>
      )}

      <TradeChart trade={trade} history={history} price={Number.isFinite(price) ? price : undefined} now={now} />

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open ${name} in simulator`}
          className="flex-1 px-3 py-1.5 bg-gray-700 hover:bg-gray-600 rounded transition-colors"
        >
          Open in simulator
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="px-3 py-1.5 text-red-400 hover:text-red-300 hover:bg-gray-700 rounded transition-colors"
        >
          Remove
        </button>
      </div>
    </li>
  );
}
