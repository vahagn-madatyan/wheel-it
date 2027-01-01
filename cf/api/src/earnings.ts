export interface EarningsProvider {
  lookup(underlying: string): Promise<string | null>;
}

export class FailClosedEarningsProvider implements EarningsProvider {
  async lookup(): Promise<string | null> {
    return null;
  }
}

export class TestEarningsProvider implements EarningsProvider {
  missing = false;
  constructor(private readonly date = "2026-08-01") {}
  async lookup(): Promise<string | null> {
    return this.missing ? null : this.date;
  }
}

export class FinnhubEarningsProvider implements EarningsProvider {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly baseUrl = "https://finnhub.io/api/v1",
  ) {}

  async lookup(underlying: string): Promise<string | null> {
    if (!this.apiKey) {
      return null;
    }
    const nyDate = (moment: Date) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(moment);
    const from = nyDate(new Date());
    const to = nyDate(new Date(Date.now() + 60 * 86_400_000));
    const url = `${this.baseUrl}/calendar/earnings?from=${from}&to=${to}&symbol=${encodeURIComponent(underlying)}&token=${encodeURIComponent(this.apiKey)}`;
    const response = await fetch(url);
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as {
      earningsCalendar?: Array<{ date?: string; symbol?: string }>;
    };
    const row = (body.earningsCalendar ?? []).find(
      (item) => (item.symbol ?? "").toUpperCase() === underlying.toUpperCase(),
    );
    return row?.date ?? null;
  }
}
