import { describe, it, expect } from 'vitest';
import { isSameSetup, stateToSimulation, simulationToState } from './simulationRow';

const state = {
  symbol: 'AAPL', currentPrice: 175, strikePrice: 180, daysToExpiry: 30, marketIV: 28,
  riskFreeRate: 0, investmentAmount: 10000, isCall: false, userExpectedMove: null,
  stockPosition: 'short', optionPosition: 'short',
  axisSettings: { minPrice: 150, maxPrice: 200, minPL: -5000, maxPL: 5000 },
};
const roundTrip = (s) => simulationToState(JSON.parse(JSON.stringify(stateToSimulation(s))));

describe('saved setups', () => {
  it('come back exactly as saved, buy and sell included', () => {
    expect(roundTrip(state)).toEqual(state);
    const bought = { ...state, stockPosition: 'long', optionPosition: 'long' };
    expect(roundTrip(bought)).toEqual(bought);
  });

  it('are the same setup in another chart range, and not with another number', () => {
    expect(isSameSetup(state, { ...state, axisSettings: null })).toBe(true);
    expect(isSameSetup(state, { ...state, strikePrice: 181 })).toBe(false);
    expect(isSameSetup(state, { ...state, optionPosition: 'long' })).toBe(false);
  });

  it('keep the direction without a chart range', () => {
    const loaded = roundTrip({ ...state, axisSettings: null });
    expect(loaded.axisSettings).toBeNull();
    expect(loaded.optionPosition).toBe('short');
  });

  it('open as bought when saved before the direction was kept', () => {
    const { axisSettings } = state;
    const old = { ...stateToSimulation(state), axis_settings: axisSettings };
    expect(simulationToState(old).stockPosition).toBe('long');
    expect(simulationToState(old).optionPosition).toBe('long');
    expect(simulationToState(old).axisSettings).toEqual(axisSettings);
    expect(simulationToState({ ...old, axis_settings: null }).optionPosition).toBe('long');
  });

  it('never open with prices or amounts of zero or less', () => {
    const loaded = simulationToState({ current_price: 0, strike_price: -5, days_to_expiry: 0, market_iv: 'x', investment_amount: -1, risk_free_rate: 0 });
    expect(loaded.currentPrice).toBe(175);
    expect(loaded.strikePrice).toBe(180);
    expect(loaded.daysToExpiry).toBe(30);
    expect(loaded.marketIV).toBe(28);
    expect(loaded.investmentAmount).toBe(10000);
    expect(loaded.riskFreeRate).toBe(0); // zero is a real rate
  });

  it('ignore a damaged chart range', () => {
    expect(simulationToState({ axis_settings: { minPrice: 'x', maxPrice: 200 } }).axisSettings).toBeNull();
  });
});
