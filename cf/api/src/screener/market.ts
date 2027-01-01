import type { StockResult } from "./types";
import type { ChainQuoteInput } from "./chain";
import type { ScreenMarketData } from "./run";
import { ScreenDataMissing } from "./run";

const LOCAL_STOCKS: Record<string, StockResult> = {
  AAPL: stock("AAPL", "Apple Inc.", 178.4, 42, 1.2, 2.1e12, 28, 0.55, 22, 190, 164),
  MSFT: stock("MSFT", "Microsoft Corp.", 412.2, 38, 0.9, 3.0e12, 34, 0.9, 18, 430, 360),
  GOOG: stock("GOOG", "Alphabet Inc.", 168.1, 55, 1.05, 2.1e12, 24, 0.4, 16, 180, 140),
  AMD: stock("AMD", "Advanced Micro Devices", 142.5, 48, 1.6, 2.3e11, 40, 0, 12, 160, 110),
  F: stock("F", "Ford Motor Co.", 11.8, 90, 1.4, 4.7e10, 12, 5.2, 8, 14, 9),
};

function stock(
  symbol: string,
  name: string,
  price: number,
  avgVolume: number,
  beta: number,
  marketCap: number,
  pe: number,
  dividendYield: number,
  twoHundredDayAvg: number,
  high: number,
  low: number,
): StockResult {
  return {
    symbol,
    name,
    price,
    prevClose: price - 0.8,
    dayChange: 0.45,
    dayHigh: price + 1.2,
    dayLow: price - 1.4,
    marketCap,
    pe,
    forwardPE: pe - 2,
    beta,
    dividendYield,
    avgVolume,
    avgVolume3M: avgVolume - 2,
    twoHundredDayAvg,
    fiftyTwoWeekHigh: high,
    fiftyTwoWeekLow: low,
    fiftyTwoWeekHighDate: "2026-11-01",
    fiftyTwoWeekLowDate: "2026-04-01",
    roe: 22,
    revenueGrowth: 8,
    netMargin: 18,
    currentRatio: 1.6,
    debtToEquity: 0.6,
    industry: "Consumer Electronics",
    source: "local-fake",
  };
}

function occ(root: string, expiry: string, right: "P" | "C", strike: number): string {
  const yymmdd = expiry.replace(/-/g, "").slice(2);
  const strikeCode = String(Math.round(strike * 1000)).padStart(8, "0");
  return `${root}${yymmdd}${right}${strikeCode}`;
}

function expiryFromNow(days: number, now: Date): string {
  return new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);
}

export class FakeScreenMarket implements ScreenMarketData {
  constructor(
    private readonly now: () => Date = () => new Date(),
    private readonly missing = new Set<string>(),
  ) {}

  markMissing(symbol: string): void {
    this.missing.add(symbol.toUpperCase());
  }

  async getStock(symbol: string): Promise<StockResult | null> {
    if (this.missing.has(symbol.toUpperCase())) return null;
    return LOCAL_STOCKS[symbol.toUpperCase()] ?? stock(symbol.toUpperCase(), symbol, 50, 8, 1, 2e10, 18, 1, 48, 60, 35);
  }

  async getExpirations(symbol: string): Promise<string[]> {
    if (this.missing.has(symbol.toUpperCase())) return [];
    const now = this.now();
    return [expiryFromNow(17, now), expiryFromNow(31, now), expiryFromNow(45, now)];
  }

  async getChainQuotes(
    symbol: string,
    expiry: string,
    right: "P" | "C",
  ): Promise<ChainQuoteInput[]> {
    const stockRow = await this.getStock(symbol);
    if (!stockRow) return [];
    const price = stockRow.price;
    const strikes =
      right === "P"
        ? [price * 0.85, price * 0.9, price * 0.95]
        : [price * 1.02, price * 1.05, price * 1.1];
    return strikes.map((raw, index) => {
      const strike = Math.round(raw);
      const delta = right === "P" ? -(0.18 + index * 0.04) : 0.18 + index * 0.04;
      const mid = right === "P" ? 1.15 + index * 0.2 : 1.05 + index * 0.15;
      return {
        symbol: occ(symbol.toUpperCase(), expiry, right, strike),
        bid: Number((mid - 0.02).toFixed(2)),
        ask: Number((mid + 0.02).toFixed(2)),
        delta,
        iv: 0.32,
        oi: 400 + index * 150,
        volume: 25 + index * 10,
        last: mid,
      };
    });
  }

  async getEarnings(symbol: string): Promise<{ date: string; daysAway: number } | null> {
    if (this.missing.has(symbol.toUpperCase())) return null;
    const date = expiryFromNow(40, this.now());
    return { date, daysAway: 40 };
  }
}

