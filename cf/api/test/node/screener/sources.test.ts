import { describe, expect, it } from "vitest";
import { AlpacaOptionsSource } from "../../../src/screener/alpaca-options";
import { FinnhubEarningsSource } from "../../../src/screener/finnhub";
import { MassiveStockSource } from "../../../src/screener/massive";
import { CompositeScreenMarket, FakeScreenMarket } from "../../../src/screener/market";
import { runCallScreen, runPutScreen } from "../../../src/screener/run";
import {
  MemoryMarketCache,
  MemoryRateLimiter,
} from "../../../src/screener/sources";

const NOW = new Date("2026-06-15T20:00:00Z");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function dailyBars(count: number, close = 12): Array<Record<string, number>> {
  return Array.from({ length: count }, (_, index) => ({
    t: Date.parse("2026-01-02T00:00:00Z") + index * 86400000,
    o: close,
    h: close + 0.4,
    l: close - 0.4,
    c: close,
    v: 8_000_000,
  }));
}

describe("free-tier screener sources", () => {
  it("loads Massive reference and daily aggregates and never calls a snapshot endpoint", async () => {
    const urls: string[] = [];
    const source = new MassiveStockSource(
      "MASSIVE_TEST",
      new MemoryMarketCache(),
      new MemoryRateLimiter(5, 60_000),
      async (input) => {
        const url = String(input);
        urls.push(url);
        if (url.includes("/v3/reference/tickers/F")) {
          return jsonResponse({
            results: { name: "Ford Motor Co.", market_cap: 47_000_000_000, sic_description: "MOTOR VEHICLES" },
          });
        }
        if (url.includes("/v2/aggs/ticker/F/range/1/day/")) {
          return jsonResponse({ results: dailyBars(220, 11.8) });
        }
        return jsonResponse({ error: "unexpected" }, 500);
      },
      () => NOW,
    );
    const stock = await source.getStock("F");
    expect(stock?.price).toBe(11.8);
    expect(stock?.source).toBe("massive-free");
    expect(stock?.twoHundredDayAvg).toBeGreaterThan(0);
    expect(urls.every((url) => new URL(url).origin === "https://api.massive.com")).toBe(true);
    expect(urls.some((url) => new URL(url).pathname.includes("/snapshot"))).toBe(false);
    expect(
      urls.some((url) => {
        const path = new URL(url).pathname;
        return path === "/v3/snapshot/options" || path.startsWith("/v3/snapshot/options/");
      }),
    ).toBe(false);
  });

  it("serves a cached Massive stock without spending another free-plan request", async () => {
    let calls = 0;
    const cache = new MemoryMarketCache();
    const limiter = new MemoryRateLimiter(5, 60_000);
    const fetchImpl: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.includes("/v3/reference/tickers/")) {
        return jsonResponse({ results: { name: "Ford", market_cap: 1e10 } });
      }
      return jsonResponse({ results: dailyBars(40, 11.8) });
    };
    const source = new MassiveStockSource("MASSIVE_TEST", cache, limiter, fetchImpl, () => NOW);
    await source.getStock("F");
    await source.getStock("F");
    expect(calls).toBe(2);
  });

  it("fails closed when the Massive free plan is rate-limited", async () => {
    const source = new MassiveStockSource(
      "MASSIVE_TEST",
      new MemoryMarketCache(),
      new MemoryRateLimiter(5, 60_000),
      async () => jsonResponse({ status: "ERROR" }, 429),
      () => NOW,
    );
    await expect(source.getStock("F")).rejects.toThrow(/rate limit reached/);
  });

  it("fails closed after five Massive requests in a minute", async () => {
    const limiter = new MemoryRateLimiter(5, 60_000);
    const source = new MassiveStockSource(
      "MASSIVE_TEST",
      new MemoryMarketCache(),
      limiter,
      async (input) => {
        const url = String(input);
        if (url.includes("/v3/reference/tickers/")) {
          return jsonResponse({ results: { name: "X", market_cap: 1e10 } });
        }
        return jsonResponse({ results: dailyBars(40, 20) });
      },
      () => NOW,
    );
    await source.getStock("AAA");
    await source.getStock("BBB");
    await expect(source.getStock("CCC")).rejects.toThrow(/rate limit reached/);
  });

  it("reads Alpaca indicative option snapshots with the paper key headers", async () => {
    const urls: string[] = [];
    const source = new AlpacaOptionsSource(
      "https://paper-api.alpaca.markets",
      "https://data.alpaca.markets",
      { "APCA-API-KEY-ID": "PK", "APCA-API-SECRET-KEY": "SK" },
      new MemoryMarketCache(),
      async (input, init) => {
        const url = String(input);
        urls.push(url);
        const headers = new Headers(init?.headers);
        expect(headers.get("APCA-API-KEY-ID")).toBe("PK");
        if (url.includes("/v2/options/contracts")) {
          return jsonResponse({
            option_contracts: [{ expiration_date: "2026-07-17" }],
          });
        }
        return jsonResponse({
          snapshots: {
            F260717P00010000: {
              latestQuote: { bp: 0.2, ap: 0.24 },
              greeks: { delta: -0.22 },
              impliedVolatility: 0.3,
              openInterest: 500,
              dailyBar: { v: 40, c: 0.22 },
            },
          },
        });
      },
      () => NOW,
    );
    expect(await source.getExpirations("F")).toEqual(["2026-07-17"]);
    const quotes = await source.getChainQuotes("F", "2026-07-17", "P");
    expect(quotes[0]?.delta).toBe(-0.22);
    expect(urls.some((url) => new URL(url).searchParams.get("feed") === "indicative")).toBe(true);
    expect(urls.every((url) => new URL(url).hostname !== "api.massive.com")).toBe(true);
    expect(
      urls.every((url) => {
        const host = new URL(url).hostname;
        return host === "paper-api.alpaca.markets" || host === "data.alpaca.markets";
      }),
    ).toBe(true);
  });

  it("fails closed when Finnhub is missing or rate-limited", async () => {
    const missing = new FinnhubEarningsSource(undefined, new MemoryMarketCache(), fetch, () => NOW);
    await expect(missing.getEarnings("F")).rejects.toThrow(/Finnhub API key missing/);
    const limited = new FinnhubEarningsSource(
      "FINN",
      new MemoryMarketCache(),
      async () => jsonResponse({}, 429),
      () => NOW,
    );
    await expect(limited.getEarnings("F")).rejects.toThrow(/Finnhub rate limit/);
  });

  it("returns null when Finnhub has no earnings row so the screen can fail closed", async () => {
    const source = new FinnhubEarningsSource(
      "FINN",
      new MemoryMarketCache(),
      async () => jsonResponse({ earningsCalendar: [] }),
      () => NOW,
    );
    await expect(source.getEarnings("F")).resolves.toBeNull();
    const market = new CompositeScreenMarket(
      {
        getStock: async () => ({
          symbol: "F",
          name: "Ford",
          price: 11.8,
          prevClose: 11.7,
          dayChange: 0.1,
          dayHigh: 12,
          dayLow: 11.5,
          marketCap: 4.7e10,
          pe: 12,
          forwardPE: 11,
          beta: 1.4,
          dividendYield: 5,
          avgVolume: 90,
          avgVolume3M: 80,
          twoHundredDayAvg: 11,
          fiftyTwoWeekHigh: 14,
          fiftyTwoWeekLow: 9,
          fiftyTwoWeekHighDate: "2026-11-01",
          fiftyTwoWeekLowDate: "2026-04-01",
          roe: 12,
          revenueGrowth: 4,
          netMargin: 8,
          currentRatio: 1.2,
          debtToEquity: 0.8,
          source: "test",
        }),
      },
      {
        getExpirations: async () => ["2026-07-17"],
        getChainQuotes: async () => [],
      },
      source,
    );
    await expect(
      runPutScreen({
        symbols: ["F"],
        preset: "moderate",
        buyingPower: 20000,
        market,
        now: NOW,
      }),
    ).rejects.toThrow(/earnings missing for F/);
  });

  it("fails the put screen closed when a source cannot supply a quote", async () => {
    const market = new CompositeScreenMarket(
      { getStock: async () => null },
      {
        getExpirations: async () => ["2026-07-17"],
        getChainQuotes: async () => [],
      },
      { getEarnings: async () => ({ date: "2026-08-01", daysAway: 40 }) },
    );
    await expect(
      runPutScreen({
        symbols: ["F"],
        preset: "moderate",
        buyingPower: 20000,
        market,
        now: NOW,
      }),
    ).rejects.toThrow(/quote missing for F/);
  });

  it("lets default put and call screens pass free-plan names whose fundamentals are null", async () => {
    const market = new FakeScreenMarket(() => NOW);
    const stock = await market.getStock("F");
    expect(stock?.pe).toBeNull();
    expect(stock?.roe).toBeNull();
    expect(stock?.netMargin).toBeNull();
    expect(stock?.dividendYield).toBe(0);
    expect(stock?.beta).toBeNull();
    const puts = await runPutScreen({
      symbols: ["F"],
      preset: "moderate",
      buyingPower: 10000,
      market,
      now: NOW,
    });
    expect(puts.results.map((row) => row.symbol)).toEqual(["F"]);
    const calls = await runCallScreen({
      symbol: "AAPL",
      costBasis: 172.5,
      market,
      now: NOW,
    });
    expect(calls.calls.length).toBeGreaterThan(0);
  });

  it("still excludes free-plan names with earnings inside the safety window", async () => {
    const inner = new FakeScreenMarket(() => NOW);
    const market = new CompositeScreenMarket(
      { getStock: (symbol) => inner.getStock(symbol) },
      {
        getExpirations: (symbol) => inner.getExpirations(symbol),
        getChainQuotes: (symbol, expiry, right) => inner.getChainQuotes(symbol, expiry, right),
      },
      { getEarnings: async () => ({ date: "2026-06-20", daysAway: 5 }) },
    );
    const puts = await runPutScreen({
      symbols: ["F"],
      preset: "moderate",
      buyingPower: 10000,
      market,
      now: NOW,
    });
    expect(puts.results).toEqual([]);
    expect(puts.skipped).toEqual([{ symbol: "F", reason: "filtered by preset" }]);
  });

  it("fails the put screen closed when the option chain is missing", async () => {
    const inner = new FakeScreenMarket(() => NOW);
    const market = new CompositeScreenMarket(
      { getStock: (symbol) => inner.getStock(symbol) },
      {
        getExpirations: async () => [],
        getChainQuotes: async () => [],
      },
      { getEarnings: (symbol) => inner.getEarnings(symbol) },
    );
    await expect(
      runPutScreen({
        symbols: ["F"],
        preset: "moderate",
        buyingPower: 10000,
        market,
        now: NOW,
      }),
    ).rejects.toThrow(/option chain missing for F/);
  });

  it("fails the call screen closed when call quotes are missing", async () => {
    const inner = new FakeScreenMarket(() => NOW);
    const market = new CompositeScreenMarket(
      { getStock: (symbol) => inner.getStock(symbol) },
      {
        getExpirations: (symbol) => inner.getExpirations(symbol),
        getChainQuotes: async () => [],
      },
      { getEarnings: (symbol) => inner.getEarnings(symbol) },
    );
    await expect(
      runCallScreen({
        symbol: "AAPL",
        costBasis: 172.5,
        market,
        now: NOW,
      }),
    ).rejects.toThrow(/call quotes missing for AAPL/);
  });
});
