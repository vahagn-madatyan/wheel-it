import { ScreenDataMissing } from "./run";
import type { MarketCache, RateLimiter, StockReferenceSource } from "./sources";
import type { StockResult } from "./types";

const MASSIVE_BASE = "https://api.massive.com";
const FORBIDDEN_PATHS = ["/snapshot", "/v3/snapshot"];

interface DailyBar {
  t?: number;
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  v?: number;
}

export class MassiveStockSource implements StockReferenceSource {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly cache: MarketCache,
    private readonly limiter: RateLimiter,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getStock(symbol: string): Promise<StockResult | null> {
    if (!this.apiKey) {
      throw new ScreenDataMissing("Massive API key missing; fail closed");
    }
    const ticker = symbol.toUpperCase();
    const now = this.now();
    const cacheKey = `massive:stock:${ticker}`;
    const cached = await this.cache.get(cacheKey, now);
    if (cached) {
      return JSON.parse(cached) as StockResult;
    }

    const overview = await this.massiveGet(
      `/v3/reference/tickers/${encodeURIComponent(ticker)}`,
    );
    const details = (overview.results ?? null) as {
      name?: string;
      market_cap?: number;
      sic_description?: string;
      primary_exchange?: string;
    } | null;
    if (!details) {
      throw new ScreenDataMissing(`Massive reference missing for ${ticker}; fail closed`);
    }

    const to = now.toISOString().slice(0, 10);
    const from = new Date(now.getTime() - 400 * 86400000).toISOString().slice(0, 10);
    const aggs = await this.massiveGet(
      `/v2/aggs/ticker/${encodeURIComponent(ticker)}/range/1/day/${from}/${to}?adjusted=true&sort=asc&limit=50000`,
    );
    const bars = ((aggs.results ?? []) as DailyBar[]).filter(
      (bar) => Number(bar.c) > 0,
    );
    if (bars.length < 20) {
      throw new ScreenDataMissing(`Massive price history missing for ${ticker}; fail closed`);
    }

    const stock = stockFromBars(ticker, details, bars);
    await this.cache.set(
      cacheKey,
      JSON.stringify(stock),
      new Date(now.getTime() + 12 * 3600_000),
    );
    return stock;
  }

  private async massiveGet(path: string): Promise<Record<string, unknown>> {
    if (FORBIDDEN_PATHS.some((part) => path.includes(part))) {
      throw new ScreenDataMissing("Massive paid snapshot endpoint refused; fail closed");
    }
    const now = this.now();
    const allowed = await this.limiter.tryAcquire(now);
    if (!allowed) {
      throw new ScreenDataMissing(
        "Massive free plan rate limit reached; retry in a minute",
      );
    }
    const url = `${MASSIVE_BASE}${path}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
    } catch {
      throw new ScreenDataMissing("Massive request failed; fail closed");
    }
    if (response.status === 429) {
      throw new ScreenDataMissing(
        "Massive free plan rate limit reached; retry in a minute",
      );
    }
    if (response.status === 403) {
      throw new ScreenDataMissing("Massive endpoint not authorized; fail closed");
    }
    if (!response.ok) {
      throw new ScreenDataMissing(`Massive request failed (${response.status}); fail closed`);
    }
    return (await response.json()) as Record<string, unknown>;
  }
}

function stockFromBars(
  symbol: string,
  details: {
    name?: string;
    market_cap?: number;
    sic_description?: string;
    primary_exchange?: string;
  },
  bars: DailyBar[],
): StockResult {
  const last = bars[bars.length - 1]!;
  const prev = bars[bars.length - 2] ?? last;
  const closes = bars.map((bar) => Number(bar.c));
  const volumes = bars.map((bar) => Number(bar.v ?? 0));
  const window52 = bars.slice(-252);
  const highs = window52.map((bar) => Number(bar.h ?? bar.c));
  const lows = window52.map((bar) => Number(bar.l ?? bar.c));
  const high = Math.max(...highs);
  const low = Math.min(...lows);
  const highIdx = highs.lastIndexOf(high);
  const lowIdx = lows.lastIndexOf(low);
  const smaWindow = closes.slice(-200);
  const vol20 = volumes.slice(-20);
  const vol63 = volumes.slice(-63);
  const stock: StockResult = {
    symbol,
    name: details.name ?? symbol,
    price: Number(last.c),
    prevClose: Number(prev.c),
    dayChange: Number(last.c) - Number(prev.c),
    dayHigh: Number(last.h ?? last.c),
    dayLow: Number(last.l ?? last.c),
    marketCap: Number(details.market_cap ?? 0),
    pe: null,
    forwardPE: null,
    beta: null,
    dividendYield: 0,
    avgVolume: mean(vol20) / 1_000_000,
    avgVolume3M: mean(vol63) / 1_000_000,
    twoHundredDayAvg: smaWindow.length >= 200 ? mean(smaWindow) : 0,
    fiftyTwoWeekHigh: high,
    fiftyTwoWeekLow: low,
    fiftyTwoWeekHighDate: barDate(window52[highIdx]),
    fiftyTwoWeekLowDate: barDate(window52[lowIdx]),
    roe: null,
    revenueGrowth: null,
    netMargin: null,
    currentRatio: null,
    debtToEquity: null,
    source: "massive-free",
  };
  if (details.sic_description) stock.industry = details.sic_description;
  if (details.primary_exchange) stock.exchange = details.primary_exchange;
  return stock;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function barDate(bar: DailyBar | undefined): string {
  if (!bar?.t) return "";
  return new Date(bar.t).toISOString().slice(0, 10);
}
