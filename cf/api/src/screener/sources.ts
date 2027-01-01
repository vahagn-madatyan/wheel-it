import type { ChainQuoteInput } from "./chain";
import type { StockResult } from "./types";

export interface StockReferenceSource {
  getStock(symbol: string): Promise<StockResult | null>;
}

export interface OptionsMarketSource {
  getExpirations(symbol: string): Promise<string[]>;
  getChainQuotes(
    symbol: string,
    expiry: string,
    right: "P" | "C",
  ): Promise<ChainQuoteInput[]>;
}

export interface EarningsCalendarSource {
  getEarnings(symbol: string): Promise<{ date: string; daysAway: number } | null>;
}

export interface MarketCache {
  get(key: string, now: Date): Promise<string | null>;
  set(key: string, payload: string, expiresAt: Date): Promise<void>;
}

export interface RateLimiter {
  tryAcquire(now: Date): Promise<boolean>;
}

export class MemoryMarketCache implements MarketCache {
  private readonly rows = new Map<string, { payload: string; expiresAt: number }>();

  async get(key: string, now: Date): Promise<string | null> {
    const row = this.rows.get(key);
    if (!row || row.expiresAt <= now.getTime()) {
      this.rows.delete(key);
      return null;
    }
    return row.payload;
  }

  async set(key: string, payload: string, expiresAt: Date): Promise<void> {
    this.rows.set(key, { payload, expiresAt: expiresAt.getTime() });
  }
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly stamps: number[] = [];
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  async tryAcquire(now: Date): Promise<boolean> {
    const cutoff = now.getTime() - this.windowMs;
    while (this.stamps.length > 0 && this.stamps[0]! <= cutoff) {
      this.stamps.shift();
    }
    if (this.stamps.length >= this.limit) {
      return false;
    }
    this.stamps.push(now.getTime());
    return true;
  }
}

export class D1MarketCache implements MarketCache {
  constructor(private readonly db: D1Database) {}

  async get(key: string, now: Date): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT payload, expires_at FROM market_cache WHERE cache_key = ?")
      .bind(key)
      .first<{ payload: string; expires_at: string }>();
    if (!row || Date.parse(row.expires_at) <= now.getTime()) {
      return null;
    }
    return row.payload;
  }

  async set(key: string, payload: string, expiresAt: Date): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO market_cache (cache_key, payload, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload = excluded.payload,
           expires_at = excluded.expires_at`,
      )
      .bind(key, payload, expiresAt.toISOString())
      .run();
  }
}

export class D1MassiveRateLimiter implements RateLimiter {
  constructor(
    private readonly db: D1Database,
    private readonly limit = 5,
    private readonly windowMs = 60_000,
  ) {}

  async tryAcquire(now: Date): Promise<boolean> {
    const cutoff = new Date(now.getTime() - this.windowMs).toISOString();
    await this.db
      .prepare("DELETE FROM massive_request_log WHERE requested_at <= ?")
      .bind(cutoff)
      .run();
    const row = await this.db
      .prepare("SELECT COUNT(*) AS n FROM massive_request_log")
      .first<{ n: number }>();
    if (Number(row?.n ?? 0) >= this.limit) {
      return false;
    }
    await this.db
      .prepare("INSERT INTO massive_request_log (requested_at) VALUES (?)")
      .bind(now.toISOString())
      .run();
    return true;
  }
}
