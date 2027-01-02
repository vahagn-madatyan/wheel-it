/** Made-up data for screenshots and accessibility checks. No request leaves the browser. */
import type { Page, Route } from "@playwright/test";
import type {
  Account,
  Approval,
  CallScreenResults,
  ChainRow,
  Order,
  PutScreenResults,
  Position,
  StockRow,
} from "../src/lib/types";

/** Friday, June 12, 2026, 2:32 PM in New York. */
export const NOW = new Date("2026-06-12T18:32:00Z");

const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000).toISOString();
/** A trading-hours timestamp some days before NOW. */
const daysAgo = (days: number, hour = 10, minute = 15) =>
  new Date(Date.UTC(2026, 5, 12 - days, hour + 4, minute)).toISOString();

export const ACCOUNT: Account = {
  portfolio_value: 85_310.42,
  cash: 61_240.75,
  buying_power: 61_240.75,
  capital_at_risk: 40_795,
  budget: 60_000,
  budget_confirmed: true,
  paper: true,
};

export const OVER_BUDGET: Account = { ...ACCOUNT, capital_at_risk: 55_250, budget: 10_000 };

const PUT_F = "F260717P00012000";
const PUT_KO = "KO260717P00067500";
const CALL_AAPL = "AAPL260717C00200000";

export const POSITIONS: Position[] = [
  { symbol: "AAPL", qty: 100, avgEntryPrice: 192.4, assetClass: "us_equity" },
  { symbol: CALL_AAPL, qty: -1, avgEntryPrice: 3.15, assetClass: "us_option" },
  { symbol: PUT_F, qty: -3, avgEntryPrice: 0.41, assetClass: "us_option" },
  { symbol: PUT_KO, qty: -2, avgEntryPrice: 1.12, assetClass: "us_option" },
  { symbol: "SOFI", qty: 300, avgEntryPrice: 14.85, assetClass: "us_equity" },
];

const leg = (type: string, symbol: string, qty: number) => ({ type, symbol, qty });

export const WHEEL_STATE = {
  AAPL: {
    ...leg("short_call", CALL_AAPL, -1),
    positions: [leg("long_shares", "AAPL", 100), leg("short_call", CALL_AAPL, -1)],
  },
  F: { ...leg("short_put", PUT_F, -3), positions: [leg("short_put", PUT_F, -3)] },
  KO: { ...leg("short_put", PUT_KO, -2), positions: [leg("short_put", PUT_KO, -2)] },
  SOFI: { ...leg("long_shares", "SOFI", 300), positions: [leg("long_shares", "SOFI", 300)] },
};

const approval = (
  id: string,
  symbol: string,
  intent: string,
  limit: number,
  created: number,
  expires: number,
  patch: Partial<Approval> = {},
): Approval => ({
  approval_id: id,
  client_order_id: `wheel-${id}`,
  status: "pending",
  symbol,
  intent_type: intent,
  limit_price: limit,
  createdAt: minutes(created),
  expires_at: minutes(expires),
  decidedAt: null,
  reasons: [],
  ...patch,
});

export const APPROVALS: Approval[] = [
  approval("7c1e", "SOFI260717C00016000", "sell_call", 0.38, -13.4, 1.6),
  approval("a94f", "INTC260717P00029000", "sell_put", 0.74, -1.3, 13.7),
  approval("e02b", PUT_KO, "close_position", 0.45, -0.4, 14.6),
];

const order = (
  id: string,
  symbol: string,
  intentType: string,
  status: string,
  qty: number,
  limitPrice: number,
  createdAt: string,
  patch: Partial<Order> = {},
): Order => ({
  clientOrderId: `wheel-${id}`,
  symbol,
  intentType,
  status,
  qty,
  filledQty: 0,
  limitPrice,
  sentLimitPrice: null,
  createdAt,
  submittedAt: null,
  filledAt: null,
  brokerOrderId: null,
  approvalId: id,
  rejectReasons: [],
  ...patch,
});

const filled = (
  id: string,
  symbol: string,
  intentType: string,
  qty: number,
  limit: number,
  days: number,
  hour = 10,
): Order =>
  order(id, symbol, intentType, "filled", qty, limit, daysAgo(days, hour, 12), {
    filledQty: qty,
    sentLimitPrice: limit,
    submittedAt: daysAgo(days, hour, 15),
    filledAt: daysAgo(days, hour, 21),
    brokerOrderId: `6f1d2c3b-${id}-4a7e-9b10-58c2d4e6f801`,
  });

