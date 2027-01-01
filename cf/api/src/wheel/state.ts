export interface PositionLike {
  symbol: string;
  qty: number | string;
  assetClass?: string;
}

export interface WheelLeg {
  type: string;
  symbol: string;
  qty: number;
}

export interface WheelUnderlyingState {
  type: string;
  symbol: string;
  qty: number;
  positions: WheelLeg[];
}

export function parseQty(qty: number | string): number {
  return Number(qty);
}

export function capitalAtRisk(
  positions: Array<{
    symbol: string;
    qty: number | string;
    avgEntryPrice?: number | null;
  }>,
): number {
  return positions.reduce((sum, pos) => {
    const qty = Math.abs(parseQty(pos.qty));
    try {
      return sum + 100 * parseContract(pos.symbol).strike * qty;
    } catch {
      const price = Number(pos.avgEntryPrice ?? 0);
      return sum + qty * (Number.isFinite(price) ? price : 0);
    }
  }, 0);
}

export function parseContract(symbol: string): {
  underlying: string;
  right: string;
  strike: number;
  expiry: string;
} {
  const match = /^([A-Za-z]+)(\d{6})([PC])(\d{8})$/.exec(symbol);
  if (!match) {
    throw new Error(`Invalid option symbol format: ${symbol}`);
  }
  return {
    underlying: match[1]!,
    expiry: match[2]!,
    right: match[3]!,
    strike: Number(match[4]) / 1000,
  };
}

function classify(pos: PositionLike): { underlying: string; leg: WheelLeg } {
  const qty = parseQty(pos.qty);
  let underlying = pos.symbol;
  let type = qty > 0 ? "long_shares" : "short_shares";
  try {
    const parsed = parseContract(pos.symbol);
    underlying = parsed.underlying;
    if (parsed.right === "P" && qty < 0) {
      type = "short_put";
    } else if (parsed.right === "C" && qty < 0) {
      type = "short_call";
    }
  } catch {
    // equity symbol
  }
  return { underlying, leg: { type, symbol: pos.symbol, qty } };
}

function primaryLeg(legs: WheelLeg[]): WheelLeg {
  const shortCall = legs.find((leg) => leg.type === "short_call");
  if (shortCall) return shortCall;
  const shortPut = legs.find((leg) => leg.type === "short_put");
  if (shortPut) return shortPut;
  const shares = legs.find((leg) => leg.type === "long_shares");
  if (shares) return shares;
  return legs[0]!;
}

export function updateWheelState(
  positions: PositionLike[],
): Record<string, WheelUnderlyingState> {
  const grouped = new Map<string, WheelLeg[]>();
  for (const pos of positions) {
    if (parseQty(pos.qty) === 0) continue;
    const { underlying, leg } = classify(pos);
    const list = grouped.get(underlying) ?? [];
    list.push(leg);
    grouped.set(underlying, list);
  }
  const state: Record<string, WheelUnderlyingState> = {};
  for (const [underlying, legs] of grouped) {
    const primary = primaryLeg(legs);
    state[underlying] = {
      type: primary.type,
      symbol: primary.symbol,
      qty: primary.qty,
      positions: legs,
    };
  }
  return state;
}
