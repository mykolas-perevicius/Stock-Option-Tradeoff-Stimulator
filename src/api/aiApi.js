/**
 * AI API Integration for Option Analysis Interpretation
 *
 * Provider hierarchy:
 * 1. Google Gemini (free tier - 15 RPM, 1M tokens/day)
 * 2. Groq with Llama 3 (if user has API key)
 * 3. Local fallback interpretation
 */

// API endpoints
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent';
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

// API keys stored in memory
let geminiApiKey = null;
let groqApiKey = null;

function sanitizeKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  // Reject the literal strings localStorage may have inherited from earlier
  // versions that called setItem with non-string values.
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  return trimmed;
}

// Load API keys from localStorage
export function loadApiKeys() {
  try {
    geminiApiKey = sanitizeKey(localStorage.getItem('gemini_api_key'));
    groqApiKey = sanitizeKey(localStorage.getItem('groq_api_key'));
  } catch {
    geminiApiKey = null;
    groqApiKey = null;
  }
}

// Save API keys
export function saveGeminiApiKey(key) {
  const clean = sanitizeKey(key);
  if (!clean) {
    clearGeminiApiKey();
    return;
  }
  try {
    localStorage.setItem('gemini_api_key', clean);
    geminiApiKey = clean;
  } catch {
    geminiApiKey = clean;
  }
}

export function saveGroqApiKey(key) {
  const clean = sanitizeKey(key);
  if (!clean) {
    clearGroqApiKey();
    return;
  }
  try {
    localStorage.setItem('groq_api_key', clean);
    groqApiKey = clean;
  } catch {
    groqApiKey = clean;
  }
}

// Clear API keys
export function clearGeminiApiKey() {
  localStorage.removeItem('gemini_api_key');
  geminiApiKey = null;
}

export function clearGroqApiKey() {
  localStorage.removeItem('groq_api_key');
  groqApiKey = null;
}

// Get API keys
export function getGeminiApiKey() {
  return geminiApiKey;
}

export function getGroqApiKey() {
  return groqApiKey;
}

// Check if AI is available
export function isAIAvailable() {
  return true; // Gemini works without key for basic use
}

/**
 * Generate AI interpretation with automatic fallback
 * Tries: Gemini -> Groq -> Local Fallback
 */
export async function generateInterpretation(analysisData) {
  const prompt = buildPrompt(analysisData);
  const systemPrompt = `You are a friendly financial educator explaining stock options to someone learning about investing.
Keep explanations clear, use analogies where helpful, and avoid jargon.
Focus on practical understanding rather than technical details.
Be concise - aim for 3-4 paragraphs maximum.
Use markdown formatting for emphasis and structure.
Do not give specific investment advice or recommendations.
Always remind the reader this is educational content, not financial advice.`;

  // 1. Try the shared server-side proxy (free for all users, single shared key)
  try {
    const result = await callServerProxy(prompt, systemPrompt);
    return { text: result, provider: 'gemini' };
  } catch (proxyError) {
    console.warn('Server AI proxy failed:', proxyError.message);
  }

  // 2. Try direct Gemini if the user added their own key
  if (geminiApiKey) {
    try {
      const result = await callGemini(prompt, systemPrompt);
      return { text: result, provider: 'gemini' };
    } catch (geminiError) {
      console.warn('Direct Gemini failed:', geminiError.message);
    }
  }

  // 3. Try Groq if user added a key
  if (groqApiKey) {
    try {
      const result = await callGroq(prompt, systemPrompt);
      return { text: result, provider: 'groq' };
    } catch (groqError) {
      console.warn('Groq failed:', groqError.message);
    }
  }

  // 4. Local rule-based fallback (always works)
  return {
    text: getFallbackInterpretation(analysisData),
    provider: 'local',
  };
}

async function callServerProxy(prompt, systemPrompt) {
  const r = await fetch('/api/ai-interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, systemPrompt }),
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) {
    throw new Error(`Server AI proxy: ${r.status}`);
  }
  const data = await r.json();
  if (!data?.text) throw new Error('Empty server proxy response');
  return data.text;
}

/**
 * Call Google Gemini API
 */