export class AlpacaScreenMarket implements ScreenMarketData {
  constructor(
    private readonly tradingBase: string,
    private readonly dataBase: string,
    private readonly headers: Record<string, string>,
    private readonly finnhubKey?: string,
  ) {}

  async getStock(symbol: string): Promise<StockResult | null> {
    const response = await fetch(
      `${this.dataBase.replace(/\/$/, "")}/v2/stocks/${encodeURIComponent(symbol)}/snapshot?feed=iex`,
      { headers: this.headers },
    );
    if (!response.ok) {
      throw new ScreenDataMissing(`stock snapshot failed for ${symbol}; fail closed`);
    }
    const body = (await response.json()) as {
      latestTrade?: { p?: number };
      dailyBar?: { c?: number; h?: number; l?: number; v?: number };
      prevDailyBar?: { c?: number };
    };
    const price = Number(body.latestTrade?.p ?? body.dailyBar?.c ?? 0);
    if (!(price > 0)) return null;
    return {
      symbol,
      name: symbol,
      price,
      prevClose: Number(body.prevDailyBar?.c ?? price),
      dayChange: 0,
      dayHigh: Number(body.dailyBar?.h ?? price),
      dayLow: Number(body.dailyBar?.l ?? price),
      marketCap: 0,
      pe: null,
      forwardPE: null,
      beta: null,
      dividendYield: 0,
      avgVolume: Number(body.dailyBar?.v ?? 0) / 1_000_000,
      avgVolume3M: 0,
      twoHundredDayAvg: 0,
      fiftyTwoWeekHigh: 0,
      fiftyTwoWeekLow: 0,
      fiftyTwoWeekHighDate: "",
      fiftyTwoWeekLowDate: "",
      roe: null,
      revenueGrowth: null,
      netMargin: null,
      currentRatio: null,
      debtToEquity: null,
      source: "alpaca-iex",
    };
  }

  async getExpirations(symbol: string): Promise<string[]> {
    const response = await fetch(
      `${this.tradingBase.replace(/\/$/, "")}/v2/options/contracts?underlying_symbols=${encodeURIComponent(symbol)}&status=active&limit=100`,
      { headers: this.headers },
    );
    if (!response.ok) {
      throw new ScreenDataMissing(`option contracts failed for ${symbol}; fail closed`);
    }
    const body = (await response.json()) as {
      option_contracts?: Array<{ expiration_date?: string }>;
    };
    return [...new Set((body.option_contracts ?? []).map((row) => String(row.expiration_date ?? "")).filter(Boolean))].sort();
  }

  async getChainQuotes(
    symbol: string,
    expiry: string,
    right: "P" | "C",
  ): Promise<ChainQuoteInput[]> {
    const response = await fetch(
      `${this.dataBase.replace(/\/$/, "")}/v1beta1/options/snapshots/${encodeURIComponent(symbol)}?feed=indicative&type=${right === "P" ? "put" : "call"}&expiration_date=${expiry}&limit=100`,
      { headers: this.headers },
    );
    if (!response.ok) {
      throw new ScreenDataMissing(`option snapshots failed for ${symbol}; fail closed`);
    }
    const body = (await response.json()) as {
      snapshots?: Record<
        string,
        {
          latestQuote?: { bp?: number; ap?: number };
          greeks?: { delta?: number };
          impliedVolatility?: number;
        }
      >;
    };
    return Object.entries(body.snapshots ?? {}).map(([occSymbol, snap]) => ({
      symbol: occSymbol,
      bid: Number(snap.latestQuote?.bp ?? 0),
      ask: Number(snap.latestQuote?.ap ?? 0),
      delta: snap.greeks?.delta ?? null,
      iv: snap.impliedVolatility ?? null,
      oi: 0,
      volume: 0,
      last: Number(snap.latestQuote?.bp ?? 0),
    }));
  }

  async getEarnings(symbol: string): Promise<{ date: string; daysAway: number } | null> {
    if (!this.finnhubKey) return null;
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
    const response = await fetch(
      `https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(this.finnhubKey)}`,
    );
    if (!response.ok) return null;
    const body = (await response.json()) as {
      earningsCalendar?: Array<{ date?: string; symbol?: string }>;
    };
    const row = (body.earningsCalendar ?? []).find(
      (item) => (item.symbol ?? "").toUpperCase() === symbol.toUpperCase(),
    );
    if (!row?.date) return null;
    const daysAway = Math.round(
      (Date.parse(`${row.date}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000,
    );
    return { date: row.date, daysAway };
  }
}
