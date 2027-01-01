import type { BrokerAdapter, BrokerPosition } from "./broker/types";
import { parseContract, updateWheelState } from "./wheel/state";

export class ProposalError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = "ProposalError";
    this.status = status;
  }
}

export type ProposalChoice = "sell_put" | "sell_call" | "close_position";

export interface DerivedProposal {
  underlying: string;
  choice: ProposalChoice;
  intentType: string;
  side: string;
  symbol: string;
  qty: number;
}

const FORBIDDEN_CLIENT_FIELDS = [
  "side",
  "intent_type",
  "intentType",
  "limit_price",
  "limitPrice",
  "symbol",
  "qty",
  "delta",
  "quote_timestamp",
  "earnings_date",
  "daily_pnl",
  "open_positions",
  "bid",
  "ask",
  "strike",
];

export function rejectClientAuthoredFields(body: Record<string, unknown>): void {
  for (const field of FORBIDDEN_CLIENT_FIELDS) {
    if (body[field] != null && body[field] !== "") {
      throw new ProposalError(`client cannot author ${field}`, 400);
    }
  }
}

function heldShortOption(
  positions: BrokerPosition[],
  underlying: string,
): BrokerPosition | undefined {
  return positions.find((pos) => {
    try {
      const parsed = parseContract(pos.symbol);
      return parsed.underlying === underlying && Number(pos.qty) < 0;
    } catch {
      return false;
    }
  });
}

export async function deriveProposal(
  adapter: BrokerAdapter,
  underlying: string,
  choice: string,
  occupiedSymbols: Iterable<string> = [],
): Promise<DerivedProposal> {
  const symbolRoot = underlying.trim().toUpperCase();
  if (!/^[A-Z]{1,6}$/.test(symbolRoot)) {
    throw new ProposalError("underlying is required", 400);
  }
  if (choice !== "sell_put" && choice !== "sell_call" && choice !== "close_position") {
    throw new ProposalError("proposal choice is required", 400);
  }
  const positions = await adapter.getPositions();
  if (choice === "close_position") {
    const held = heldShortOption(positions, symbolRoot);
    if (!held) {
      throw new ProposalError("close_position requires a held short option", 409);
    }
    return {
      underlying: symbolRoot,
      choice,
      intentType: "close_position",
      side: "buy",
      symbol: held.symbol,
      qty: Math.abs(Number(held.qty)),
    };
  }
  let costBasis: number | null = null;
  if (choice === "sell_call") {
    const shares = positions.find(
      (pos) => pos.symbol === symbolRoot && Number(pos.qty) >= 100,
    );
    if (!shares) {
      throw new ProposalError("sell_call requires assigned shares", 409);
    }
    costBasis = Number(shares.avgEntryPrice);
    if (!Number.isFinite(costBasis) || costBasis <= 0) {
      throw new ProposalError("covered-call cost basis missing; fail closed", 409);
    }
  }
  const right = choice === "sell_put" ? "P" : "C";
  const occupied = new Set(
    [...occupiedSymbols, ...positions.map((pos) => pos.symbol)].map((item) =>
      item.toUpperCase(),
    ),
  );
  const contracts = await adapter.listContracts(symbolRoot, right);
  const symbol = contracts.find((candidate) => {
    if (occupied.has(candidate.toUpperCase())) {
      return false;
    }
    if (costBasis == null) {
      return true;
    }
    try {
      return parseContract(candidate).strike >= costBasis;
    } catch {
      return false;
    }
  });
  if (!symbol) {
    throw new ProposalError("no server contract available; fail closed", 409);
  }
  return {
    underlying: symbolRoot,
    choice,
    intentType: choice,
    side: "sell",
    symbol,
    qty: 1,
  };
}

export async function listWheelProposals(
  adapter: BrokerAdapter,
): Promise<DerivedProposal[]> {
  const positions = await adapter.getPositions();
  const state = updateWheelState(positions);
  const underlyings = new Set<string>(["AAPL"]);
  for (const key of Object.keys(state)) {
    underlyings.add(key);
  }
  const proposals: DerivedProposal[] = [];
  for (const underlying of underlyings) {
    const current = state[underlying];
    const legs = current?.positions ?? [];
    try {
      if (!current) {
        proposals.push(await deriveProposal(adapter, underlying, "sell_put"));
      } else if (legs.some((leg) => leg.type === "short_put" || leg.type === "short_call")) {
        proposals.push(await deriveProposal(adapter, underlying, "close_position"));
      } else if (legs.some((leg) => leg.type === "long_shares" && leg.qty >= 100)) {
        proposals.push(await deriveProposal(adapter, underlying, "sell_call"));
      } else if (current.type === "long_shares") {
        proposals.push(await deriveProposal(adapter, underlying, "sell_call"));
      } else if (current.type === "short_put" || current.type === "short_call") {
        proposals.push(await deriveProposal(adapter, underlying, "close_position"));
      }
    } catch {
      // skip choices the account cannot take
    }
  }
  return proposals;
}
