import { FakeBrokerAdapter } from "../src/broker/fake";
import { WeekdayMarketCalendar, installMarketCalendar } from "../src/calendar/market";
import { OrderGateway } from "../src/gateway/orderGateway";
import type { OrderIntent, RiskContext } from "../src/risk/engine";

export const NOW = new Date("2026-06-15T14:00:00Z"); // Monday 10:00 ET

export function installTestCalendar(): void {
  installMarketCalendar(new WeekdayMarketCalendar());
}

export function makeGateway(paper = true): {
  gateway: OrderGateway;
  adapter: FakeBrokerAdapter;
} {
  installTestCalendar();
  const adapter = new FakeBrokerAdapter(paper);
  return { gateway: new OrderGateway(adapter), adapter };
}

export function validPutIntent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  const strike = overrides.strike ?? 50;
  const intent: OrderIntent = {
    userId: "user-a",
    accountId: "acct-a",
    symbol: "AAPL260717P00150000",
    underlying: "AAPL",
    side: "sell",
    qty: 1,
    intentType: "sell_put",
    notional: 100 * Number(strike),
    idempotencyKey: "put-1",
    strike,
    delta: -0.2,
    quoteTimestamp: new Date(NOW.getTime() - 30_000),
    earningsDate: "2026-08-01",
    paper: true,
    liveOptIn: false,
    orderType: "limit",
    bid: 1.24,
    ask: 1.26,
    expiry: "260717",
    ...overrides,
  };
  if (overrides.notional == null) {
    intent.notional = 100 * Number(intent.strike ?? 50);
  }
  return intent;
}

export function validContext(overrides: Partial<RiskContext> = {}): RiskContext {
  return {
    openPositions: 0,
    contractsOnSymbol: 0,
    dailyPnl: 0,
    dailyNotionalUsed: 0,
    budgetRemaining: 10_000,
    now: NOW,
    paperAccount: true,
    liveOptIn: false,
    ...overrides,
  };
}

export function authHeaders(userId: string): HeadersInit {
  return {
    "X-Wheel-Dev-User": userId,
    "Content-Type": "application/json",
    Origin: "https://example.com",
  };
}