export const ORDERS: Order[] = [
  ...APPROVALS.map((row, index) =>
    order(
      row.approval_id,
      row.symbol!,
      row.intent_type!,
      "pending_approval",
      [3, 2, 2][index]!,
      row.limit_price!,
      row.createdAt!,
    ),
  ),
  order("51d0", "PFE260717P00024000", "sell_put", "submitted", 2, 0.33, daysAgo(0, 11, 4), {
    sentLimitPrice: 0.34,
    submittedAt: daysAgo(0, 11, 6),
    brokerOrderId: "6f1d2c3b-51d0-4a7e-9b10-58c2d4e6f801",
  }),
  filled("b7a2", CALL_AAPL, "sell_call", 1, 3.15, 1, 13),
  order("c310", "T260717P00026000", "sell_put", "rejected", 4, 0.28, daysAgo(1, 9, 48), {
    rejectReasons: ["quote is stale; fail closed", "position notional 10400 exceeds max 10000"],
  }),
  filled("08fe", PUT_F, "sell_put", 3, 0.41, 2),
  filled("9d44", PUT_KO, "sell_put", 2, 1.12, 4, 11),
  order("17c9", "GM260717P00045000", "sell_put", "expired", 1, 0.62, daysAgo(7, 14, 20), {
    rejectReasons: ["approval expired"],
  }),
  filled("e5b8", "SOFI260612P00015000", "sell_put", 3, 0.52, 9),
  filled("22af", "PFE260612P00023500", "sell_put", 2, 0.36, 11, 12),
  filled("2f61", "AAPL260612P00192500", "sell_put", 1, 2.95, 16),
  order("aa03", "XOM260618P00105000", "sell_put", "canceled", 1, 1.4, daysAgo(18, 15, 2), {
    sentLimitPrice: 1.42,
    submittedAt: daysAgo(18, 15, 5),
    brokerOrderId: "6f1d2c3b-aa03-4a7e-9b10-58c2d4e6f801",
  }),
  filled("6be1", "F260612P00011500", "sell_put", 4, 0.29, 22, 11),
  filled("d7c5", "KO260612P00066000", "sell_put", 1, 0.88, 25),
];

const put = (
  symbol: string,
  strike: number,
  bid: number,
  ask: number,
  delta: number | null,
  putScore: number,
  rec: string,
  oi: number,
): ChainRow => ({
  symbol: `${symbol}260717P${String(Math.round(strike * 1000)).padStart(8, "0")}`,
  strike,
  bid,
  ask,
  delta,
  oi,
  volume: Math.round(oi / 7),
  iv: 0.34,
  premYield: (bid / strike) * 100,
  dte: 35,
  itm: false,
  putScore,
  rec,
});

const stock = (row: Partial<StockRow> & Pick<StockRow, "symbol" | "name" | "price">): StockRow => ({
  pe: null,
  roe: null,
  netMargin: null,
  dividendYield: 0,
  earningsDate: "2026-07-29",
  earningsDays: 47,
  premiumYield: 12.4,
  fundamentalsScore: 50,
  ...row,
});

export const PUT_RESULTS: PutScreenResults = {
  results: [
    stock({
      symbol: "F",
      name: "Ford Motor Company",
      price: 12.84,
      wheelScore: 78,
      premiumScore: 84,
      liquidityScore: 92,
      stabilityScore: 71,
      premiumYield: 13.6,
      chain: {
        expiry: "2026-07-17",
        puts: [
          put("F", 11, 0.14, 0.16, -0.14, 58, "ok", 8_214),
          put("F", 11.5, 0.25, 0.27, -0.21, 74, "best", 12_930),
          put("F", 12, 0.41, 0.43, -0.28, 86, "best", 21_447),
          put("F", 12.5, 0.64, 0.67, -0.4, 61, "good", 15_002),
          { ...put("F", 13, 0.95, 0.99, null, 0, "itm", 6_310), itm: true },
        ],
      },
    }),
    stock({
      symbol: "INTC",
      name: "Intel Corporation",
      price: 30.77,
      wheelScore: 71,
      premiumScore: 79,
      liquidityScore: 88,
      stabilityScore: 62,
      earningsDate: "2026-07-23",
      earningsDays: 41,
      premiumYield: 16.8,
      chain: {
        expiry: "2026-07-17",
        puts: [
          put("INTC", 28, 0.52, 0.55, -0.21, 72, "best", 9_804),
          put("INTC", 29, 0.74, 0.77, -0.27, 81, "best", 14_233),
          put("INTC", 30, 1.08, 1.12, -0.36, 64, "good", 18_120),
        ],
      },
    }),
    stock({
      symbol: "KO",
      name: "The Coca-Cola Company",
      price: 69.52,
      wheelScore: 64,
      premiumScore: 51,
      liquidityScore: 76,
      stabilityScore: 89,
      earningsDate: "2026-07-21",
      earningsDays: 39,
      premiumYield: 6.4,
      pe: 24.8,
      roe: 41.2,
      netMargin: 23.4,
      dividendYield: 2.9,
      fundamentalsScore: 82,
      chain: {
        expiry: "2026-07-17",
        puts: [
          put("KO", 65, 0.48, 0.52, -0.15, 55, "best", 3_412),
          put("KO", 67.5, 1.12, 1.16, -0.28, 77, "best", 5_980),
        ],
      },
    }),
  ],
  skipped: [{ symbol: "TSLA", reason: "filtered by preset" }],
};

