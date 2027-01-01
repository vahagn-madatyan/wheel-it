import { nyTradeDate } from "../calendar/market";
import { ScreenDataMissing } from "./run";
import type { EarningsCalendarSource, MarketCache } from "./sources";

export class FinnhubEarningsSource implements EarningsCalendarSource {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly cache: MarketCache,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly baseUrl = "https://finnhub.io/api/v1",
  ) {}

  async getEarnings(symbol: string): Promise<{ date: string; daysAway: number } | null> {
    if (!this.apiKey) {
      throw new ScreenDataMissing("Finnhub API key missing; fail closed");
    }
    const ticker = symbol.toUpperCase();
    const now = this.now();
    const cacheKey = `finnhub:earnings:${ticker}`;
    const cached = await this.cache.get(cacheKey, now);
    if (cached) {
      return JSON.parse(cached) as { date: string; daysAway: number };
    }
    const from = nyTradeDate(now);
    const to = nyTradeDate(new Date(now.getTime() + 60 * 86_400_000));
    const url =
      `${this.baseUrl}/calendar/earnings?from=${from}&to=${to}` +
      `&symbol=${encodeURIComponent(ticker)}&token=${encodeURIComponent(this.apiKey)}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url);
    } catch {
      throw new ScreenDataMissing(`earnings missing for ${ticker}; fail closed`);
    }
    if (response.status === 429) {
      throw new ScreenDataMissing("Finnhub rate limit reached; retry shortly");
    }
    if (!response.ok) {
      throw new ScreenDataMissing(`earnings missing for ${ticker}; fail closed`);
    }
    const body = (await response.json()) as {
      earningsCalendar?: Array<{ date?: string; symbol?: string }>;
    };
    const row = (body.earningsCalendar ?? []).find(
      (item) => (item.symbol ?? "").toUpperCase() === ticker,
    );
    const result = row?.date
      ? {
          date: row.date,
          daysAway: Math.round(
            (Date.parse(`${row.date}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000,
          ),
        }
      : { date: "", daysAway: 999 };
    await this.cache.set(
      cacheKey,
      JSON.stringify(result),
      new Date(now.getTime() + 6 * 3600_000),
    );
    return result;
  }
}
