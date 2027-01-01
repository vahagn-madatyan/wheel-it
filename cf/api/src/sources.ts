import type { BrokerAdapter, BrokerOrder, BrokerPosition } from "./broker/types";
import type { EarningsProvider } from "./earnings";
import type { LedgerEntry, OrderLedger } from "./ledger/memory";
import type { OrderIntent, RiskContext } from "./risk/engine";
import { NY_TZ } from "./calendar/market";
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

const TERMINAL_LEDGER = new Set([
  "rejected",
  "expired",
  "canceled",
  "cancelled",
  "filled",
  "failed",
]);

const DAILY_NOTIONAL_STATUSES = new Set([
  "pending_approval",
  "approved",
  "submitting",
  "submitted",
  "accepted",
  "partially_filled",
  "filled",
]);
const TERMINAL_BROKER = new Set([
  "filled",
  "canceled",
  "cancelled",
  "expired",
  "rejected",
  "replaced",
  "done_for_day",
]);

export function isTerminalBrokerStatus(status: string): boolean {
  return TERMINAL_BROKER.has(status.toLowerCase());
}

export function isWorkingLedgerStatus(status: string): boolean {
  return !TERMINAL_LEDGER.has(status.toLowerCase());
}

interface WorkingOrder {
  clientOrderId: string;
  symbol: string;
  qty: number;
  intentType: string;
  notional: number;
}

export function nyTradeDate(moment: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: NY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(moment);
}

export function collectExposure(input: {
  positions: BrokerPosition[];
  ledger: LedgerEntry[];
  openOrders: BrokerOrder[];
  excludeClientOrderId?: string;
  now?: Date;
  countPendingApprovals?: boolean;
}): {
  openPositions: number;
  contractsOnUnderlying: (underlying: string) => number;
  dailyNotionalUsed: number;
} {
  const open = input.positions.filter((pos) => Number(pos.qty) !== 0);
  const working = new Map<string, WorkingOrder>();
  const brokerByKey = new Map<string, BrokerOrder>();
  for (const order of input.openOrders) {
    const key = order.clientOrderId || `broker:${order.brokerOrderId}`;
    if (key) {
      brokerByKey.set(key, order);
    }
    if (order.brokerOrderId) {
      brokerByKey.set(`broker:${order.brokerOrderId}`, order);
    }
  }

  for (const entry of input.ledger) {
    if (entry.clientOrderId === input.excludeClientOrderId) {
      continue;
    }
    if (!isWorkingLedgerStatus(entry.status)) {
      continue;
    }
    if (
      input.countPendingApprovals === false &&
      (entry.status === "pending_approval" || entry.status === "approved")
    ) {
      continue;
    }
    const matched =
      brokerByKey.get(entry.clientOrderId) ||
      (entry.brokerOrderId ? brokerByKey.get(`broker:${entry.brokerOrderId}`) : undefined);
    const remaining = matched
      ? remainingQty(matched)
      : Math.max(0, Math.abs(entry.qty) - Math.abs(Number(entry.filledQty ?? 0)));
    if (remaining <= 0) {
      continue;
    }
    working.set(entry.clientOrderId, {
      clientOrderId: entry.clientOrderId,
      symbol: entry.symbol,
      qty: remaining,
      intentType: entry.intentType,
      notional: orderNotional(entry.symbol, remaining) || entry.notional,
    });
  }

  for (const order of input.openOrders) {
    if (order.clientOrderId && order.clientOrderId === input.excludeClientOrderId) {
      continue;
    }
    if (isTerminalBrokerStatus(order.status)) {
      continue;
    }
    const remaining = remainingQty(order);
    if (remaining <= 0) {
      continue;
    }
    const key = order.clientOrderId || `broker:${order.brokerOrderId}`;
    if (!key || working.has(key) || (order.brokerOrderId && working.has(`broker:${order.brokerOrderId}`))) {
      continue;
    }
    working.set(key, {
      clientOrderId: key,
      symbol: order.symbol,
      qty: remaining,
      intentType: order.side.toLowerCase() === "sell" ? "sell_put" : "working",
      notional: orderNotional(order.symbol, remaining),
    });
  }

  const workingOrders = [...working.values()];
  const workingOpens = workingOrders.filter(
    (order) => order.intentType !== "close_position" && order.intentType !== "liquidate",
  );

  return {
    openPositions: open.length + workingOpens.length,
    contractsOnUnderlying: (underlying: string) => {
      const brokerContracts = open
        .filter((pos) => {
          try {
            return parseContract(pos.symbol).underlying === underlying;
          } catch {
            return false;
          }
        })
        .reduce((sum, pos) => sum + Math.abs(Number(pos.qty)), 0);
      const workingContracts = workingOpens
        .filter((order) => underlyingOf(order.symbol) === underlying)
        .reduce((sum, order) => sum + Math.abs(order.qty), 0);
      return brokerContracts + workingContracts;
    },
    dailyNotionalUsed: dailyNotionalFromLedger(input),
  };
}