async function callGemini(prompt, systemPrompt) {
  const url = geminiApiKey
    ? `${GEMINI_API_URL}?key=${geminiApiKey}`
    : GEMINI_API_URL;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: `${systemPrompt}\n\n${prompt}`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 600,
        topP: 0.95,
        topK: 40,
      },
      safetySettings: [
        {
          category: 'HARM_CATEGORY_HARASSMENT',
          threshold: 'BLOCK_ONLY_HIGH',
        },
        {
          category: 'HARM_CATEGORY_HATE_SPEECH',
          threshold: 'BLOCK_ONLY_HIGH',
        },
        {
          category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT',
          threshold: 'BLOCK_ONLY_HIGH',
        },
        {
          category: 'HARM_CATEGORY_DANGEROUS_CONTENT',
          threshold: 'BLOCK_ONLY_HIGH',
        },
      ],
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) {
      throw new Error('Gemini API key invalid or not authorized');
    }
    if (response.status === 429) {
      throw new Error('Gemini rate limit exceeded');
    }
    throw new Error(error.error?.message || `Gemini API error: ${response.status}`);
  }

  const data = await response.json();

  // Surface safety blocks distinctly from "no response" so the caller can show
  // a meaningful message rather than silently falling through to the next
  // provider.
  if (data.promptFeedback?.blockReason) {
    throw new Error(`Gemini blocked prompt: ${data.promptFeedback.blockReason}`);
  }
  const candidate = data.candidates?.[0];
  if (candidate?.finishReason === 'SAFETY' || candidate?.finishReason === 'RECITATION') {
    throw new Error(`Gemini stopped: ${candidate.finishReason}`);
  }

  // Extract text from Gemini response
  const text = candidate?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('No response from Gemini');
  }

  return text;
}

/**
 * Call Groq API with Llama 3
 */
async function callGroq(prompt, systemPrompt) {
  if (!groqApiKey) {
    throw new Error('Groq API key not configured');
  }

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${groqApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'llama3-8b-8192',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      temperature: 0.7,
      max_tokens: 600,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 401) {
      throw new Error('Invalid Groq API key');
    }
    if (response.status === 429) {
      throw new Error('Groq rate limit exceeded');
    }
    throw new Error(error.error?.message || `Groq API error: ${response.status}`);
  }

  const data = await response.json();
  const text = data.choices?.[0]?.message?.content;
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new Error('Empty response from Groq');
  }
  return text;
}

/**
 * Build the prompt for the AI
 */
function buildPrompt(data) {
  const {
    symbol,
    currentPrice,
    strikePrice,
    premium,
    breakeven,
    daysToExpiry,
    impliedVol,
    isCall,
    stats,
  } = data;
  const isSold = data.optionPosition === 'short';
  const stockIsShort = data.stockPosition === 'short';

  const optionType = isCall ? 'call' : 'put';
  const profitsWhen = isSold
    ? `stay ${isCall ? 'below' : 'above'}`
    : `${isCall ? 'rise above' : 'fall below'}`;
  const maxLoss = stats.optionMaxLoss === null ? 'Unlimited' : `$${Math.abs(stats.optionMaxLoss)}`;

  let moneyness;
  if (isCall) {
    moneyness = strikePrice > currentPrice ? 'out-of-the-money' : strikePrice < currentPrice ? 'in-the-money' : 'at-the-money';
  } else {
    moneyness = strikePrice < currentPrice ? 'out-of-the-money' : strikePrice > currentPrice ? 'in-the-money' : 'at-the-money';
  }

  return `Please explain this ${optionType} option analysis in plain English for someone learning about options:

**Setup:**
- Stock: ${symbol || 'Example Stock'} at $${currentPrice}
- Option: ${isSold ? 'SOLD' : 'BOUGHT'} ${optionType.toUpperCase()} with $${strikePrice} strike (${moneyness})
- Premium: $${premium} per share ($${(premium * 100).toFixed(0)} per contract)
- Days to Expiration: ${daysToExpiry}
- Implied Volatility: ${impliedVol}%

**Key Numbers:**
- Compared with: ${stockIsShort ? 'shorting' : 'buying'} the stock
- Breakeven Price: $${breakeven.toFixed(2)} (stock must ${profitsWhen} this to profit)
- Probability option makes money: ${stats.optionProfitProb}%
- Probability stock makes money: ${stats.stockWinProb}%
- Option Expected Value: $${stats.optionEV}
- Stock Expected Value: $${stats.stockEV}
- Max option loss: ${maxLoss}

Please explain:
1. What this position means in simple terms (like explaining to a friend)
2. The main tradeoff between this option position and ${stockIsShort ? 'shorting' : 'buying'} the stock
3. What needs to happen for this to be profitable
4. One key insight or thing to watch out for

Keep it friendly and educational!`;
}

