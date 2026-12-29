import React from 'react';
import { formatCurrency, formatPercent } from '../utils/statistics';

/** Text colour for a gain or a loss. */
export const tone = (n) => (Math.round(n) > 0 ? 'text-green-400' : Math.round(n) < 0 ? 'text-red-400' : 'text-gray-300');

/** One side's profit, in dollars and in percent of what went in. */
export default function Outcome({ label, profit, percent }) {
  return (
    <div className="bg-gray-900 rounded p-2 min-w-0">
      <div className="text-xs text-gray-400">{label}</div>
      <div className={`text-lg font-bold ${tone(profit)}`}>{formatCurrency(profit)}</div>
      <div className={`text-xs ${tone(profit)}`}>{profit > 0 ? '+' : ''}{formatPercent(percent)}</div>
    </div>
  );
}
