// Saved setups: app state to a user_simulations row and back.

/**
 * Convert app state to database columns. Inverse of simulationToState.
 */
export const stateToSimulation = (state) => ({
  symbol: state.symbol || null,
  current_price: state.currentPrice,
  strike_price: state.strikePrice,
  days_to_expiry: state.daysToExpiry,
  market_iv: state.marketIV,
  risk_free_rate: state.riskFreeRate,
  investment_amount: state.investmentAmount,
  is_call: state.isCall,
  user_expected_move: state.userExpectedMove,
  // The table has no columns for buy or sell, so both travel in this JSON one.
  axis_settings: {
    ...state.axisSettings,
    stockPosition: state.stockPosition,
    optionPosition: state.optionPosition,
  },
});

/** Whether two states hold the same setup, whatever their chart range. */
export const isSameSetup = (a, b) => {
  const key = (state) => JSON.stringify({ ...stateToSimulation(state), axis_settings: [state.stockPosition, state.optionPosition] });
  return key(a) === key(b);
};

const finite = (raw, fallback) => {
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
};
const finiteInt = (raw, fallback) => {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
};

// Prices, amounts and volatility can't be zero or less.
const positive = (raw, fallback) => {
  const n = finite(raw, fallback);
  return n > 0 ? n : fallback;
};

/** The saved chart range, or null unless all four ends are usable. */
const axisRange = (axis) => {
  const { minPrice, maxPrice, minPL, maxPL } = axis || {};
  const range = { minPrice, maxPrice, minPL, maxPL };
  return Object.values(range).every(Number.isFinite) ? range : null;
};

/**
 * Convert database row to app state.
 *
 * `parseFloat(x) || default` was treating a legitimate `0` as falsy and
 * snapping it to the default — so a saved riskFreeRate of 0% reloaded as
 * 5%. Use Number.isFinite for the gate so zeros survive.
 *
 * Likewise `is_call !== false` quietly turned a NULL or undefined column
 * into `true`. If a future migration drops or renames the column, every
 * saved put would silently become a call. Treat null as null and let the
 * caller decide rather than guessing.
 */
export const simulationToState = (sim) => {
  if (!sim) return null;
  return {
    symbol: sim.symbol || '',
    currentPrice: positive(sim.current_price, 175),
    strikePrice: positive(sim.strike_price, 180),
    daysToExpiry: positive(finiteInt(sim.days_to_expiry, 30), 30),
    marketIV: positive(sim.market_iv, 28),
    riskFreeRate: finite(sim.risk_free_rate, 5),
    investmentAmount: positive(sim.investment_amount, 10000),
    isCall: typeof sim.is_call === 'boolean' ? sim.is_call : true,
    userExpectedMove: sim.user_expected_move != null
      ? finite(sim.user_expected_move, null)
      : null,
    axisSettings: axisRange(sim.axis_settings),
    // Setups saved before these were kept open as bought.
    stockPosition: sim.axis_settings?.stockPosition === 'short' ? 'short' : 'long',
    optionPosition: sim.axis_settings?.optionPosition === 'short' ? 'short' : 'long',
  };
};
