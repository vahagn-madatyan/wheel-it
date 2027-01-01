import { PRESETS, DEFAULT_WEIGHTS } from "./constants";
import { filterStocks } from "./filters";
import { scorePuts } from "./put-scoring";
import { computeDTE, scoreChain, selectBestExpiry, type ChainQuoteInput } from "./chain";
import type { FilterState, PutOption, StockResult } from "./types";

export interface ScreenMarketData {
  getStock(symbol: string): Promise<StockResult | null>;
  getExpirations(symbol: string): Promise<string[]>;
  getChainQuotes(
    symbol: string,
    expiry: string,
    right: "P" | "C",
  ): Promise<ChainQuoteInput[]>;
  getEarnings(symbol: string): Promise<{ date: string; daysAway: number } | null>;
}

export class ScreenDataMissing extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = "ScreenDataMissing";
  }
}

function presetFilters(name: string, buyingPower: number): FilterState {
  const preset = PRESETS[name] ?? PRESETS.moderate ?? PRESETS.conservative;
  if (!preset) {
    throw new ScreenDataMissing("screener preset missing; fail closed");
  }
  return {
    minPrice: preset.minPrice,
    maxPrice: preset.maxPrice,
    minMktCap: preset.minMktCap,
    maxMktCap: preset.maxMktCap,
    minVolume: preset.minVolume,
    maxPE: preset.maxPE,
    maxDebtEquity: preset.maxDebtEquity,
    minNetMargin: preset.minNetMargin,
    minSalesGrowth: preset.minSalesGrowth,
    minROE: preset.minROE,
    tickerUniverse: "custom",
    customTickers: "",
    minPremium: preset.minPremium,
    maxBP: buyingPower,
    targetDTE: Number(preset.targetDTE),
    targetDelta: Number(preset.targetDelta),
    minIVRank: preset.minIVRank,
    maxIVRank: preset.maxIVRank,
    requireDividends: preset.dividends,
    aboveSMA200: preset.sma200,
    excludeEarnings: preset.earnings,
    requireWeeklies: preset.weeklies,
    excludeRiskySectors: preset.riskySectors,
    weightPremium: preset.weightPremium ?? DEFAULT_WEIGHTS.weightPremium,
    weightLiquidity: preset.weightLiquidity ?? DEFAULT_WEIGHTS.weightLiquidity,
    weightStability: preset.weightStability ?? DEFAULT_WEIGHTS.weightStability,
    weightFundamentals: preset.weightFundamentals ?? DEFAULT_WEIGHTS.weightFundamentals,
  };
}

export async function runPutScreen(input: {
  symbols: string[];
  preset: string;
  buyingPower: number;
  market: ScreenMarketData;
  now?: Date;
}): Promise<{
  results: Array<StockResult & { chain?: { expiry: string; puts: PutOption[] } }>;
  skipped: Array<{ symbol: string; reason: string }>;
}> {
  const now = input.now ?? new Date();
  const filters = presetFilters(input.preset, input.buyingPower);
  const candidates: StockResult[] = [];
  const skipped: Array<{ symbol: string; reason: string }> = [];
  const earningsMap: Record<string, { date: string; daysAway: number }> = {};

  for (const raw of input.symbols) {
    const symbol = raw.trim().toUpperCase();
    if (!symbol) continue;
    const stock = await input.market.getStock(symbol);
    if (!stock || !(stock.price > 0)) {
      throw new ScreenDataMissing(`quote missing for ${symbol}; fail closed`);
    }
    const earnings = await input.market.getEarnings(symbol);
    if (!earnings) {
      throw new ScreenDataMissing(`earnings missing for ${symbol}; fail closed`);
    }
    earningsMap[symbol] = earnings;
    candidates.push(stock);
  }

  const scored = filterStocks(candidates, filters, earningsMap);
  const results = [];
  for (const stock of scored) {
    const expirations = await input.market.getExpirations(stock.symbol);
    if (expirations.length === 0) {
      throw new ScreenDataMissing(`option chain missing for ${stock.symbol}; fail closed`);
    }
    const expiry = selectBestExpiry(expirations, filters.targetDTE, now);
    if (!expiry) {
      throw new ScreenDataMissing(`no valid expiry for ${stock.symbol}; fail closed`);
    }
    const quotes = await input.market.getChainQuotes(stock.symbol, expiry, "P");
    if (quotes.length === 0) {
      throw new ScreenDataMissing(`put quotes missing for ${stock.symbol}; fail closed`);
    }
    const chain = scoreChain(
      stock.symbol,
      expirations,
      expiry,
      quotes,
      stock.price,
      filters.targetDelta,
      now,
    );
    results.push({ ...stock, chain: { expiry, puts: chain.puts } });
  }
  for (const stock of candidates) {
    if (!scored.some((row) => row.symbol === stock.symbol)) {
      skipped.push({ symbol: stock.symbol, reason: "filtered by preset" });
    }
  }
  return { results, skipped };
}

export async function runCallScreen(input: {
  symbol: string;
  costBasis: number;
  market: ScreenMarketData;
  now?: Date;
}): Promise<{
  symbol: string;
  cost_basis: number;
  expiry: string;
  calls: PutOption[];
}> {
  const now = input.now ?? new Date();
  const symbol = input.symbol.toUpperCase();
  const stock = await input.market.getStock(symbol);
  if (!stock || !(stock.price > 0)) {
    throw new ScreenDataMissing(`quote missing for ${symbol}; fail closed`);
  }
  const expirations = await input.market.getExpirations(symbol);
  const expiry = selectBestExpiry(expirations, 30, now);
  if (!expiry) {
    throw new ScreenDataMissing(`option chain missing for ${symbol}; fail closed`);
  }
  const quotes = await input.market.getChainQuotes(symbol, expiry, "C");
  if (quotes.length === 0) {
    throw new ScreenDataMissing(`call quotes missing for ${symbol}; fail closed`);
  }
  const dte = computeDTE(expiry, now);
  const calls = quotes
    .map((quote) => {
      const strikeMatch = /(\d{8})$/.exec(quote.symbol);
      const strike = strikeMatch?.[1] ? parseInt(strikeMatch[1], 10) / 1000 : 0;
      const mid = (quote.bid + quote.ask) / 2;
      return {
        symbol: quote.symbol,
        strike,
        bid: quote.bid,
        ask: quote.ask,
        mid,
        spread: quote.ask - quote.bid,
        spreadPct: mid > 0 ? ((quote.ask - quote.bid) / mid) * 100 : 999,
        volume: quote.volume,
        oi: quote.oi,
        delta: quote.delta,
        iv: quote.iv,
        last: quote.last,
        premYield: input.costBasis > 0 && mid > 0 ? (mid / input.costBasis) * (365 / dte) * 100 : 0,
        itm: stock.price > 0 && strike <= stock.price,
        dte,
        putScore: 0,
        rec: "",
      } satisfies PutOption;
    })
    .filter((row) => row.strike >= input.costBasis);
  if (calls.length === 0) {
    throw new ScreenDataMissing("no covered call at or above cost basis; fail closed");
  }
  return {
    symbol,
    cost_basis: input.costBasis,
    expiry,
    calls: scorePuts(calls, 0.25),
  };
}