function dailyNotionalFromLedger(input: {
  ledger: LedgerEntry[];
  openOrders: BrokerOrder[];
  excludeClientOrderId?: string;
  now?: Date;
  countPendingApprovals?: boolean;
}): number {
  const today = input.now ? nyTradeDate(input.now) : null;
  const seen = new Set<string>();
  let used = 0;
  for (const entry of input.ledger) {
    if (entry.clientOrderId === input.excludeClientOrderId) {
      continue;
    }
    if (entry.intentType === "close_position" || entry.intentType === "liquidate") {
      continue;
    }
    if (!DAILY_NOTIONAL_STATUSES.has(entry.status)) {
      continue;
    }
    if (
      input.countPendingApprovals === false &&
      (entry.status === "pending_approval" || entry.status === "approved")
    ) {
      continue;
    }
    if (today && nyTradeDate(entry.createdAt) !== today) {
      continue;
    }
    const qty = Math.abs(entry.qty);
    used += orderNotional(entry.symbol, qty) || entry.notional;
    seen.add(entry.clientOrderId);
    if (entry.brokerOrderId) {
      seen.add(`broker:${entry.brokerOrderId}`);
    }
  }
  for (const order of input.openOrders) {
    if (order.clientOrderId && order.clientOrderId === input.excludeClientOrderId) {
      continue;
    }
    if (isTerminalBrokerStatus(order.status)) {
      continue;
    }
    const key = order.clientOrderId || `broker:${order.brokerOrderId}`;
    if (!key || seen.has(key) || (order.brokerOrderId && seen.has(`broker:${order.brokerOrderId}`))) {
      continue;
    }
    if (order.side.toLowerCase() !== "sell") {
      continue;
    }
    used += orderNotional(order.symbol, Math.abs(Number(order.qty)));
  }
  return used;
}

export async function buildServerRiskInputs(input: {
  request: ServerOrderRequest;
  adapter: BrokerAdapter;
  earnings: EarningsProvider;
  ledger: OrderLedger;
  budget: number;
  now: Date;
  countPendingApprovals?: boolean;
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
  let openOrders: BrokerOrder[];
  try {
    openOrders = await input.adapter.getOpenOrders();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "open orders unavailable";
    throw new MissingRiskSource(`${detail}; fail closed`);
  }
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
  const exposure = collectExposure({
    positions,
    ledger: input.ledger.listForUser(input.request.userId),
    openOrders,
    excludeClientOrderId: input.request.idempotencyKey,
    now: input.now,
    ...(input.countPendingApprovals === undefined
      ? {}
      : { countPendingApprovals: input.countPendingApprovals }),
  });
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
    openPositions: exposure.openPositions,
    contractsOnSymbol: exposure.contractsOnUnderlying(underlying),
    dailyPnl: account.equity - account.lastEquity,
    dailyNotionalUsed: exposure.dailyNotionalUsed,
    budgetRemaining: Math.max(0, input.budget - exposure.dailyNotionalUsed),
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

function orderNotional(symbol: string, qty: number): number {
  try {
    return 100 * parseContract(symbol).strike * Math.abs(Number(qty));
  } catch {
    return 0;
  }
}

function remainingQty(order: BrokerOrder): number {
  const qty = Math.abs(Number(order.qty));
  const filled = Math.abs(Number(order.filledQty ?? 0));
  return Math.max(0, qty - filled);
}
