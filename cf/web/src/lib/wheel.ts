/** Merges broker positions and server wheel state into one row per stock. */
import { parseOcc, type OptionContract } from "./occ.ts";

export const WHEEL_STAGES = ["cash", "put", "shares", "call"] as const;
export type WheelStageId = (typeof WHEEL_STAGES)[number];

export const STAGE_LABEL: Record<WheelStageId, string> = {
  cash: "Cash",
  put: "Put sold",
  shares: "Shares held",
  call: "Covered call sold",
};

export interface Leg {
  symbol: string;
  qty: number;
  avgEntryPrice: number | null;
  contract: OptionContract | null;
}

export interface WheelRow {
  underlying: string;
  /** Null when the holding is not part of the wheel, such as a long option. */
  stage: WheelStageId | null;
  shares: Leg | null;
  options: Leg[];
  /** Only held short options can be closed from the app. */
  canClose: boolean;
}

interface BrokerPosition {
  symbol: string;
  qty: number;
  avgEntryPrice?: number | null;
}

interface StateRow {
  type: string;
  positions?: Array<{ type: string; symbol: string; qty: number }>;
}

function stageOf(type: string | undefined, hasShares: boolean): WheelStageId | null {
  if (type === "short_call") return "call";
  if (type === "short_put") return "put";
  return hasShares ? "shares" : null;
}

export function mergePositions(
  positions: BrokerPosition[],
  state: Record<string, StateRow>,
): WheelRow[] {
  const groups = new Map<string, Map<string, Leg>>();
  const add = (underlying: string, symbol: string, qty: number, avg: number | null) => {
    if (!Number.isFinite(qty) || qty === 0) return;
    const legs = groups.get(underlying) ?? new Map<string, Leg>();
    // Broker rows come first and carry the entry price, so they win over wheel-state legs.
    if (!legs.has(symbol)) {
      legs.set(symbol, { symbol, qty, avgEntryPrice: avg, contract: parseOcc(symbol) });
    }
    groups.set(underlying, legs);
  };
  for (const position of positions) {
    const avg = Number(position.avgEntryPrice);
    add(
      parseOcc(position.symbol)?.underlying ?? position.symbol,
      position.symbol,
      Number(position.qty),
      Number.isFinite(avg) && avg > 0 ? avg : null,
    );
  }
  for (const [underlying, row] of Object.entries(state)) {
    for (const leg of row.positions ?? []) {
      add(parseOcc(leg.symbol)?.underlying ?? underlying, leg.symbol, Number(leg.qty), null);
    }
  }

  return [...groups.entries()]
    .map(([underlying, legMap]) => {
      const legs = [...legMap.values()];
      const options = legs.filter((leg) => leg.contract);
      const shares = legs.find((leg) => !leg.contract) ?? null;
      return {
        underlying,
        stage: stageOf(state[underlying]?.type, Boolean(shares && shares.qty > 0)),
        shares,
        options,
        canClose: options.some((leg) => leg.qty < 0),
      };
    })
    .sort((a, b) => a.underlying.localeCompare(b.underlying));
}

/** Shares held for a covered-call estimate, when a full 100-share lot exists. */
export function shareCostBasis(
  positions: BrokerPosition[] | undefined,
  underlying: string,
): number | null {
  const row = positions?.find((item) => item.symbol === underlying && Number(item.qty) >= 100);
  const cost = Number(row?.avgEntryPrice);
  return Number.isFinite(cost) && cost > 0 ? cost : null;
}
