import { ScreenDataMissing } from "./run";
import type { ChainQuoteInput } from "./chain";
import type { MarketCache, OptionsMarketSource } from "./sources";

export class AlpacaOptionsSource implements OptionsMarketSource {
  constructor(
    private readonly tradingBase: string,
    private readonly dataBase: string,
    private readonly headers: Record<string, string>,
    private readonly cache: MarketCache,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getExpirations(symbol: string): Promise<string[]> {
    const ticker = symbol.toUpperCase();
    const cacheKey = `alpaca:expiries:${ticker}`;
    const cached = await this.cache.get(cacheKey, this.now());
    if (cached) {
      return JSON.parse(cached) as string[];
    }
    const expiries = new Set<string>();
    let pageToken = "";
    for (let page = 0; page < 5; page += 1) {
      const url =
        `${this.tradingBase.replace(/\/$/, "")}/v2/options/contracts` +
        `?underlying_symbols=${encodeURIComponent(ticker)}&status=active&limit=100` +
        (pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : "");
      const body = await this.alpacaGet(url, `option contracts failed for ${ticker}; fail closed`);
      for (const row of (body.option_contracts ?? []) as Array<{ expiration_date?: string }>) {
        if (row.expiration_date) expiries.add(row.expiration_date);
      }
      pageToken = String(body.next_page_token ?? "");
      if (!pageToken) break;
    }
    const list = [...expiries].sort();
    if (list.length === 0) {
      throw new ScreenDataMissing(`option chain missing for ${ticker}; fail closed`);
    }
    await this.cache.set(
      cacheKey,
      JSON.stringify(list),
      new Date(this.now().getTime() + 6 * 3600_000),
    );
    return list;
  }

  async getChainQuotes(
    symbol: string,
    expiry: string,
    right: "P" | "C",
  ): Promise<ChainQuoteInput[]> {
    const ticker = symbol.toUpperCase();
    const cacheKey = `alpaca:chain:${ticker}:${expiry}:${right}`;
    const cached = await this.cache.get(cacheKey, this.now());
    if (cached) {
      return JSON.parse(cached) as ChainQuoteInput[];
    }
    const type = right === "P" ? "put" : "call";
    const url =
      `${this.dataBase.replace(/\/$/, "")}/v1beta1/options/snapshots/${encodeURIComponent(ticker)}` +
      `?feed=indicative&type=${type}&expiration_date=${encodeURIComponent(expiry)}&limit=100`;
    const body = await this.alpacaGet(url, `option snapshots failed for ${ticker}; fail closed`);
    const snapshots = (body.snapshots ?? {}) as Record<
      string,
      {
        latestQuote?: { bp?: number; ap?: number };
        greeks?: { delta?: number };
        impliedVolatility?: number;
        openInterest?: number;
        dailyBar?: { v?: number; c?: number };
      }
    >;
    const quotes = Object.entries(snapshots).map(([occ, snap]) => ({
      symbol: occ,
      bid: Number(snap.latestQuote?.bp ?? 0),
      ask: Number(snap.latestQuote?.ap ?? 0),
      delta: snap.greeks?.delta ?? null,
      iv: snap.impliedVolatility ?? null,
      oi: Number(snap.openInterest ?? 0),
      volume: Number(snap.dailyBar?.v ?? 0),
      last: Number(snap.dailyBar?.c ?? snap.latestQuote?.bp ?? 0),
    }));
    if (quotes.length === 0) {
      throw new ScreenDataMissing(
        `${right === "P" ? "put" : "call"} quotes missing for ${ticker}; fail closed`,
      );
    }
    await this.cache.set(
      cacheKey,
      JSON.stringify(quotes),
      new Date(this.now().getTime() + 5 * 60_000),
    );
    return quotes;
  }

  private async alpacaGet(url: string, failMessage: string): Promise<Record<string, unknown>> {
    const host = new URL(url).hostname.toLowerCase();
    if (host !== "paper-api.alpaca.markets" && host !== "data.alpaca.markets") {
      throw new ScreenDataMissing("live Alpaca endpoint refused; fail closed");
    }
    let response: Response;
    try {
      response = await this.fetchImpl(url, { headers: this.headers });
    } catch {
      throw new ScreenDataMissing(failMessage);
    }
    if (response.status === 429) {
      throw new ScreenDataMissing("Alpaca options feed rate-limited; retry shortly");
    }
    if (!response.ok) {
      throw new ScreenDataMissing(failMessage);
    }
    return (await response.json()) as Record<string, unknown>;
  }
}
