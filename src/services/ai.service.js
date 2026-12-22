import axios from "axios";

const SNAPSHOT_LABELS = {
  AHigh: "52 Week High",
  ALow: "52 Week Low",
  AverageTradePrice: "Average Trade Price",
  BuyQuantity: "Buy Quantity",
  Exchange: "Exchange Code",
  ExchangeType: "Exchange Type",
  ExposureCategory: "Exposure Category",
  High: "Day High",
  LastQuantity: "Last Trade Quantity",
  LastTradeTime: "Last Trade Time",
  LastTradedPrice: "Last Traded Price (LTP)",
  Low: "Day Low",
  LowerCircuitLimit: "Lower Circuit Limit",
  MarketCapital: "Market Capital",
  NetChange: "Net Change",
  Open: "Open",
  OpenInterest: "Open Interest",
  PClose: "Previous Close",
  ScripCode: "Scrip Code",
  SellQuantity: "Sell Quantity",
  TotalBuyQuantity: "Total Buy Quantity",
  TotalSellQuantity: "Total Sell Quantity",
  UpperCircuitLimit: "Upper Circuit Limit",
  Volume: "Volume",
};

const formatSnapshotForPrompt = (snapshot = {}) => {
  return Object.entries(snapshot)
    .map(([key, value]) => `- ${SNAPSHOT_LABELS[key] || key}: ${value ?? "N/A"}`)
    .join("\n");
};

const formatCandlesForPrompt = (candles = [], timeframe = "60m") => {
  if (!Array.isArray(candles) || candles.length === 0) {
    return "No historical candle data available.";
  }

  const parsed = candles
    .map((c) => {
      if (!Array.isArray(c) || c.length < 5) return null;
      const [timestamp, open, high, low, close, volume] = c;
      return {
        timestamp,
        date: String(timestamp).slice(0, 10),
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: volume != null ? Number(volume) : null,
      };
    })
    .filter(Boolean);

  if (!parsed.length) {
    return "No historical candle data available.";
  }

  const closes = parsed.map((c) => c.close).filter(Number.isFinite);
  const highs = parsed.map((c) => c.high).filter(Number.isFinite);
  const lows = parsed.map((c) => c.low).filter(Number.isFinite);
  const volumes = parsed.map((c) => c.volume).filter(Number.isFinite);

  const periodHigh = highs.length ? Math.max(...highs) : "N/A";
  const periodLow = lows.length ? Math.min(...lows) : "N/A";
  const firstClose = closes.length ? closes[0] : "N/A";
  const lastClose = closes.length ? closes[closes.length - 1] : "N/A";
  const periodChangePct =
    closes.length > 1 && closes[0]
      ? (((closes[closes.length - 1] - closes[0]) / closes[0]) * 100).toFixed(2)
      : "N/A";
  const avgVolume = volumes.length
    ? Math.round(volumes.reduce((sum, v) => sum + v, 0) / volumes.length)
    : "N/A";

  const dailyMap = new Map();
  parsed.forEach((c) => {
    dailyMap.set(c.date, c);
  });
  const allDaily = Array.from(dailyMap.values());
  const dailyRows = allDaily
    .slice(-15)
    .map((c) => `${c.date}: close ${c.close}, volume ${c.volume ?? "N/A"}`);

  // Multi-horizon returns using daily closes
  const pctSince = (daysBack) => {
    if (allDaily.length <= daysBack) return "N/A";
    const oldClose = allDaily[allDaily.length - 1 - daysBack]?.close;
    const latestClose = allDaily[allDaily.length - 1]?.close;
    if (!oldClose || !Number.isFinite(oldClose) || !Number.isFinite(latestClose)) return "N/A";
    return `${(((latestClose - oldClose) / oldClose) * 100).toFixed(2)}%`;
  };

  // Monthly close checkpoints across the period
  const monthlyMap = new Map();
  allDaily.forEach((c) => {
    monthlyMap.set(c.date.slice(0, 7), c);
  });
  const monthlyRows = Array.from(monthlyMap.entries())
    .slice(-12)
    .map(([month, c]) => `${month}: close ${c.close}`);

  const latestVolume = parsed[parsed.length - 1]?.volume;
  const volumeRatio =
    latestVolume && typeof avgVolume === "number" && avgVolume > 0
      ? `${(latestVolume / avgVolume).toFixed(2)}x avg`
      : "N/A";

  const recentRows = parsed
    .slice(-12)
    .map((c) => `${c.timestamp}: O ${c.open} H ${c.high} L ${c.low} C ${c.close} V ${c.volume ?? "N/A"}`);

  return `
Timeframe: ${timeframe}
Total candles: ${parsed.length}
Period high: ${periodHigh}
Period low: ${periodLow}
First close: ${firstClose}
Last close: ${lastClose}
Period change %: ${periodChangePct}%
Returns: 5D ${pctSince(5)} | 1M ${pctSince(21)} | 3M ${pctSince(63)} | 6M ${pctSince(126)}
Average volume: ${avgVolume} (Latest candle volume: ${volumeRatio})

Monthly close trend (${monthlyRows.length} months):
${monthlyRows.join(" | ")}

Daily summary (most recent ${dailyRows.length} trading days):
${dailyRows.join("\n")}

Most recent ${recentRows.length} candles:
${recentRows.join("\n")}
`.trim();
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SHORT_TERM_OPTIONS = ["STRONG BUY", "BUY", "HOLD", "AVOID", "SELL"];
const LONG_TERM_OPTIONS = ["STRONG BUY", "BUY", "HOLD", "SELL"];
const CONFIDENCE_OPTIONS = ["VERY LOW", "LOW", "MEDIUM", "HIGH", "VERY HIGH"];
const BUYING_OPTIONS = ["STRONG BUY", "BUY", "WAIT", "AVOID"];
const SELLING_OPTIONS = ["HOLD", "PARTIAL SELL", "SELL", "STRONG SELL"];

const normalizeChoice = (value, allowed) => {
  if (value == null) return allowed.includes("HOLD") ? "HOLD" : allowed[0];

  const raw = String(value).trim().toUpperCase();
  if (!raw) return allowed.includes("HOLD") ? "HOLD" : allowed[0];

  // Exact match
  if (allowed.includes(raw)) return raw;

  // Model sometimes returns "SELL | AVOID | BUY" — pick the first valid option
  const parts = raw
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (allowed.includes(part)) return part;
  }

  // Fuzzy: find first allowed option that appears as a whole token in the string
  for (const option of allowed) {
    const re = new RegExp(`(?:^|[^A-Z])${option.replace(/\s+/g, "\\s+")}(?:[^A-Z]|$)`);
    if (re.test(raw)) return option;
  }

  return allowed.includes("HOLD") ? "HOLD" : allowed[0];
};

