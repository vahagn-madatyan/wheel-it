import { scorePuts } from "./put-scoring";
import type { ChainData, PutOption } from "./types";
import { parseStrikeFromSymbol } from "./utils";

export interface ChainQuoteInput {
  symbol: string;
  bid: number;
  ask: number;
  delta: number | null;
  iv: number | null;
  oi: number;
  volume: number;
  last: number;
}

/**
 * Select the expiration date closest to targetDTE from available expirations.
 * Excludes expirations with DTE < 1 (already expired or expiring today).
 */
export function selectBestExpiry(
  expirations: string[],
  targetDTE: number,
  now = new Date(),
): string | null {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  const valid = expirations
    .map((exp) => {
      const expDate = new Date(exp + "T00:00:00");
      const dte = Math.round(
        (expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
      );
      return { exp, dte };
    })
    .filter((e) => e.dte >= 1);

  if (valid.length === 0) return null;

  valid.sort(
    (a, b) => Math.abs(a.dte - targetDTE) - Math.abs(b.dte - targetDTE),
  );
  return valid[0]?.exp ?? null;
}

export function computeDTE(expiry: string, now = new Date()): number {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const expDate = new Date(expiry + "T00:00:00");
  return Math.max(
    1,
    Math.round((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)),
  );
}

export function buildPutsFromQuotes(
  quotes: ChainQuoteInput[],
  currentPrice: number,
  dte: number,
): PutOption[] {
  const puts: PutOption[] = [];
  for (const quote of quotes) {
    const strike = parseStrikeFromSymbol(quote.symbol);
    if (strike <= 0) continue;
    const bid = quote.bid || 0;
    const ask = quote.ask || 0;
    const mid = (bid + ask) / 2;
    const spread = ask - bid;
    const spreadPct = mid > 0 ? (spread / mid) * 100 : 999;
    const itm = currentPrice > 0 && strike >= currentPrice;
    const premYield =
      strike > 0 && mid > 0 ? (mid / strike) * (365 / dte) * 100 : 0;
    puts.push({
      symbol: quote.symbol,
      strike,
      bid,
      ask,
      mid,
      spread,
      spreadPct,
      volume: quote.volume,
      oi: quote.oi,
      delta: quote.delta,
      iv: quote.iv,
      last: quote.last,
      premYield,
      itm,
      dte,
      putScore: 0,
      rec: "",
    });
  }
  puts.sort((a, b) => a.strike - b.strike);
  return puts;
}

export function scoreChain(
  symbol: string,
  expirations: string[],
  selectedExpiry: string,
  quotes: ChainQuoteInput[],
  currentPrice: number,
  targetDelta: number,
  now = new Date(),
): ChainData {
  const dte = computeDTE(selectedExpiry, now);
  const puts = scorePuts(buildPutsFromQuotes(quotes, currentPrice, dte), targetDelta);
  return { symbol, expirations, selectedExpiry, puts };
}