/** The fallback text for an option that was sold, not bought. */
function getSellerInterpretation({ stats, isCall, strikePrice, currentPrice, breakeven, daysToExpiry, premium, impliedVol }, stockSide) {
  const movePercent = (Math.abs(breakeven - currentPrice) / currentPrice * 100).toFixed(1);
  const worstCase = isCall
    ? 'Losses have **no limit**, because the stock can keep rising'
    : `The most you can lose is **$${Math.abs(stats.optionMaxLoss).toLocaleString('en-US')}**, if the stock falls to zero`;

  return `## Understanding This Sold ${isCall ? 'Call' : 'Put'}

**What You're Selling:** You collect $${premium} per share now (the "premium"). In return, you may have to ${isCall ? 'sell' : 'buy'} the stock at $${strikePrice} at any time in the next ${daysToExpiry} days.

**The Key Tradeoff:**
- The sale has a **${stats.optionProfitProb}% chance** of being profitable
- ${stockSide} the stock directly has a **${stats.stockWinProb}% chance** of profit
- The most you can make is the premium. ${worstCase}

**To Make Money:** The stock needs to stay ${isCall ? 'below' : 'above'} $${breakeven.toFixed(2)} until expiration. That leaves room for a **${movePercent}% ${isCall ? 'rise' : 'fall'}** from the current price of $${currentPrice}.

**Key Insight:** The market is pricing in about ${(impliedVol * Math.sqrt(daysToExpiry / 365)).toFixed(1)}% worth of expected movement (based on ${impliedVol}% IV). A bigger move than that works against a seller.

---
*This is educational content generated locally. AI analysis is currently unavailable.*`;
}

/**
 * Fallback interpretation when APIs are unavailable
 */
export function getFallbackInterpretation(analysisData) {
  const { stats, isCall, strikePrice, currentPrice, breakeven, daysToExpiry, premium, impliedVol } = analysisData;
  const stockSide = analysisData.stockPosition === 'short' ? 'Shorting' : 'Buying';
  if (analysisData.optionPosition === 'short') return getSellerInterpretation(analysisData, stockSide);

  const direction = isCall ? 'rise' : 'fall';
  const aboveBelow = isCall ? 'above' : 'below';
  const moveNeeded = Math.abs(breakeven - currentPrice);
  const movePercent = (moveNeeded / currentPrice * 100).toFixed(1);

  return `## Understanding This ${isCall ? 'Call' : 'Put'} Option

**What You're Buying:** This option gives you the right to ${isCall ? 'buy' : 'sell'} the stock at $${strikePrice} anytime in the next ${daysToExpiry} days. For this right, you pay $${premium} per share upfront (the "premium").

**The Key Tradeoff:**
- The option has a **${stats.optionProfitProb}% chance** of being profitable
- ${stockSide} the stock directly has a **${stats.stockWinProb}% chance** of profit
- A bought option has **limited risk**: you can only lose the premium paid

**To Make Money:** The stock needs to ${direction} ${aboveBelow} $${breakeven.toFixed(2)} by expiration. That's a **${movePercent}% move** from the current price of $${currentPrice}.

**Key Insight:** The market is pricing in about ${(impliedVol * Math.sqrt(daysToExpiry/365)).toFixed(1)}% worth of expected movement (based on ${impliedVol}% IV). If you think the stock will move more than this, the option may be underpriced. If you think it will move less, the option may be overpriced.

---
*This is educational content generated locally. AI analysis is currently unavailable.*`;
}

// Legacy exports for backwards compatibility
export { loadApiKeys as loadGroqApiKey };
export function isGroqConfigured() {
  return !!groqApiKey;
}
export function setGroqApiKey(key) {
  saveGroqApiKey(key);
}
