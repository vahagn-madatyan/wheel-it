/** Estimated premium from filled sales, at the limit price. Never profit. */
import { localDayKey } from "./format.ts";
import { CONTRACT_SIZE } from "./payoff.ts";

export type PremiumRange = "7D" | "30D" | "All";

interface PremiumOrder {
  intentType: string;
  filledQty?: number;
  limitPrice?: number | null;
  sentLimitPrice?: number | null;
  filledAt?: string | null;
}

export interface PremiumBucket {
  key: string;
  label: string;
  fullLabel: string;
  total: number;
  fills: number;
}

export interface PremiumSummary {
  buckets: PremiumBucket[];
  unit: "day" | "week" | "month";
  total: number;
  fills: number;
  /** Filled contracts that cannot be dated or priced, so they are not plotted. */
  excluded: number;
}

/**
 * Filled contracts × 100 × limit. The sent limit is used when present: a sell limit
 * order cannot fill below it, and the server never sends worse than the approved limit.
 */
export function estimatedPremium(order: PremiumOrder): number | null {
  if (order.intentType !== "sell_put" && order.intentType !== "sell_call") return null;
  const limit = order.sentLimitPrice ?? order.limitPrice;
  const qty = order.filledQty ?? 0;
  if (!(qty > 0) || limit == null || !(limit > 0)) return null;
  return cents(qty * CONTRACT_SIZE * limit);
}

function cents(value: number): number {
  return Math.round(value * 100) / 100;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function bucketStart(date: Date, unit: PremiumSummary["unit"]): Date {
  if (unit === "month") return new Date(date.getFullYear(), date.getMonth(), 1);
  const day = startOfDay(date);
  return unit === "week" ? addDays(day, -((day.getDay() + 6) % 7)) : day;
}

function nextBucket(date: Date, unit: PremiumSummary["unit"]): Date {
  if (unit === "month") return new Date(date.getFullYear(), date.getMonth() + 1, 1);
  return addDays(date, unit === "week" ? 7 : 1);
}

function labels(date: Date, unit: PremiumSummary["unit"]): Pick<PremiumBucket, "label" | "fullLabel"> {
  if (unit === "month") {
    return {
      label: date.toLocaleDateString("en-US", { month: "short" }),
      fullLabel: date.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    };
  }
  const label = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const full = date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return { label, fullLabel: unit === "week" ? `Week of ${full}` : full };
}

export function summarizePremium(
  orders: PremiumOrder[],
  range: PremiumRange,
  now = new Date(),
): PremiumSummary {
  const today = startOfDay(now);
  const dated: Array<{ at: Date; amount: number }> = [];
  let excluded = 0;
  for (const order of orders) {
    if (order.intentType !== "sell_put" && order.intentType !== "sell_call") continue;
    if (!((order.filledQty ?? 0) > 0)) continue;
    const amount = estimatedPremium(order);
    const at = order.filledAt ? new Date(order.filledAt) : null;
    if (amount == null || !at || Number.isNaN(at.getTime())) excluded += 1;
    else dated.push({ at, amount });
  }

  let start = addDays(today, range === "7D" ? -6 : -29);
  if (range === "All" && dated.length > 0) {
    start = startOfDay(new Date(Math.min(...dated.map((row) => row.at.getTime()))));
  }
  const spanDays = Math.round((today.getTime() - start.getTime()) / 86_400_000) + 1;
  const unit = range !== "All" || spanDays <= 31 ? "day" : spanDays <= 26 * 7 ? "week" : "month";

  const buckets = new Map<string, PremiumBucket>();
  for (let at = bucketStart(start, unit); at <= today; at = nextBucket(at, unit)) {
    const key = localDayKey(at);
    buckets.set(key, { key, ...labels(at, unit), total: 0, fills: 0 });
  }
  let total = 0;
  let fills = 0;
  for (const row of dated) {
    const bucket = buckets.get(localDayKey(bucketStart(row.at, unit)));
    if (!bucket) continue;
    bucket.total = cents(bucket.total + row.amount);
    bucket.fills += 1;
    total = cents(total + row.amount);
    fills += 1;
  }
  return { buckets: [...buckets.values()], unit, total, fills, excluded };
}
