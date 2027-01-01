import type { Quote } from "../broker/types";

export class LimitPriceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LimitPriceError";
  }
}

export function limitPriceFromQuote(
  side: string,
  quote: Quote,
  boundBps: number,
): number {
  if (quote.bid == null || quote.ask == null) {
    throw new LimitPriceError("fresh quote is missing; fail closed");
  }
  if (quote.bid <= 0 || quote.ask <= 0 || quote.ask < quote.bid) {
    throw new LimitPriceError("quote is invalid; fail closed");
  }
  const mid = (quote.bid + quote.ask) / 2;
  const bound = boundBps / 10_000;
  const raw = side.toLowerCase() === "sell" ? quote.bid : quote.ask;
  const min = mid * (1 - bound);
  const max = mid * (1 + bound);
  if (raw < min || raw > max) {
    throw new LimitPriceError("limit price is outside the configured bound");
  }
  return Math.round(raw * 100) / 100;
}

export function assertNeverWorseThanApproved(
  side: string,
  sent: number,
  approved: number,
): void {
  if (!Number.isFinite(approved) || approved <= 0) {
    throw new LimitPriceError("approved limit price missing; fail closed");
  }
  if (side.toLowerCase() === "sell") {
    if (sent < approved) {
      throw new LimitPriceError(
        "fresh quote cannot meet the approved sell limit; fail closed",
      );
    }
    return;
  }
  if (sent > approved) {
    throw new LimitPriceError(
      "fresh quote cannot meet the approved buy limit; fail closed",
    );
  }
}

export function assertLimitPriceBound(
  limitPrice: number,
  quote: Quote,
  boundBps: number,
): void {
  if (quote.bid == null || quote.ask == null) {
    throw new LimitPriceError("fresh quote is missing; fail closed");
  }
  const mid = (quote.bid + quote.ask) / 2;
  const bound = boundBps / 10_000;
  const min = mid * (1 - bound);
  const max = mid * (1 + bound);
  if (limitPrice < min || limitPrice > max) {
    throw new LimitPriceError("limit price is outside the configured bound");
  }
}