const sanitizeAIAnalysis = (parsed) => {
  if (!parsed || typeof parsed !== "object" || parsed.error) return parsed;

  const buyingRaw = parsed.buying && typeof parsed.buying === "object" ? parsed.buying : {};
  const sellingRaw = parsed.selling && typeof parsed.selling === "object" ? parsed.selling : {};

  const buyingReason =
    typeof buyingRaw.reason === "string" && buyingRaw.reason.trim()
      ? buyingRaw.reason.trim()
      : typeof parsed.reason === "string"
      ? parsed.reason.trim()
      : "";

  const sellingReason =
    typeof sellingRaw.reason === "string" && sellingRaw.reason.trim()
      ? sellingRaw.reason.trim()
      : typeof parsed.reason === "string"
      ? parsed.reason.trim()
      : "";

  return {
    ...parsed,
    buying: {
      signal: normalizeChoice(buyingRaw.signal ?? buyingRaw.short_term ?? parsed.short_term, BUYING_OPTIONS),
      short_term: normalizeChoice(buyingRaw.short_term ?? buyingRaw.signal ?? parsed.short_term, BUYING_OPTIONS),
      long_term: normalizeChoice(buyingRaw.long_term ?? buyingRaw.signal ?? parsed.long_term, BUYING_OPTIONS),
      confidence: normalizeChoice(buyingRaw.confidence ?? parsed.confidence, CONFIDENCE_OPTIONS),
      reason: buyingReason,
    },
    selling: {
      signal: normalizeChoice(sellingRaw.signal ?? sellingRaw.short_term ?? parsed.short_term, SELLING_OPTIONS),
      short_term: normalizeChoice(sellingRaw.short_term ?? sellingRaw.signal ?? parsed.short_term, SELLING_OPTIONS),
      long_term: normalizeChoice(sellingRaw.long_term ?? sellingRaw.signal ?? parsed.long_term, SELLING_OPTIONS),
      confidence: normalizeChoice(sellingRaw.confidence ?? parsed.confidence, CONFIDENCE_OPTIONS),
      reason: sellingReason,
    },
    short_term: normalizeChoice(parsed.short_term ?? buyingRaw.short_term, SHORT_TERM_OPTIONS),
    long_term: normalizeChoice(parsed.long_term ?? buyingRaw.long_term, LONG_TERM_OPTIONS),
    confidence: normalizeChoice(parsed.confidence ?? buyingRaw.confidence, CONFIDENCE_OPTIONS),
    reason:
      typeof parsed.reason === "string" && parsed.reason.trim()
        ? parsed.reason.trim()
        : `${buyingReason} ${sellingReason}`.trim(),
  };
};

