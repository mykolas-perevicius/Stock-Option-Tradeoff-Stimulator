import React, { useEffect, useState } from 'react';
import { trackTrade, tradeStore } from '../utils/paperTrades';
import { useLocalStore } from '../hooks/useLocalStore';

/**
 * Buttons under the option price: remember this setup as a paper trade, and go
 * to the tracked ones.
 *
 * @param {object} trade - What trackTrade needs
 * @param {string|null} blocked - Why it can't be tracked right now
 * @param {() => void} onOpenTrades - Show the My Trades tab
 */
export default function TrackTradeBar({ trade, blocked, onOpenTrades }) {
  const { items } = useLocalStore(tradeStore);
  const [trackedId, setTrackedId] = useState(null);
  const [failed, setFailed] = useState(false);
  const tracked = items.some((t) => t.id === trackedId);

  // Both are about the setup on screen, so they go when it changes.
  useEffect(() => {
    setTrackedId(null);
    setFailed(false);
  }, [JSON.stringify(trade)]);

  const handleTrack = () => {
    try {
      setTrackedId(trackTrade(trade));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };

  const note = blocked
    ?? (failed ? "Your browser didn't let the page save this trade. Its storage may be full or blocked."
      : tracked ? `Tracking ${trade.symbol} from today, in this browser only.`
        : 'No money involved: come back later to see how it did against the stock.');

  return (
    <div className="basis-full flex flex-wrap items-center justify-center gap-2 pt-2 border-t border-gray-800">
      <button
        type="button"
        onClick={handleTrack}
        disabled={!!blocked || tracked}
        className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-700 disabled:text-gray-400 rounded-lg transition-colors"
      >
        {tracked ? '✓ Tracked' : '📌 Track this trade'}
      </button>
      <button
        type="button"
        onClick={onOpenTrades}
        className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors"
      >
        My trades ({items.length})
      </button>
      <p role="status" className={`basis-full text-center text-xs ${failed ? 'text-red-400' : 'text-gray-400'}`}>
        {note}
      </p>
    </div>
  );
}
