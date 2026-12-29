import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  generateInterpretation,
  getFallbackInterpretation,
  isGroqConfigured,
  saveGroqApiKey,
  clearGroqApiKey,
  getGroqApiKey,
  loadApiKeys,
  isAIAvailable,
} from '../api/aiApi';

/**
 * AI-powered interpretation panel
 * Uses Gemini (free) with Groq fallback
 */
export default function AIInterpretation({
  symbol,
  currentPrice,
  strikePrice,
  premium,
  breakeven,
  daysToExpiry,
  impliedVol,
  isCall,
  stockPosition = 'long',
  optionPosition = 'long',
  stats,
  greeks,
}) {
  const [interpretation, setInterpretation] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [isConfigured, setIsConfigured] = useState(isGroqConfigured());
  const [provider, setProvider] = useState(null); // 'gemini', 'groq', or 'local'

  // Latest-request guard. Without this, clicking Generate, switching symbols
  // or strikes, then clicking Generate again can let the first (slow) call
  // win the race and leave stale interpretation text in place.
  const requestIdRef = useRef(0);

  // Check configuration on mount and load API keys
  useEffect(() => {
    loadApiKeys();
    setIsConfigured(isGroqConfigured());
  }, []);

  const analysisData = {
    symbol,
    currentPrice,
    strikePrice,
    premium,
    breakeven,
    daysToExpiry,
    impliedVol,
    isCall,
    stockPosition,
    optionPosition,
    stats,
    greeks,
  };

  const handleGenerate = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    setProvider(null);

    try {
      const result = await generateInterpretation(analysisData);
      if (reqId !== requestIdRef.current) return;
      setInterpretation(result.text);
      setProvider(result.provider);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setError(err.message);
      setInterpretation(getFallbackInterpretation(analysisData));
      setProvider('local');
    } finally {
      if (reqId === requestIdRef.current) setIsLoading(false);
    }
  }, [symbol, currentPrice, strikePrice, premium, breakeven, daysToExpiry, impliedVol, isCall, stockPosition, optionPosition, stats]);

  const handleSaveApiKey = () => {
    if (apiKeyInput.trim()) {
      saveGroqApiKey(apiKeyInput.trim());
      setIsConfigured(true);
      setShowApiKeyInput(false);
      setApiKeyInput('');
      setError(null);
    }
  };

  const handleClearApiKey = () => {
    clearGroqApiKey();
    setIsConfigured(false);
    setInterpretation(null);
  };

  // Simple markdown-like rendering
  const renderContent = (content) => {
    if (!content) return null;

    // Split by double newlines for paragraphs
    const lines = content.split('\n');

    return lines.map((line, idx) => {
      // Headers
      if (line.startsWith('## ')) {
        return (
          <h3 key={idx} className="text-lg font-semibold text-white mt-4 mb-2">
            {line.replace('## ', '')}
          </h3>
        );
      }
      if (line.startsWith('**') && line.endsWith('**')) {
        return (
          <p key={idx} className="font-semibold text-white mt-3 mb-1">
            {line.replace(/\*\*/g, '')}
          </p>
        );
      }
      // Bold text inline
      if (line.includes('**')) {
        const parts = line.split(/(\*\*.*?\*\*)/g);
        return (
          <p key={idx} className="text-gray-300 mb-2">
            {parts.map((part, i) => {
              if (part.startsWith('**') && part.endsWith('**')) {
                return (
                  <strong key={i} className="text-white">
                    {part.replace(/\*\*/g, '')}
                  </strong>
                );
              }
              return part;
            })}
          </p>
        );
      }
      // Bullet points
      if (line.startsWith('- ')) {
        return (
          <li key={idx} className="text-gray-300 ml-4 mb-1">
            {line.replace('- ', '')}
          </li>
        );
      }
      // Horizontal rule
      if (line === '---') {
        return <hr key={idx} className="border-gray-700 my-4" />;
      }
      // Empty line
      if (line.trim() === '') {
        return <div key={idx} className="h-2" />;
      }
      // Regular paragraph
      return (
        <p key={idx} className="text-gray-300 mb-2">
          {line}
        </p>
      );
    });
  };

  return (
    <div className="bg-gray-900 rounded-lg p-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold flex items-center gap-2">
          <span>🤖</span> AI Interpretation
          {provider && (
            <span className={`text-xs px-2 py-0.5 rounded ${
              provider === 'gemini' ? 'bg-blue-600' :
              provider === 'groq' ? 'bg-purple-600' :
              'bg-gray-600'
            }`}>
              {provider === 'gemini' ? 'Gemini' :
               provider === 'groq' ? 'Llama 3' :
               'Local'}
            </span>
          )}
        </h3>
        <div className="flex gap-2">
          {isConfigured ? (
            <button
              onClick={handleClearApiKey}
              className="text-xs px-2 py-1 bg-gray-700 hover:bg-gray-600 rounded text-gray-300"
              title="Remove API key"
            >
              ✓ API Key Set
            </button>
          ) : (
            <button
              onClick={() => setShowApiKeyInput(!showApiKeyInput)}
              className="text-xs px-2 py-1 bg-gray-700 hover:bg-gray-600 rounded text-gray-300"
            >
              Add API Key
            </button>
          )}
          <button
            onClick={handleGenerate}
            disabled={isLoading}
            className="px-3 py-1 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-600 rounded text-sm transition-colors flex items-center gap-2"
          >
            {isLoading ? (
              <>
                <span className="animate-spin">⏳</span> Analyzing...
              </>
            ) : (
              <>Generate Explanation</>
            )}
          </button>
        </div>
      </div>

      {/* API Key Input */}
      {showApiKeyInput && (
        <div className="mb-4 p-3 bg-gray-800 rounded">
          <p className="text-xs text-gray-400 mb-2">
            Get a free API key from{' '}
            <a
              href="https://console.groq.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-purple-400 hover:underline"
            >
              console.groq.com
            </a>{' '}
            - Groq offers fast, free inference with Llama 3 models.
          </p>
          <div className="flex gap-2">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Enter Groq API key (gsk_...)"
              className="flex-1 bg-gray-700 border border-gray-600 rounded px-3 py-1.5 text-sm"
              onKeyDown={(e) => e.key === 'Enter' && handleSaveApiKey()}
            />
            <button
              onClick={handleSaveApiKey}
              className="px-4 py-1.5 bg-green-600 hover:bg-green-500 rounded text-sm font-medium"
            >
              Save
            </button>
          </div>
          <p className="text-xs text-gray-500 mt-2">
            Your API key is stored locally in your browser and never sent to our servers.
          </p>
        </div>
      )}

      {/* Error display */}
      {error && (
        <div className="mb-4 p-3 bg-red-900/30 border border-red-500/30 rounded text-sm text-red-400">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* Interpretation display */}
      {interpretation ? (
        <div className="prose prose-invert prose-sm max-w-none">
          <div className="leading-relaxed">{renderContent(interpretation)}</div>
        </div>
      ) : (
        <div className="text-center py-8 text-gray-500">
          <div className="text-4xl mb-3">💡</div>
          <p>Click "Generate Explanation" to get an AI-powered interpretation</p>
          <p className="text-xs mt-2">
            Using Google Gemini (free) with Groq fallback
          </p>
        </div>
      )}

      {/* Disclaimer */}
      <div className="mt-4 pt-4 border-t border-gray-700">
        <p className="text-xs text-gray-500">
          <strong>Disclaimer:</strong> AI-generated content is for educational purposes only.
          Not financial advice. Always consult a qualified financial advisor before making
          investment decisions. Buying options risks the whole
          premium, and selling them can lose far more.
        </p>
      </div>
    </div>
  );
}
