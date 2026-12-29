import React, { useState, useMemo, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { Link, useLocation } from 'react-router-dom';

// Utils
import { optionPrice, intrinsicValue, timeValue, breakevenPrice } from './utils/blackScholes';
import { calcAllGreeks } from './utils/greeks';
import { stockProbability, generatePriceRange, priceAtSigma } from './utils/probability';
import { calculateStats, generateDistributionData, formatCurrency, formatPrice, expectedMoveToIV, ivToExpectedMove } from './utils/statistics';
import { parseURLParams, exportToPNG, exportToCSV, exportToPDF, copyShareableURL } from './utils/exportHelpers';
import { defaultStrike, sizePosition } from './utils/position';
import { canTrack } from './utils/paperTrades';
import { getAllVolatilities as calculateAllVolatilities } from './utils/volatilityCalculations';

// Components rendered immediately on first paint stay eagerly imported.
import ControlPanel from './components/ControlPanel';
import AxisControls from './components/AxisControls';
import GreeksPanel from './components/GreeksPanel';
import RiskRewardPanel from './components/RiskRewardPanel';
import ExportMenu from './components/ExportMenu';
import ErrorBoundary from './components/ErrorBoundary';
import VolatilityControls from './components/VolatilityControls';

// The inputs and numbers work before the charts arrive.
const mainChart = (name) => lazy(() => import('./components/mainCharts').then((charts) => ({ default: charts[name] })));
const PLChart = mainChart('PLChart');
const AnimatedPLChart = mainChart('AnimatedPLChart');
const ProbabilityChart = mainChart('ProbabilityChart');

// Tab content + AI panel only render when the user clicks into them. Lazy
// load so they don't bloat the initial bundle.
const TimeDecayChart = lazy(() => import('./components/TimeDecayChart'));
const ScenarioPanel = lazy(() => import('./components/ScenarioPanel'));
const MultiStrikePanel = lazy(() => import('./components/MultiStrikePanel'));
const PriceTargetPanel = lazy(() => import('./components/PriceTargetPanel'));
const ReplayPanel = lazy(() => import('./components/ReplayPanel'));
const TradesPanel = lazy(() => import('./components/TradesPanel'));
const AIInterpretation = lazy(() => import('./components/AIInterpretation'));

/** As tall as the charts, so that nothing below jumps when they arrive. */
function ChartsLoader() {
  return (
    <div role="status" aria-label="Loading the charts" className="space-y-4">
      <div className="bg-gray-900 rounded-lg min-h-[466px] sm:min-h-[446px]" />
      <div className="bg-gray-900 rounded-lg min-h-[596px] sm:min-h-[472px]" />
      <div className="bg-gray-900 rounded-lg min-h-[330px] sm:min-h-[300px]" />
    </div>
  );
}

function TabLoader() {
  return (
    <div className="flex items-center justify-center py-12">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-500"></div>
    </div>
  );
}
// APIProviderSelector is now embedded in ControlPanel
import UserMenu from './components/Auth/UserMenu';
import AuthModal from './components/Auth/AuthModal';
import SavedSetups from './components/SavedSetups';
import TrackTradeBar from './components/TrackTradeBar';
import { useAuth } from './contexts/AuthContext';
import { saveLastState, getLastState } from './lib/supabase';
import { isSameSetup, simulationToState } from './utils/simulationRow';

// Data
import { presets, getPresetById } from './data/presets';
import { fetchQuote, fetchIV, getEstimatedIV, getStoredProvider, getStoredApiKeys } from './api/stockQuote';
import { loadApiKeys as loadAIApiKeys } from './api/aiApi';
import { yfinanceProvider } from './api/providers/yfinance';

const NO_TARGET = { price: null, days: null };

export default function App() {
  // Auth
  const { user, apiKeys: authApiKeys, setApiKeys: setAuthApiKeys } = useAuth();
  const [showAuthModal, setShowAuthModal] = useState(false);
  const location = useLocation();

  // Show auth modal if redirected from protected route
  useEffect(() => {
    if (location.state?.needsAuth && !user) {
      setShowAuthModal(true);
    }
  }, [location.state, user]);

  // Main parameters
  const [currentPrice, setCurrentPrice] = useState(175);
  const [strikePrice, setStrikePrice] = useState(180);
  const [daysToExpiry, setDaysToExpiry] = useState(30);
  const [marketIV, setMarketIV] = useState(28); // Market IV from API (read-only in UI)
  const [riskFreeRate, setRiskFreeRate] = useState(5);
  const [investmentAmount, setInvestmentAmount] = useState(10000);
  const [isCall, setIsCall] = useState(true);
  const [symbol, setSymbol] = useState('AAPL');

  // Position direction (long = buy, short = sell)
  const [stockPosition, setStockPosition] = useState('long'); // 'long' | 'short'
  const [optionPosition, setOptionPosition] = useState('long'); // 'long' | 'short'

  // UI state
  const [isLoading, setIsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [activeTab, setActiveTab] = useState('analysis'); // 'analysis', 'greeks', 'scenarios'

  // User's expected move prediction (null = use market IV-implied move)
  const [userExpectedMove, setUserExpectedMove] = useState(null);

  // "I think it reaches this price by this day", counted in days from today
  const [target, setTarget] = useState(NO_TARGET);

  // API Provider state
  const [selectedProvider, setSelectedProvider] = useState(() => getStoredProvider());
  // Use auth context's API keys (synced with Supabase when logged in, localStorage otherwise)
  const apiKeys = authApiKeys;
  const setApiKeys = setAuthApiKeys;

  // Quote status
  const [quoteStatus, setQuoteStatus] = useState('manual'); // 'live', 'fallback', 'loading', 'error', 'manual'
  const [quoteName, setQuoteName] = useState('');
  const [quoteChange, setQuoteChange] = useState(0);
  const [quoteChangePercent, setQuoteChangePercent] = useState(0);

  // Axis controls
  const [minPrice, setMinPrice] = useState(140);
  const [maxPrice, setMaxPrice] = useState(210);
  const [minPL, setMinPL] = useState(-10000);
  const [maxPL, setMaxPL] = useState(20000);

  // IV calculation method state
  const [selectedIVMethod, setSelectedIVMethod] = useState('market');
  const [historicalData, setHistoricalData] = useState({ closePrices: [], ohlcData: [] });
  const [allVolatilities, setAllVolatilities] = useState({});
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [historyAttempt, setHistoryAttempt] = useState(0); // goes up to try again

  // Refs for export
  const chartRef = useRef(null);
  const tabsRef = useRef(null);

  // Latest-request guards. App.jsx fires async work in two places —
  // handleLoadQuote (price + IV) and the history-fetching useEffect. Without
  // these, clicking AAPL → TSLA → MSFT in quick succession could leave you
  // with one symbol's price and another's IV / history.
  const quoteReqIdRef = useRef(0);
  const historyReqIdRef = useRef(0);

  // Track whether the user has manually edited the axis range. Once they
  // have, the auto-focus effect below stops overwriting their edits on
  // every parameter tick (current bug: typing a strike resets the chart).
  const userTouchedAxisRef = useRef(false);

  // Derived values
  const T = Math.max(0.001, daysToExpiry / 365);
  const r = riskFreeRate / 100;

  // MARKET VALUES (from API - read-only)
  const marketSigma = Math.max(0.01, marketIV / 100);
  const marketExpectedMove = ivToExpectedMove(marketIV, T); // Market-implied expected move %

  // USER VALUES (user's prediction - editable)
  // If user sets an expected move, calculate what IV that implies
  const userSigma = userExpectedMove !== null
    ? Math.max(0.01, userExpectedMove / (Math.sqrt(T) * 100))
    : marketSigma;
  const userImpliedIV = userSigma * 100; // What IV the user's move implies
  const effectiveUserMove = userExpectedMove !== null ? userExpectedMove : marketExpectedMove;

  // For backwards compatibility with existing code, sigma is the user's choice
  const sigma = userSigma;

  // Calculate the difference between user and market views
  const ivDifference = userImpliedIV - marketIV; // Positive = user expects MORE volatility
  const ivDifferencePercent = marketIV > 0 ? (ivDifference / marketIV) * 100 : 0;

  // Calculate option prices using Black-Scholes - DUAL CALCULATIONS
  // Market premium: what the option should cost based on market IV
  const marketPremium = useMemo(() => {
    const price = optionPrice(currentPrice, strikePrice, T, r, marketSigma, isCall);
    return Math.max(0.01, Math.round(price * 100) / 100);
  }, [currentPrice, strikePrice, T, r, marketSigma, isCall]);

  // User premium: what the option would be worth if user's expected move is correct
  const userPremium = useMemo(() => {
    const price = optionPrice(currentPrice, strikePrice, T, r, userSigma, isCall);
    return Math.max(0.01, Math.round(price * 100) / 100);
  }, [currentPrice, strikePrice, T, r, userSigma, isCall]);

  // Use market premium as the actual trading price (what you'd pay)
  const premium = marketPremium;
  // Calculate pricing edge: if user is right, options are underpriced by this amount
  const pricingEdge = userPremium - marketPremium;
  const pricingEdgePercent = marketPremium > 0 ? (pricingEdge / marketPremium) * 100 : 0;

  const intrinsic = intrinsicValue(currentPrice, strikePrice, isCall);
  const timeVal = Math.max(0, Math.round((premium - intrinsic) * 100) / 100);
  const breakeven = breakevenPrice(strikePrice, premium, isCall);

  // Position sizing
  const {
    sharesOwned,
    contracts: contractsOwned,
    optionShares,
    totalPremium: totalPremiumPaid,
    overBudget,
  } = sizePosition(investmentAmount, currentPrice, premium);

  // Greeks - DUAL CALCULATIONS
  const marketGreeks = useMemo(() => {
    return calcAllGreeks(currentPrice, strikePrice, T, r, marketSigma, isCall);
  }, [currentPrice, strikePrice, T, r, marketSigma, isCall]);

  const userGreeks = useMemo(() => {
    return calcAllGreeks(currentPrice, strikePrice, T, r, userSigma, isCall);
  }, [currentPrice, strikePrice, T, r, userSigma, isCall]);

  // For backwards compatibility, greeks uses user's sigma
  const greeks = userGreeks;

  // Generate chart data - handles both long and short positions
  const chartData = useMemo(() => {
    const steps = 100;
    const priceStep = (maxPrice - minPrice) / steps;
    const points = [];

    for (let i = 0; i <= steps; i++) {
      const price = minPrice + i * priceStep;
      const prob = stockProbability(price, currentPrice, T, r, sigma) * priceStep;

      // Stock P&L - depends on position direction
      let stockPL;
      if (stockPosition === 'long') {
        // Long stock: profit when price rises
        stockPL = sharesOwned * (price - currentPrice);
      } else {
        // Short stock: profit when price falls (borrow and sell, buy back later)
        stockPL = sharesOwned * (currentPrice - price);
      }

      // Option intrinsic value at expiration
      let optionIntrinsic;
      if (isCall) {
        optionIntrinsic = Math.max(0, price - strikePrice) * optionShares;
      } else {
        optionIntrinsic = Math.max(0, strikePrice - price) * optionShares;
      }

      // Option P&L - depends on position direction
      let optionPL;
      if (optionPosition === 'long') {
        // Long option: pay premium, receive intrinsic value
        optionPL = optionIntrinsic - totalPremiumPaid;
      } else {
        // Short option: receive premium, pay out intrinsic value
        optionPL = totalPremiumPaid - optionIntrinsic;
      }

      points.push({
        price: Math.round(price * 100) / 100,
        probability: Math.round(prob * 10000) / 100,
        stockPL: Math.round(stockPL),
        optionPL: Math.round(optionPL),
      });
    }

    return points;
  }, [minPrice, maxPrice, currentPrice, strikePrice, T, r, sigma, isCall, sharesOwned, optionShares, totalPremiumPaid, stockPosition, optionPosition]);

  // Calculate statistics over the full price distribution, not chartData, so
  // that the visible chart range has no effect on them.
  const stats = useMemo(() => {
    const params = {
      currentPrice,
      strikePrice,
      premium,
      investmentAmount,
      sharesOwned,
      optionShares,
      totalPremiumPaid,
      T,
      r,
      sigma,
      isCall,
      stockPosition,
      optionPosition,
    };
    return calculateStats(generateDistributionData(params), params);
  }, [currentPrice, strikePrice, premium, investmentAmount, sharesOwned, optionShares, totalPremiumPaid, T, r, sigma, isCall, stockPosition, optionPosition]);

  // Generate SEPARATE probability distribution data (independent of P&L chart range)
  // This uses its own range based on ±3 sigma to show the full distribution
  const probabilityData = useMemo(() => {
    const steps = 150;
    // Calculate sigma-based range (±3 standard deviations covers 99.7% of distribution)
    const sigmaMove = currentPrice * sigma * Math.sqrt(T);
    const probMinPrice = Math.max(currentPrice * 0.5, currentPrice - 3 * sigmaMove);
    const probMaxPrice = currentPrice + 3 * sigmaMove;
    const priceStep = (probMaxPrice - probMinPrice) / steps;
    const points = [];

    for (let i = 0; i <= steps; i++) {
      const price = probMinPrice + i * priceStep;
      const prob = stockProbability(price, currentPrice, T, r, sigma) * priceStep;

      points.push({
        price: Math.round(price * 100) / 100,
        probability: Math.round(prob * 10000) / 100,
      });
    }

    return {
      data: points,
      minPrice: probMinPrice,
      maxPrice: probMaxPrice,
    };
  }, [currentPrice, T, r, sigma]);

  // Auto-focus axis range to current/strike/breakeven on initial param load.
  // After the user manually edits the chart range (or applies an axis
  // preset), bail out so subsequent parameter tweaks don't keep overwriting
  // their custom view.
  useEffect(() => {
    if (userTouchedAxisRef.current) return;
    const keyPrices = [currentPrice, strikePrice, breakeven].filter(p => p > 0);
    if (keyPrices.length === 0) return;
    const minKey = Math.min(...keyPrices);
    const maxKey = Math.max(...keyPrices);
    const priceRange = maxKey - minKey;
    const padding = Math.max(priceRange * 0.2, currentPrice * 0.03);

    setMinPrice(Math.round((minKey - padding) * 100) / 100);
    setMaxPrice(Math.round((maxKey + padding) * 100) / 100);
    setMinPL(Math.round(-totalPremiumPaid * 1.2));
    setMaxPL(Math.round(totalPremiumPaid * 1.5));
  }, [currentPrice, strikePrice, breakeven, totalPremiumPaid]);

  // Wrappers around the axis setters that also flip the "user touched" flag,
  // so a manual edit or preset choice freezes the auto-focus effect.
  const handleManualMinPrice = useCallback((v) => { userTouchedAxisRef.current = true; setMinPrice(v); }, []);
  const handleManualMaxPrice = useCallback((v) => { userTouchedAxisRef.current = true; setMaxPrice(v); }, []);
  const handleManualMinPL = useCallback((v) => { userTouchedAxisRef.current = true; setMinPL(v); }, []);
  const handleManualMaxPL = useCallback((v) => { userTouchedAxisRef.current = true; setMaxPL(v); }, []);

  // A quote still on its way would replace the inputs that were just loaded.
  const cancelPendingQuote = useCallback(() => {
    quoteReqIdRef.current++;
    setIsLoading(false);
  }, []);

  const openTab = useCallback((id) => {
    setActiveTab(id);
    tabsRef.current?.scrollIntoView({ block: 'start' });
  }, []);

  // Put a saved setup on screen
  const applyState = useCallback((state) => {
    cancelPendingQuote();
    setSymbol(state.symbol);
    setCurrentPrice(state.currentPrice);
    setStrikePrice(state.strikePrice);
    setDaysToExpiry(state.daysToExpiry);
    setMarketIV(state.marketIV);
    setRiskFreeRate(state.riskFreeRate);
    setInvestmentAmount(state.investmentAmount);
    setIsCall(state.isCall);
    setUserExpectedMove(state.userExpectedMove);
    setStockPosition(state.stockPosition);
    setOptionPosition(state.optionPosition);
    setTarget(NO_TARGET);
    if (state.axisSettings) {
      setMinPrice(state.axisSettings.minPrice);
      setMaxPrice(state.axisSettings.maxPrice);
      setMinPL(state.axisSettings.minPL);
      setMaxPL(state.axisSettings.maxPL);
    }
    // Without a saved range, let auto-focus pick one; with one, keep it out.
    userTouchedAxisRef.current = !!state.axisSettings;
    setLastUpdated(null);
    setQuoteStatus('manual');
    setQuoteName('');
    setQuoteChange(0);
  }, [cancelPendingQuote]);

  // The setup of the shared link this page was opened from, if any
  const linkedSetupRef = useRef(null);

  // Load URL parameters and initialize on mount
  useEffect(() => {
    // Load Groq API key from localStorage
    loadAIApiKeys();

    const urlParams = parseURLParams();
    if (urlParams) {
      const { impliedVol, target: linkedTarget, ...setup } = urlParams;
      linkedSetupRef.current = {
        ...setup,
        marketIV: impliedVol,
        symbol: setup.symbol || '', // or a link to a made-up stock opens as AAPL
        axisSettings: null,
      };
      applyState(linkedSetupRef.current);
      if (linkedTarget) {
        setTarget(linkedTarget);
        openTab('target');
      }
    } else {
      // Load default quote on mount
      handleLoadQuote('AAPL');
    }
  }, []);

  // Fetch historical data when symbol changes (for IV calculations).
  useEffect(() => {
    const reqId = ++historyReqIdRef.current;
    // One symbol's prices must not stay on screen under another's name.
    setHistoricalData({ closePrices: [], ohlcData: [] });
    setHistoryError(null);
    setIsLoadingHistory(!!symbol);
    if (!symbol) return;

    const fetchHistoricalData = async () => {
      try {
        const history = await yfinanceProvider.fetchHistory(symbol, '1y');
        if (reqId !== historyReqIdRef.current) return;
        setHistoricalData({
          closePrices: history.closePrices,
          ohlcData: history.ohlcData,
        });
      } catch (error) {
        if (reqId !== historyReqIdRef.current) return;
        console.warn('Failed to fetch historical data:', error.message);
        setHistoryError(error.message);
      } finally {
        if (reqId === historyReqIdRef.current) setIsLoadingHistory(false);
      }
    };

    fetchHistoricalData();
  }, [symbol, historyAttempt]);

  // Calculate all volatilities when historical data or market IV changes
  useEffect(() => {
    const vols = calculateAllVolatilities({
      marketIV,
      closePrices: historicalData.closePrices,
      ohlcData: historicalData.ohlcData,
    });
    setAllVolatilities(vols);
  }, [marketIV, historicalData]);

  // Keyed on the id because supabase-js hands out a new user object on every
  // token refresh, which would reload the last state over what's on screen.
  const userId = user?.id;
  // Which user's last state has been loaded. Auto-save waits for it, so that a
  // failed load can't end with the default inputs overwriting the saved ones.
  const lastStateLoadedForRef = useRef(null);

  // Load last saved state when user logs in
  useEffect(() => {
    if (!userId) return;
    if (linkedSetupRef.current) {
      // Whoever opens a link came for what it shows, not for their last session.
      lastStateLoadedForRef.current = userId;
      return;
    }
    let cancelled = false; // set when the account changes before the reply

    const loadUserState = async () => {
      try {
        const lastState = await getLastState(userId);
        if (cancelled) return;
        lastStateLoadedForRef.current = userId;
        if (lastState) applyState(simulationToState(lastState));
      } catch (err) {
        console.error('Failed to load last state:', err);
      }
    };

    loadUserState();
    return () => { cancelled = true; };
  }, [userId, applyState]);

  // What a saved setup holds
  const currentState = useMemo(() => ({
    symbol,
    currentPrice,
    strikePrice,
    daysToExpiry,
    marketIV,
    riskFreeRate,
    investmentAmount,
    isCall,
    userExpectedMove,
    stockPosition,
    optionPosition,
    axisSettings: { minPrice, maxPrice, minPL, maxPL },
  }), [
    symbol, currentPrice, strikePrice, daysToExpiry,
    marketIV, riskFreeRate, investmentAmount, isCall,
    userExpectedMove, stockPosition, optionPosition, minPrice, maxPrice, minPL, maxPL
  ]);

  // Auto-save state (debounced) when user is logged in
  useEffect(() => {
    if (!userId) return;
    // Just looking at a link doesn't replace the last session.
    if (linkedSetupRef.current && isSameSetup(linkedSetupRef.current, currentState)) return;

    // Debounce auto-save to avoid excessive writes
    const timer = setTimeout(async () => {
      if (lastStateLoadedForRef.current !== userId) return;
      try {
        await saveLastState(userId, currentState);
      } catch (err) {
        console.error('Auto-save failed:', err);
      }
    }, 2000); // 2 second debounce

    return () => clearTimeout(timer);
  }, [userId, currentState]);

  // Load quote from API. Latest-request guard prevents an earlier slow IV
  // fetch from overwriting state from a newer symbol click.
  const handleLoadQuote = useCallback(async (sym) => {
    const reqId = ++quoteReqIdRef.current;
    setIsLoading(true);
    setQuoteStatus('loading');
    try {
      const quote = await fetchQuote(sym, { provider: selectedProvider, apiKeys });
      if (reqId !== quoteReqIdRef.current) return;
      const price = Math.max(0.01, Math.round(quote.price * 100) / 100);
      setCurrentPrice(price);
      setSymbol(sym);
      setQuoteName(quote.name || '');
      setQuoteChange(quote.change || 0);
      setQuoteChangePercent(quote.changePercent || 0);
      setQuoteStatus(quote.live ? 'live' : 'fallback');

      setStrikePrice(defaultStrike(price, isCall));

      const ivData = await fetchIV(sym);
      if (reqId !== quoteReqIdRef.current) return;
      setMarketIV(ivData.iv);
      setUserExpectedMove(null);
      console.log(`IV for ${sym}: ${ivData.iv}% (source: ${ivData.source})`);

      setLastUpdated(new Date().toLocaleTimeString());
    } catch (error) {
      if (reqId !== quoteReqIdRef.current) return;
      console.error('Failed to load quote:', error);
      setQuoteStatus('error');
    } finally {
      if (reqId === quoteReqIdRef.current) setIsLoading(false);
    }
  }, [isCall, selectedProvider, apiKeys]);

  // Load preset
  const handleLoadPreset = useCallback((presetId) => {
    const preset = getPresetById(presetId);
    if (preset) {
      cancelPendingQuote();
      setCurrentPrice(preset.params.currentPrice);
      setStrikePrice(preset.params.strikePrice);
      setDaysToExpiry(preset.params.daysToExpiry);
      setMarketIV(preset.params.impliedVol);
      setUserExpectedMove(null); // Reset user prediction when loading preset
      setRiskFreeRate(preset.params.riskFreeRate);
      setInvestmentAmount(preset.params.investmentAmount);
      setIsCall(preset.params.isCall);
      setStockPosition('long'); // every preset describes buying
      setOptionPosition('long');
      setTarget(NO_TARGET);
      setSymbol('');
      setLastUpdated(null);
      setQuoteStatus('manual');
    }
  }, [cancelPendingQuote]);

  // A price target for one stock means nothing for another.
  const handleSymbolChange = useCallback((sym) => {
    if (sym !== symbol) setTarget(NO_TARGET);
    setSymbol(sym);
  }, [symbol]);

  // A typed price is not the quote any more. The price box also reports back
  // unchanged values, when it loses focus.
  const handlePriceChange = useCallback((price) => {
    if (price === currentPrice) return;
    setCurrentPrice(price);
    setQuoteStatus('manual');
  }, [currentPrice]);

  // Paper trades
  const paperTrade = {
    symbol,
    entryPrice: currentPrice,
    entryIsLive: quoteStatus === 'live',
    strikePrice,
    premium,
    daysToExpiry,
    impliedVol: marketIV,
    riskFreeRate,
    investmentAmount,
    isCall,
    stockPosition,
    optionPosition,
  };
  const trackingBlocked = !symbol ? 'Load a stock symbol to track this trade.'
    : isLoading ? 'You can track this trade once the price has loaded.'
      : quoteStatus === 'error' ? `There is no price for ${symbol} yet, so it can't be tracked.`
        : !canTrack(paperTrade) ? "These numbers can't be tracked. Check the prices, days and investment above."
          : null;

  // Arrow keys move between the tabs; Enter or Space opens one.
  const handleTabKeys = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const tabs = [...e.currentTarget.querySelectorAll('[role="tab"]')];
    tabs[(tabs.indexOf(document.activeElement) + step + tabs.length) % tabs.length].focus();
  };

  const handleOpenTrades = useCallback(() => openTab('trades'), [openTab]);

  const handleOpenTrade = useCallback((trade) => {
    applyState({
      symbol: trade.symbol,
      currentPrice: trade.entryPrice,
      strikePrice: trade.strikePrice,
      daysToExpiry: trade.daysToExpiry,
      marketIV: trade.impliedVol,
      riskFreeRate: trade.riskFreeRate,
      investmentAmount: trade.investmentAmount,
      isCall: trade.isCall,
      stockPosition: trade.stockPosition,
      optionPosition: trade.optionPosition,
      userExpectedMove: null,
      axisSettings: null,
    });
    window.scrollTo({ top: 0 });
  }, [applyState]);

  // Export handlers
  const handleExportPNG = useCallback(async () => {
    if (chartRef.current) {
      await exportToPNG(chartRef.current, `options-chart-${symbol || 'simulation'}.png`);
    }
  }, [symbol]);

  const handleExportCSV = useCallback(() => {
    exportToCSV(chartData, {
      currentPrice,
      strikePrice,
      daysToExpiry,
      impliedVol: marketIV,
      riskFreeRate,
      investmentAmount,
      isCall,
      stockPosition,
      optionPosition,
    }, `options-data-${symbol || 'simulation'}.csv`);
  }, [chartData, currentPrice, strikePrice, daysToExpiry, marketIV, riskFreeRate, investmentAmount, isCall, stockPosition, optionPosition, symbol]);

  const handleExportPDF = useCallback(async () => {
    await exportToPDF({
      params: {
        currentPrice,
        strikePrice,
        daysToExpiry,
        impliedVol: marketIV,
        riskFreeRate,
        investmentAmount,
        isCall,
        stockPosition,
        optionPosition,
      },
      stats,
      greeks,
    }, `options-report-${symbol || 'simulation'}.pdf`);
  }, [currentPrice, strikePrice, daysToExpiry, marketIV, riskFreeRate, investmentAmount, isCall, stockPosition, optionPosition, stats, greeks, symbol]);

  const handleCopyURL = useCallback(async () => {
    await copyShareableURL({
      currentPrice,
      strikePrice,
      daysToExpiry,
      impliedVol: marketIV,
      riskFreeRate,
      investmentAmount,
      isCall,
      symbol,
      stockPosition,
      optionPosition,
      userExpectedMove,
      targetPrice: target.price,
      targetDays: target.days ?? daysToExpiry,
    });
  }, [currentPrice, strikePrice, daysToExpiry, marketIV, riskFreeRate, investmentAmount, isCall, symbol, stockPosition, optionPosition, userExpectedMove, target]);

  // The same object until a number changes: the panel works out a lot from it.
  const targetSetup = useMemo(() => ({
    currentPrice, strikePrice, daysToExpiry, impliedVol: marketIV, riskFreeRate, premium, investmentAmount,
    isCall, stockPosition, optionPosition, sharesOwned, optionShares, totalPremium: totalPremiumPaid,
  }), [
    currentPrice, strikePrice, daysToExpiry, marketIV, riskFreeRate, premium, investmentAmount,
    isCall, stockPosition, optionPosition, sharesOwned, optionShares, totalPremiumPaid,
  ]);

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      {/* Auth Modal */}
      <AuthModal isOpen={showAuthModal} onClose={() => setShowAuthModal(false)} />

      {/* Header */}
      <header className="border-b border-gray-800 px-4 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-y-2">
          <div className="min-w-0 mr-3">
            <h1 className="text-base sm:text-xl font-bold">Stock vs Options Simulator</h1>
            <p className="text-gray-500 text-[11px] sm:text-xs hidden sm:block">Black-Scholes pricing • Log-normal distribution • Academic analysis</p>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <SavedSetups currentState={currentState} onLoadSetup={applyState} />
            <Link
              to="/volatility"
              className="px-2 sm:px-3 py-1.5 text-xs sm:text-sm bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              Volatility
            </Link>
            <Link
              to="/options"
              className="px-2 sm:px-3 py-1.5 text-xs sm:text-sm bg-purple-600 hover:bg-purple-500 rounded-lg transition-colors"
            >
              Options
            </Link>
            <Link
              to="/valuation"
              className="px-2 sm:px-3 py-1.5 text-xs sm:text-sm bg-green-600 hover:bg-green-500 rounded-lg transition-colors"
            >
              Valuation
            </Link>
            <UserMenu onOpenAuth={() => setShowAuthModal(true)} />
            <ExportMenu
              chartRef={chartRef}
              chartData={chartData}
              params={{ currentPrice, strikePrice, daysToExpiry, impliedVol: marketIV, riskFreeRate, investmentAmount, isCall }}
              stats={stats}
              onExportPNG={handleExportPNG}
              onExportCSV={handleExportCSV}
              onExportPDF={handleExportPDF}
              onCopyURL={handleCopyURL}
            />
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-2 sm:p-4">
        {/* Volatility Controls - Always visible at top (MARKET VIEW - read-only) */}
        <VolatilityControls
          marketIV={marketIV}
          marketExpectedMove={marketExpectedMove}
          userExpectedMove={userExpectedMove}
          userImpliedIV={userImpliedIV}
          daysToExpiry={daysToExpiry}
          currentPrice={currentPrice}
          pricingEdge={pricingEdge}
          pricingEdgePercent={pricingEdgePercent}
          selectedIVMethod={selectedIVMethod}
          onIVMethodChange={setSelectedIVMethod}
          allVolatilities={allVolatilities}
          isLoadingHistory={isLoadingHistory}
          historyError={historyError}
        />

        {/* Control Panel - now includes API Provider and Position Selectors */}
        <ControlPanel
          currentPrice={currentPrice}
          strikePrice={strikePrice}
          daysToExpiry={daysToExpiry}
          riskFreeRate={riskFreeRate}
          investmentAmount={investmentAmount}
          isCall={isCall}
          symbol={symbol}
          quoteStatus={quoteStatus}
          quoteName={quoteName}
          quoteChange={quoteChange}
          quoteChangePercent={quoteChangePercent}
          onCurrentPriceChange={handlePriceChange}
          onStrikePriceChange={setStrikePrice}
          onDaysToExpiryChange={setDaysToExpiry}
          onRiskFreeRateChange={setRiskFreeRate}
          onInvestmentAmountChange={setInvestmentAmount}
          onIsCallChange={setIsCall}
          onSymbolChange={handleSymbolChange}
          onLoadQuote={handleLoadQuote}
          isLoading={isLoading}
          lastUpdated={lastUpdated}
          presets={presets}
          onLoadPreset={handleLoadPreset}
          selectedProvider={selectedProvider}
          onProviderChange={setSelectedProvider}
          apiKeys={apiKeys}
          onApiKeyChange={setApiKeys}
          stockPosition={stockPosition}
          optionPosition={optionPosition}
          onStockPositionChange={setStockPosition}
          onOptionPositionChange={setOptionPosition}
        />

        {/* Option Pricing Summary */}
        <div className="bg-gray-900 rounded-lg p-3 mb-4 flex flex-wrap gap-4 justify-center text-sm">
          <div title="Current market price of the option">
            <span className="text-gray-400">{isCall ? 'Call' : 'Put'} Price:</span>{' '}
            <span className="text-yellow-400 font-bold">${premium}</span>
          </div>
          <div title="Value if exercised immediately">
            <span className="text-gray-400">Intrinsic:</span>{' '}
            <span className="text-green-400">${intrinsic}</span>
          </div>
          <div title="Premium above intrinsic value">
            <span className="text-gray-400">Time Value:</span>{' '}
            <span className="text-blue-400">${timeVal}</span>
          </div>
          <div title="Stock price needed to break even at expiration">
            <span className="text-gray-400">Breakeven:</span>{' '}
            <span className="text-orange-400 font-bold">${breakeven.toFixed(2)}</span>
          </div>
          <div title="Number of 100-share contracts">
            <span className="text-gray-400">Contracts:</span>{' '}
            <span className="text-purple-400">{contractsOwned}</span>
          </div>
          <div title={`Total premium ${optionPosition === 'long' ? 'paid' : 'received'} for all contracts`}>
            <span className="text-gray-400">{optionPosition === 'long' ? 'Total Cost' : 'Premium Received'}:</span>{' '}
            <span className={optionPosition === 'long' ? 'text-red-400' : 'text-green-400'}>${totalPremiumPaid.toLocaleString()}</span>
          </div>
          {overBudget && (
            <div role="status" className="basis-full p-2 bg-yellow-900/30 border border-yellow-500/50 rounded text-xs text-yellow-300 text-center">
              ${investmentAmount.toLocaleString()} doesn't cover one contract, which is ${totalPremiumPaid.toLocaleString()}.
              The option side shows one contract anyway, so the two sides don't use the same money.{' '}
              <button
                type="button"
                onClick={() => setInvestmentAmount(Math.ceil(totalPremiumPaid))}
                className="underline hover:text-yellow-100"
              >
                Set investment to ${Math.ceil(totalPremiumPaid).toLocaleString()}
              </button>
            </div>
          )}
          <TrackTradeBar trade={paperTrade} blocked={trackingBlocked} onOpenTrades={handleOpenTrades} />
        </div>

        {/* Axis Controls */}
        <AxisControls
          currentPrice={currentPrice}
          strikePrice={strikePrice}
          breakeven={breakeven}
          T={T}
          r={r}
          sigma={sigma}
          minPrice={minPrice}
          maxPrice={maxPrice}
          minPL={minPL}
          maxPL={maxPL}
          investmentAmount={investmentAmount}
          onMinPriceChange={handleManualMinPrice}
          onMaxPriceChange={handleManualMaxPrice}
          onMinPLChange={handleManualMinPL}
          onMaxPLChange={handleManualMaxPL}
        />

        {/* Main Charts */}
        <div ref={chartRef} className="mb-4">
          <ErrorBoundary scope="the charts">
            <Suspense fallback={<ChartsLoader />}>
              <div className="space-y-4">
                <PLChart
                  data={chartData}
                  currentPrice={currentPrice}
                  strikePrice={strikePrice}
                  breakeven={breakeven}
                  minPrice={minPrice}
                  maxPrice={maxPrice}
                  minPL={minPL}
                  maxPL={maxPL}
                  stockPosition={stockPosition}
                  optionPosition={optionPosition}
                  isCall={isCall}
                />

                <AnimatedPLChart
                  currentPrice={currentPrice}
                  strikePrice={strikePrice}
                  daysToExpiry={daysToExpiry}
                  r={r}
                  sigma={sigma}
                  isCall={isCall}
                  sharesOwned={sharesOwned}
                  optionShares={optionShares}
                  totalPremiumPaid={totalPremiumPaid}
                  minPrice={minPrice}
                  maxPrice={maxPrice}
                  minPL={minPL}
                  maxPL={maxPL}
                  stockPosition={stockPosition}
                  optionPosition={optionPosition}
                />

                <ProbabilityChart
                  data={probabilityData.data}
                  currentPrice={currentPrice}
                  breakeven={breakeven}
                  strikePrice={strikePrice}
                  T={T}
                  r={r}
                  sigma={sigma}
                  minPrice={probabilityData.minPrice}
                  maxPrice={probabilityData.maxPrice}
                  userExpectedMove={userExpectedMove}
                  marketExpectedMove={marketExpectedMove}
                  userImpliedIV={userImpliedIV}
                />
              </div>
            </Suspense>
          </ErrorBoundary>
        </div>

        {/* Tab Navigation */}
        <div ref={tabsRef} role="tablist" aria-label="Analysis sections" onKeyDown={handleTabKeys} className="flex flex-wrap gap-2 mb-4 border-b border-gray-800 pb-2">
          {[
            { id: 'analysis', label: 'Risk/Reward' },
            { id: 'target', label: 'Price Target' },
            { id: 'compare', label: 'Compare Strikes' },
            { id: 'greeks', label: 'Greeks' },
            { id: 'decay', label: 'Time Decay' },
            { id: 'scenarios', label: 'Scenarios' },
            { id: 'replay', label: 'Replay History' },
            { id: 'trades', label: 'My Trades' },
          ].map((tab) => (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-controls="tab-panel"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 text-sm rounded-t transition-colors ${
                activeTab === tab.id
                  ? 'bg-gray-800 text-white border-b-2 border-blue-500'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800/50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div role="tabpanel" id="tab-panel" aria-labelledby={`tab-${activeTab}`}>
        <ErrorBoundary key={activeTab} scope="this tab">
        {activeTab === 'analysis' && (
          <div className="space-y-4">
            <RiskRewardPanel
              stats={stats}
              investmentAmount={investmentAmount}
              totalPremiumPaid={totalPremiumPaid}
              currentPrice={currentPrice}
              strikePrice={strikePrice}
              premium={premium}
              sharesOwned={sharesOwned}
              optionShares={optionShares}
              isCall={isCall}
              marketIV={marketIV}
              daysToExpiry={daysToExpiry}
              userExpectedMove={userExpectedMove}
              onUserExpectedMoveChange={setUserExpectedMove}
              marketExpectedMove={marketExpectedMove}
              userImpliedIV={userImpliedIV}
              pricingEdge={pricingEdge}
              pricingEdgePercent={pricingEdgePercent}
              stockPosition={stockPosition}
              optionPosition={optionPosition}
            />
            <Suspense fallback={<TabLoader />}>
              <AIInterpretation
                symbol={symbol}
                currentPrice={currentPrice}
                strikePrice={strikePrice}
                premium={premium}
                breakeven={breakeven}
                daysToExpiry={daysToExpiry}
                impliedVol={marketIV}
                isCall={isCall}
                stockPosition={stockPosition}
                optionPosition={optionPosition}
                stats={stats}
                greeks={greeks}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'target' && (
          <Suspense fallback={<TabLoader />}>
            <PriceTargetPanel
              symbol={symbol}
              setup={targetSetup}
              target={target}
              onTargetChange={setTarget}
              onExtendExpiry={setDaysToExpiry}
              onCopyLink={handleCopyURL}
            />
          </Suspense>
        )}

        {activeTab === 'compare' && (
          <Suspense fallback={<TabLoader />}>
            <MultiStrikePanel
              currentPrice={currentPrice}
              daysToExpiry={daysToExpiry}
              marketIV={marketIV}
              sigma={sigma}
              riskFreeRate={riskFreeRate}
              investmentAmount={investmentAmount}
              isCall={isCall}
              optionPosition={optionPosition}
              minPrice={minPrice}
              maxPrice={maxPrice}
              userExpectedMove={userExpectedMove}
            />
          </Suspense>
        )}

        {activeTab === 'greeks' && (
          <GreeksPanel
            currentPrice={currentPrice}
            strikePrice={strikePrice}
            T={T}
            r={r}
            sigma={sigma}
            isCall={isCall}
            premium={premium}
            optionPosition={optionPosition}
          />
        )}

        {activeTab === 'decay' && (
          <Suspense fallback={<TabLoader />}>
            <TimeDecayChart
              currentPrice={currentPrice}
              strikePrice={strikePrice}
              daysToExpiry={daysToExpiry}
              r={r}
              sigma={sigma}
              isCall={isCall}
              premium={premium}
              optionShares={optionShares}
              optionPosition={optionPosition}
              minPrice={minPrice}
              maxPrice={maxPrice}
            />
          </Suspense>
        )}

        {activeTab === 'scenarios' && (
          <Suspense fallback={<TabLoader />}>
            {/* Starts over when what it compares with changes. */}
            <ScenarioPanel
              key={`${currentPrice} ${daysToExpiry} ${userImpliedIV}`}
              currentPrice={currentPrice}
              strikePrice={strikePrice}
              daysToExpiry={daysToExpiry}
              impliedVol={Math.round(userImpliedIV * 100) / 100}
              riskFreeRate={riskFreeRate}
              investmentAmount={investmentAmount}
              isCall={isCall}
              premium={premium}
              sharesOwned={sharesOwned}
              optionShares={optionShares}
              totalPremiumPaid={totalPremiumPaid}
              stockPosition={stockPosition}
              optionPosition={optionPosition}
            />
          </Suspense>
        )}

        {activeTab === 'replay' && (
          <Suspense fallback={<TabLoader />}>
            <ReplayPanel
              symbol={symbol}
              bars={historicalData.ohlcData}
              isLoading={isLoadingHistory}
              failed={!!historyError}
              onRetry={() => setHistoryAttempt((n) => n + 1)}
              setup={{
                currentPrice,
                strikePrice,
                daysToExpiry,
                riskFreeRate,
                investmentAmount,
                isCall,
                stockPosition,
                optionPosition,
              }}
            />
          </Suspense>
        )}

        {activeTab === 'trades' && (
          <Suspense fallback={<TabLoader />}>
            <TradesPanel provider={selectedProvider} apiKeys={apiKeys} onOpen={handleOpenTrade} />
          </Suspense>
        )}

        </ErrorBoundary>
        </div>

        {/* Footer */}
        <footer className="mt-8 pt-4 border-t border-gray-800 text-center text-xs text-gray-500">
          <p>
            Educational simulator for understanding stock vs options tradeoffs.
            Not financial advice. Past performance does not guarantee future results.
          </p>
          <p className="mt-1">
            Uses Black-Scholes model for pricing and log-normal distribution for probability analysis.
          </p>
          <div className="mt-4 pt-3 border-t border-gray-800">
            <p className="text-gray-400">
              Built by <span className="text-white font-medium">Mykolas Perevicius</span> in NYC
            </p>
            <div className="mt-2 flex justify-center gap-4 flex-wrap">
              <a
                href="mailto:perevicius.mykolas@gmail.com"
                className="text-blue-400 hover:text-blue-300 transition-colors"
              >
                Email
              </a>
              <a
                href="https://linkedin.com/in/mykolasperevicius"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 transition-colors"
              >
                LinkedIn
              </a>
              <a
                href="https://perevici.us"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 transition-colors"
              >
                Website
              </a>
              <a
                href="https://github.com/mykolas-perevicius"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 transition-colors"
              >
                GitHub
              </a>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