const call = (strike: number, bid: number, ask: number, delta: number, score: number, rec: string) => ({
  ...put("SOFI", strike, bid, ask, delta, score, rec, 7_421),
  symbol: `SOFI260717C${String(strike * 1000).padStart(8, "0")}`,
});

export const CALL_RESULTS: CallScreenResults = {
  symbol: "SOFI",
  cost_basis: 14.85,
  expiry: "2026-07-17",
  calls: [
    call(15, 0.79, 0.83, 0.47, 52, "ok"),
    call(16, 0.38, 0.41, 0.29, 83, "best"),
    call(17, 0.17, 0.19, 0.16, 60, "best"),
  ],
};

const RISK_LIMITS = {
  paper_only: true,
  max_contracts_per_symbol: 10,
  max_open_positions: 10,
  max_position_notional: 25_000,
  max_daily_notional: 50_000,
  put_delta_min: 0.15,
  put_delta_max: 0.35,
  call_delta_min: 0.15,
  call_delta_max: 0.35,
  approval_ttl_seconds: 900,
  quote_max_age_seconds: 60,
};

const TRADING = { tripped: false, global: { tripped: false, reason: null }, accounts: [] };

export const STOPPED = {
  tripped: true,
  global: { tripped: false, reason: null },
  accounts: [
    { account_id: "paper", kill_switch: true, reason: "Stepping away for the week" },
  ],
};

interface Failure {
  status: number;
  body: { error: string; code?: string; reasons?: string[] };
}

export const fail = (status: number, error: string, reasons?: string[]): Failure => ({
  status,
  body: { error, code: status < 500 ? "fail_closed" : "internal_error", ...(reasons ? { reasons } : {}) },
});

const isFailure = (value: unknown): value is Failure =>
  typeof value === "object" && value !== null && "status" in value && "body" in value;

/**
 * A response body, a `fail(...)`, `"hang"` to keep a panel loading, `"cut off"` for a success whose
 * body ends halfway, or a function of the request.
 */
export type Mock = unknown | ((route: Route) => unknown);

const DEFAULTS: Record<string, Mock> = {
  "GET /api/me": { email: "you@example.com" },
  "GET /api/features": {
    alpaca_oauth: false,
    paper_only: true,
    dev_user_switch: false,
    free_plan_unavailable: ["P/E", "ROE", "margins", "dividend", "beta", "D/E", "sales growth"],
  },
  "GET /api/account": ACCOUNT,
  "GET /api/account/budget": { confirmed: true, budget: 60_000 },
  "POST /api/account/budget": { confirmed: true },
  "GET /api/positions": { positions: POSITIONS, wheel_state: WHEEL_STATE },
  "GET /api/orders": { orders: ORDERS },
  "GET /api/approvals": { approvals: APPROVALS },
  "GET /api/kill-switch": TRADING,
  "POST /api/kill-switch": { tripped: true, canceled: [], cancel_errors: [] },
  "GET /api/risk-limits": RISK_LIMITS,
  "GET /api/keys/status": {
    providers: [
      { provider: "alpaca", key_name: "api_key", masked: "••••••••" },
      { provider: "alpaca", key_name: "secret_key", masked: "••••••••" },
      { provider: "finnhub", key_name: "api_key", masked: "••••••••" },
    ],
  },
  "POST /api/keys/alpaca": { stored: true },
  "POST /api/keys/finnhub": { stored: true },
  "POST /api/keys/alpaca/verify": { valid: true },
  "DELETE /api/keys/alpaca": { deleted: true },
  "POST /api/screen/puts": { run_id: "puts" },
  "POST /api/screen/calls": { run_id: "calls" },
  "GET /api/screen/runs/puts": { status: "completed", results: PUT_RESULTS },
  "GET /api/screen/runs/calls": { status: "completed", results: CALL_RESULTS },
  "POST /api/proposals": { status: "pending_approval", approval_id: "b001" },
};

/** Answers every `/api` call from fixtures. Unlisted calls fail the request loudly. */
export async function mockApi(page: Page, overrides: Record<string, Mock> = {}): Promise<void> {
  const mocks = { ...DEFAULTS, ...overrides };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const key = `${request.method()} ${new URL(request.url()).pathname}`;
    const mock = mocks[key];
    const value = typeof mock === "function" ? await mock(route) : mock;
    if (value === "hang") return;
    if (value === "cut off") {
      await route.fulfill({ status: 200, contentType: "application/json", body: '{"approvals":[{' });
      return;
    }
    if (value === undefined) {
      await route.fulfill({ status: 500, json: { error: `no fixture for ${key}` } });
    } else if (isFailure(value)) {
      await route.fulfill({ status: value.status, json: value.body });
    } else {
      await route.fulfill({ json: value });
    }
  });
}

export type Theme = "light" | "dark";

/** Fixes the clock and theme before the app runs. */
export async function prepare(page: Page, theme: Theme): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript((value) => window.localStorage.setItem("wheel-theme", value), theme);
}
