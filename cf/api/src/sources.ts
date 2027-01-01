import type { BrokerAdapter } from "./broker/types";
import type { EarningsProvider } from "./earnings";
import type { OrderLedger } from "./ledger/memory";
import type { OrderIntent, RiskContext } from "./risk/engine";
import { parseContract } from "./wheel/state";

export class MissingRiskSource extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = "MissingRiskSource";
  }
}

export interface ServerOrderRequest {
  userId: string;
  accountId: string;
  symbol: string;
  qty: number;
  side: string;
  intentType: string;
  idempotencyKey: string;
}

export async function buildServerRiskInputs(input: {
  request: ServerOrderRequest;
  adapter: BrokerAdapter;
  earnings: EarningsProvider;
  ledger: OrderLedger;
  budget: number;
  now: Date;
}): Promise<{ intent: OrderIntent; context: RiskContext }> {
  const quote = await input.adapter.getQuote(input.request.symbol);
  if (
    quote.bid == null ||
    quote.ask == null ||
    quote.timestamp == null ||
    quote.delta == null
  ) {
    throw new MissingRiskSource("quote or greeks missing; fail closed");
  }
  const account = await input.adapter.getAccount();
  if (account.equity == null || account.lastEquity == null) {
    throw new MissingRiskSource("account equity or P&L missing; fail closed");
  }
  const positions = await input.adapter.getPositions();
  let underlying = input.request.symbol;
  let strike: number | null = null;
  let expiry = "";
  try {
    const parsed = parseContract(input.request.symbol);
    underlying = parsed.underlying;
    strike = parsed.strike;
    expiry = parsed.expiry;
  } catch {
    // equity symbol
  }
  const earningsDate = await input.earnings.lookup(underlying);
  if (input.request.intentType === "sell_put" || input.request.intentType === "sell_call") {
    if (!earningsDate) {
      throw new MissingRiskSource("earnings date missing; fail closed");
    }
  }
  const open = positions.filter((pos) => Number(pos.qty) !== 0);
  if (
    input.request.intentType === "close_position" ||
    input.request.intentType === "liquidate"
  ) {
    const held = open.find((pos) => pos.symbol === input.request.symbol);
    if (!held) {
      throw new MissingRiskSource("close_position requires a held position; fail closed");
    }
    if (input.request.qty > Math.abs(Number(held.qty))) {
      throw new MissingRiskSource("close qty exceeds held qty; fail closed");
    }
    if (Number(held.qty) < 0 && input.request.side !== "buy") {
      throw new MissingRiskSource("close side must match the held short; fail closed");
    }
  }
  const activeLedger = input.ledger
    .listForUser(input.request.userId)
    .filter((entry) =>
      ["pending_approval", "approved", "submitting"].includes(entry.status),
    )
    .filter((entry) => entry.clientOrderId !== input.request.idempotencyKey);
  const brokerContracts = open
    .filter((pos) => {
      try {
        return parseContract(pos.symbol).underlying === underlying;
      } catch {
        return false;
      }
    })
    .reduce((sum, pos) => sum + Math.abs(Number(pos.qty)), 0);
  const pendingContracts = activeLedger
    .filter((entry) =>
      ["sell_put", "sell_call"].includes(entry.intentType) &&
      underlyingOf(entry.symbol) === underlying,
    )
    .reduce((sum, entry) => sum + Math.abs(entry.qty), 0);
  const contractsOnSymbol = brokerContracts + pendingContracts;
  const brokerNotional = open.reduce((sum, pos) => sum + positionNotional(pos), 0);
  const pendingNotional = activeLedger.reduce((sum, entry) => sum + entry.notional, 0);
  const dailyNotionalUsed = brokerNotional + pendingNotional;
  const pendingOpens = activeLedger.filter((entry) =>
    ["sell_put", "sell_call"].includes(entry.intentType),
  ).length;
  const notional = 100 * Number(strike ?? 0);
  const intent: OrderIntent = {
    userId: input.request.userId,
    accountId: input.request.accountId,
    symbol: input.request.symbol,
    underlying,
    side: input.request.side,
    qty: input.request.qty,
    intentType: input.request.intentType,
    notional,
    idempotencyKey: input.request.idempotencyKey,
    strike,
    delta: quote.delta,
    quoteTimestamp: quote.timestamp,
    earningsDate,
    paper: true,
    liveOptIn: false,
    orderType: "limit",
    bid: quote.bid,
    ask: quote.ask,
    expiry,
  };
  const context: RiskContext = {
    openPositions: open.length + pendingOpens,
    contractsOnSymbol,
    dailyPnl: account.equity - account.lastEquity,
    dailyNotionalUsed,
    budgetRemaining: Math.max(0, input.budget - dailyNotionalUsed),
    now: input.now,
    paperAccount: true,
    liveOptIn: false,
  };
  return { intent, context };
}

function underlyingOf(symbol: string): string {
  try {
    return parseContract(symbol).underlying;
  } catch {
    return symbol;
  }
}

function positionNotional(pos: { symbol: string; qty: number; avgEntryPrice: number }): number {
  try {
    return 100 * parseContract(pos.symbol).strike * Math.abs(Number(pos.qty));
  } catch {
    return Math.abs(Number(pos.qty)) * Number(pos.avgEntryPrice);
  }
}