const parseAIResponse = (raw = "") => {
  const cleaned = String(raw)
    .replace(/```json|```/gi, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  const jsonStr =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace, lastBrace + 1)
      : cleaned;

  try {
    return sanitizeAIAnalysis(JSON.parse(jsonStr));
  } catch {
    // Repair common minor LLM slip: missing closing quote before final "}"
    const repaired = jsonStr.replace(/([^"\\\s])\s*\}$/, '$1"}');
    try {
      return sanitizeAIAnalysis(JSON.parse(repaired));
    } catch {
      // Fallback: extract the 4 expected fields directly
      const shortTerm = cleaned.match(/"short_term"\s*:\s*"([^"]+)"/i)?.[1];
      const longTerm = cleaned.match(/"long_term"\s*:\s*"([^"]+)"/i)?.[1];
      const confidence = cleaned.match(/"confidence"\s*:\s*"([^"]+)"/i)?.[1];
      const reasonMatch = cleaned.match(/"reason"\s*:\s*"([\s\S]*?)(?:"\s*\}|\}\s*$)/i);
      const reason = reasonMatch?.[1]?.trim();

      if (shortTerm || longTerm || confidence || reason) {
        return sanitizeAIAnalysis({
          short_term: shortTerm,
          long_term: longTerm,
          confidence,
          reason: reason || "Analysis completed based on the available market data.",
        });
      }

      return {
        error: "Invalid JSON from AI",
        raw,
      };
    }
  }
};

const callGroq = async (content, retries = 2) => {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await axios.post(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
          messages: [{ role: "user", content }],
          temperature: 0.3,
          max_completion_tokens: 1024,
          reasoning_effort: "low",
        },
        {
          headers: {
            Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
            "Content-Type": "application/json",
          },
        }
      );

      return response.data?.choices?.[0]?.message?.content || "";
    } catch (error) {
      const groqError = error?.response?.data?.error;
      const isRateLimited = groqError?.code === "rate_limit_exceeded";
      const canRetry = attempt < retries && isRateLimited;

      if (!canRetry) throw error;

      const retryMatch = groqError?.message?.match(/try again in ([\d.]+)s/i);
      const waitMs = retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) + 500 : 3000;
      await sleep(waitMs);
    }
  }

  return "";
};

