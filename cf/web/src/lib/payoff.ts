/** Estimated profit and loss at expiration. Display only; never sent to the server. */
import { parseOcc } from "./occ.ts";

export const CONTRACT_SIZE = 100;

export type Payoff =
  | { kind: "short_put"; strike: number; premium: number; qty: number }
  | { kind: "covered_call"; strike: number; premium: number; qty: number; costBasis: number };

function positive(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Builds payoff inputs from server data, or null when anything needed is missing. */
export function payoffFromOrder(order: {
  intentType: string | null | undefined;
  symbol: string | null | undefined;
  limitPrice: number | null | undefined;
  qty: number | null | undefined;
  costBasis?: number | null;
}): Payoff | null {
  const contract = parseOcc(order.symbol);
  if (!contract || !positive(order.limitPrice) || !positive(order.qty)) return null;
  const base = { strike: contract.strike, premium: order.limitPrice, qty: order.qty };
  if (order.intentType === "sell_put" && contract.right === "put") {
    return { kind: "short_put", ...base };
  }
  if (order.intentType === "sell_call" && contract.right === "call" && positive(order.costBasis)) {
    return { kind: "covered_call", ...base, costBasis: order.costBasis };
  }
  return null;
}

/** Profit or loss in dollars if the stock closes at `price` on expiration day. */
export function payoffAt(payoff: Payoff, price: number): number {
  const { strike, premium, qty } = payoff;
  const perShare =
    payoff.kind === "short_put"
      ? premium - Math.max(strike - price, 0)
      : price - payoff.costBasis + premium - Math.max(price - strike, 0);
  return perShare * CONTRACT_SIZE * qty;
}

/** The stock price where the trade neither makes nor loses money, if one exists. */
export function breakeven(payoff: Payoff): number | null {
  const price =
    payoff.kind === "short_put"
      ? payoff.strike - payoff.premium
      : payoff.costBasis - payoff.premium;
  // A call struck below breakeven can never get back to zero.
  return price >= 0 && price <= payoff.strike ? price : null;
}

export function maxGain(payoff: Payoff): number {
  return payoffAt(payoff, payoff.strike);
}

/** Loss if the stock goes to zero. */
export function maxLoss(payoff: Payoff): number {
  return payoffAt(payoff, 0);
}

/** Cash held against the put, or null for a covered call (the shares are the collateral). */
export function cashCollateral(payoff: Payoff): number | null {
  return payoff.kind === "short_put" ? payoff.strike * CONTRACT_SIZE * payoff.qty : null;
}

/** Round axis values inside `[min, max]`, such as 12, 14, 16. Includes zero when it is in range. */
export function axisTicks(min: number, max: number, count: number): number[] {
  if (!(max > min) || count < 1) return [];
  const rough = (max - min) / count;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * unit).find((size) => size >= rough)!;
  const ticks: number[] = [];
  for (let i = Math.ceil(min / step); i * step <= max; i += 1) {
    ticks.push(Number((i * step).toPrecision(12)));
  }
  return ticks;
}

export interface PayoffPoint {
  price: number;
  value: number;
}

/** Points across a price range around strike and breakeven, always including both exactly. */
export function payoffSeries(payoff: Payoff, steps = 48): PayoffPoint[] {
  const zero = breakeven(payoff);
  const low = Math.min(payoff.strike, zero ?? payoff.strike);
  const pad = Math.max(
    payoff.premium * 5,
    payoff.strike * 0.08,
    (payoff.strike - low) * 0.35,
  );
  const start = Math.max(0, low - pad);
  const end = payoff.strike + pad * 0.7;
  const prices = new Set<number>([payoff.strike]);
  if (zero != null) prices.add(zero);
  for (let i = 0; i <= steps; i += 1) {
    prices.add(Number((start + ((end - start) * i) / steps).toFixed(4)));
  }
  return [...prices]
    .sort((a, b) => a - b)
    .map((price) => ({ price, value: payoffAt(payoff, price) }));
}
