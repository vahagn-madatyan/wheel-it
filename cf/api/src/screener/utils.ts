import {
  EXCLUDED_INDUSTRIES,
  EXCLUDED_TICKERS,
} from "./constants";

/**
 * Parse strike price from OCC option symbol.
 * Format: ROOT + YYMMDD + P/C + 8-digit strike (price × 1000)
 * Example: AAPL260320P00150000 → 150.000
 * Returns 0 for malformed symbols.
 */
export function parseStrikeFromSymbol(sym: string): number {
  const match = /(\d{8})$/.exec(sym);
  if (match?.[1]) return parseInt(match[1], 10) / 1000;
  return 0;
}

/**
 * Check if a stock should be excluded based on industry or ticker.
 */
export function isExcludedSector(
  industry: string | null | undefined,
  symbol: string | null | undefined,
): boolean {
  if (!industry && !symbol) return false;
  if (symbol && EXCLUDED_TICKERS.includes(symbol.toUpperCase())) return true;
  if (!industry) return false;
  const ind = industry.toLowerCase();
  return EXCLUDED_INDUSTRIES.some((ex) => ind.includes(ex.toLowerCase()));
}