export const getAIAnalysisService = async (payload) => {
  try {
    const { name = "N/A", exchange = "N/A", snapshot = {}, candles = [], timeframe = "60m" } = payload;

    const pClose = Number(snapshot.PClose);
    const netChange = Number(snapshot.NetChange);
    const dayChangePerc = pClose ? ((netChange / pClose) * 100).toFixed(2) : "N/A";
    const isMCX = snapshot.Exchange === "M" || exchange === "MCX";

    const ltp = Number(snapshot.LastTradedPrice);
    const week52High = Number(snapshot.AHigh);
    const week52Low = Number(snapshot.ALow);
    const has52W =
      Number.isFinite(ltp) &&
      Number.isFinite(week52High) &&
      Number.isFinite(week52Low) &&
      week52High > week52Low;
    const rangePositionPct = has52W
      ? (((ltp - week52Low) / (week52High - week52Low)) * 100).toFixed(1)
      : "N/A";
    const pctBelow52WHigh =
      has52W && week52High > 0 ? (((week52High - ltp) / week52High) * 100).toFixed(1) : "N/A";
    const pctAbove52WLow =
      has52W && week52Low > 0 ? (((ltp - week52Low) / week52Low) * 100).toFixed(1) : "N/A";

    const content = `
You are a stock analysis assistant for a paper-trading learning app.

Analyze the stock using the given data and give a clear, decisive educational signal.

Stock Data:
- Name: ${name}
- Exchange: ${exchange}
- Day Change %: ${dayChangePerc}%
- 52-Week Range Position: ${rangePositionPct}% (0% = at 52W low, 100% = at 52W high)
- Distance from 52W High: ${pctBelow52WHigh}% below high
- Distance from 52W Low: ${pctAbove52WLow}% above low

Market Snapshot:
${formatSnapshotForPrompt(snapshot)}

Historical Candle Data:
${formatCandlesForPrompt(candles, timeframe)}

${isMCX ? `
Important:
- This is an MCX commodity contract.
- The contract has an expiry date in its symbol/name.
- After expiry, the contract will stop trading.
- For long-term recommendations, consider that the contract cannot be held beyond its expiry.
- Avoid giving STRONG BUY or BUY for long-term if the contract is close to expiry.
- Long-term recommendations for expiring contracts should be conservative.
` : ""}

Return STRICT JSON ONLY in this structure:

{
  "buying": {
    "short_term": "<ONE allowed buying value>",
    "long_term": "<ONE allowed buying value>",
    "confidence": "<ONE allowed confidence value>",
    "reason": "<2-3 simple sentences for someone thinking of BUYING this stock, ending with a clear action sentence like 'You should buy it.' or 'You should wait before buying.'>"
  },
  "selling": {
    "short_term": "<ONE allowed selling value>",
    "long_term": "<ONE allowed selling value>",
    "confidence": "<ONE allowed confidence value>",
    "reason": "<2-3 simple sentences for someone who ALREADY OWNS this stock, ending with a clear action sentence like 'You should hold onto it.' or 'You should sell it now.'>"
  }
}

Field rules (CRITICAL):
- buying.short_term and buying.long_term MUST each be exactly ONE of: "STRONG BUY", "BUY", "WAIT", "AVOID"
- selling.short_term and selling.long_term MUST each be exactly ONE of: "HOLD", "PARTIAL SELL", "SELL", "STRONG SELL"
- buying.confidence and selling.confidence MUST each be exactly ONE of: "VERY LOW", "LOW", "MEDIUM", "HIGH", "VERY HIGH"
- Never return multiple options joined by "|", commas, or any other separator.
- Never list alternatives. Pick a single final decision for each field.

Decision guidelines (be decisive — do NOT default to HOLD/WAIT/MEDIUM out of caution):
- Buying perspective (for new buyers — evaluate short_term = next few days, long_term = months):
  - STRONG BUY: Clear upward move with strong volume and room below the 52-week high, or strong recovery from near the 52-week low.
  - BUY: Attractive discount well below the 52-week high with stabilizing price, or steady upward trend.
  - WAIT: Price is flat/unclear or still settling after a drop — better to wait for a clearer sign.
  - AVOID: Stock is falling sharply day after day or stretched right at its 52-week high.
- Selling perspective (for existing holders — evaluate short_term = next few days, long_term = months):
  - HOLD: Price is trending up or deeply discounted near the 52-week low with room to recover.
  - PARTIAL SELL: Stock has risen well and is getting close to its 52-week high — taking some profit makes sense.
  - SELL: Clear recent downward slide with heavy selling activity or weakening trend.
  - STRONG SELL: Sharp, persistent collapse with accelerating losses and no sign of stabilizing.
- Confidence (use the full scale — do NOT default to MEDIUM):
  - VERY HIGH: Strong, unmistakable trend (1M/3M/1Y move > 20%) AND short_term and long_term point the same way with strong volume.
  - HIGH: Clear direction in the data (e.g. near 52W low/high or >10% recent move) with full 1-year candle history supporting the call.
  - MEDIUM: Short_term and long_term genuinely conflict (e.g. BUY vs SELL) or the stock is moving slowly in the middle of its 52-week range.
  - LOW: Price is choppy/flat with very small moves and weak volume, making the signal uncertain.
  - VERY LOW: Missing or very few historical candles (< 10 days of data).

Writing rules for "buying.reason" and "selling.reason":
- Keep each reason to 2-3 complete sentences (about 35-40 words each).
- Keep buying advice ONLY in buying.reason and selling advice ONLY in selling.reason — do not mix them.
- The FINAL sentence of buying.reason MUST be a clear, direct action statement for a buyer (for example: "You should purchase it now.", "You should wait before buying.", or "You should avoid buying it for now.").
- The FINAL sentence of selling.reason MUST be a clear, direct action statement for a holder (for example: "You should hold onto it for now.", "You should sell part of your position.", or "You should sell it now.").
- Mention key numbers from the data (like current price vs 52-week high/low, recent movement, or volume).
- Write in simple everyday English for someone new to stock investing.
- Do not promise or guarantee future returns.
- Avoid technical jargon: do not use words like RSI, MACD, support, resistance, breakout, momentum, volatility, trendline, fundamentals, indicators, bullish, bearish, liquidity, or chart patterns.
- Do not use bullet points, markdown, or extra text outside the JSON.
`;

    const response = await callGroq(content);

    const parsed = parseAIResponse(response);

    return {
      statusCode: 200,
      status: "SUCCESS",
      data: parsed,
    };
  } catch (error) {
    const groqError = error?.response?.data?.error;
    console.error("AI SERVICE ERROR:", groqError || error.message);

    if (groqError?.code === "rate_limit_exceeded") {
      return {
        statusCode: 429,
        status: "FAILED",
        message: "AI service is busy. Please try again in a moment.",
      };
    }

    return {
      statusCode: 500,
      status: "FAILED",
      message: "AI analysis failed",
    };
  }
};
