export interface PositionLike {
  symbol: string;
  qty: number | string;
  assetClass?: string;
}

export function parseQty(qty: number | string): number {
  return Number(qty);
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

export function updateWheelState(
  positions: PositionLike[],
): Record<string, { type: string; symbol: string; qty: number }> {
  const state: Record<string, { type: string; symbol: string; qty: number }> = {};
  for (const pos of positions) {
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
    state[underlying] = { type, symbol: pos.symbol, qty };
  }
  return state;
}
