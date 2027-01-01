import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { authHeaders } from "./helpers";

const NOW = "2026-06-15T14:00:00Z";

function headers(userId: string, extra: Record<string, string> = {}): HeadersInit {
  return { ...authHeaders(userId), "X-Wheel-Test-Now": NOW, ...extra };
}

async function queue(
  userId: string,
  extra: Record<string, unknown> = {},
  hdrs: Record<string, string> = {},
) {
  return SELF.fetch("https://example.com/api/proposals", {
    method: "POST",
    headers: headers(userId, hdrs),
    body: JSON.stringify({
      underlying: "AAPL",
      choice: "sell_put",
      ...extra,
    }),
  });
}

async function queueAt(
  userId: string,
  underlying: string,
  now: string,
  hdrs: Record<string, string> = {},
) {
  return SELF.fetch("https://example.com/api/proposals", {
    method: "POST",
    headers: { ...authHeaders(userId), "X-Wheel-Test-Now": now, ...hdrs },
    body: JSON.stringify({ underlying, choice: "sell_put" }),
  });
}

async function openFilledPut(
  userId: string,
  underlying: string,
  now: string,
  fillHeaders: Record<string, string> = {},
) {
  const queued = await queueAt(userId, underlying, now, fillHeaders);
  const pending = (await queued.json()) as { approval_id: string };
  await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
    method: "POST",
    headers: { ...authHeaders(userId), "X-Wheel-Test-Now": now },
  });
}

async function listFilled(userId: string, now: string) {
  const orders = await SELF.fetch("https://example.com/api/orders", {
    headers: { ...authHeaders(userId), "X-Wheel-Test-Now": now },
  });
  const listed = (await orders.json()) as {
    orders: Array<{ status: string; filledAt?: string }>;
  };
  return listed.orders.filter((row) => row.status === "filled");
}

describe("HTTP contract: server-generated proposals", () => {
  it("rejects client-supplied side, intent_type, limit price, and risk fields", async () => {
    const response = await queue("risk-client", {
      side: "buy",
      intent_type: "close_position",
      limit_price: 0.01,
      delta: -0.9,
      quote_timestamp: "2020-01-01T00:00:00Z",
      earnings_date: "2026-06-16",
      daily_pnl: -9999,
      open_positions: 99,
      bid: 0.01,
      ask: 9.99,
    });
    expect(response.status).toBe(400);
  });

  it("refuses close_position on an option the account does not hold", async () => {
    const response = await queue("close-unheld", { choice: "close_position" });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/held/);
  });

  it("ignores nothing by accepting only underlying and choice", async () => {
    const response = await queue("proposal-ok");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe("pending_approval");
  });

  it("fails closed when the quote source is missing", async () => {
    const response = await queue("risk-missing-quote", {}, { "X-Wheel-Test-Missing-Source": "quote" });
    expect(response.status).toBe(409);
  });

  it("fails closed when earnings are missing", async () => {
    const response = await queue("risk-missing-earn", {}, { "X-Wheel-Test-Missing-Source": "earnings" });
    expect(response.status).toBe(409);
  });

  it("fails closed when account P&L is missing", async () => {
    const response = await queue("risk-missing-acct", {}, { "X-Wheel-Test-Missing-Source": "account" });
    expect(response.status).toBe(409);
  });
});

describe("HTTP contract: approve, submit, reject, kill switch", () => {
  it("approves and submits through the gateway", async () => {
    const queued = await queue("flow-submit");
    const pending = (await queued.json()) as { approval_id: string };
    const approved = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      { method: "POST", headers: headers("flow-submit") },
    );
    expect(approved.status).toBe(200);
    const body = (await approved.json()) as { status: string };
    expect(body.status).toBe("submitted");
  });

  it("refuses submit when the kill switch trips between approve and submit", async () => {
    const queued = await queue("flow-kill");
    const pending = (await queued.json()) as { approval_id: string };
    const approved = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("flow-kill", { "X-Wheel-Test-Defer-Submit": "1" }),
      },
    );
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as { status: string }).status).toBe("approved");
    await SELF.fetch("https://example.com/api/kill-switch", {
      method: "POST",
      headers: headers("flow-kill"),
      body: JSON.stringify({ tripped: true }),
    });
    const worker = (await import("../src/index")).default;
    await worker.scheduled({} as ScheduledController, env as unknown as Env);
    const orders = await SELF.fetch("https://example.com/api/orders", {
      headers: headers("flow-kill"),
    });
    const body = (await orders.json()) as { orders: Array<{ status: string }> };
    expect(body.orders[0]?.status).toBe("approved");
  });

  it("reject updates approval and ledger state", async () => {
    const queued = await queue("flow-reject");
    const pending = (await queued.json()) as { approval_id: string };
    const rejected = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/reject`,
      { method: "POST", headers: headers("flow-reject") },
    );
    expect(rejected.status).toBe(200);
    const orders = await SELF.fetch("https://example.com/api/orders", {
      headers: headers("flow-reject"),
    });
    const body = (await orders.json()) as { orders: Array<{ status: string }> };
    expect(body.orders[0]?.status).toBe("rejected");
  });

  it("writes D1 ledger audit rows on transitions", async () => {
    await queue("flow-audit");
    const bindings = env as unknown as Env;
    const row = await bindings.DB.prepare(
      "SELECT status FROM order_ledger WHERE user_id = ?",
    )
      .bind("flow-audit")
      .first<{ status: string }>();
    expect(row?.status).toBe("pending_approval");
  });

  it("applies the D1 global kill switch before queueing", async () => {
    const bindings = env as unknown as Env;
    await bindings.DB.prepare(
      "UPDATE global_kill_switch SET tripped = 1, reason = 'ops halt' WHERE id = 1",
    ).run();
    const response = await queue("global-kill");
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe("rejected");
    await bindings.DB.prepare(
      "UPDATE global_kill_switch SET tripped = 0, reason = NULL WHERE id = 1",
    ).run();
  });

  it("reports the global kill switch on GET", async () => {
    const bindings = env as unknown as Env;
    await queue("global-get");
    await bindings.DB.prepare(
      "UPDATE global_kill_switch SET tripped = 1, reason = 'ops halt' WHERE id = 1",
    ).run();
    const response = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: headers("global-get"),
    });
    const body = (await response.json()) as {
      tripped: boolean;
      global: { tripped: boolean };
    };
    expect(body.global.tripped).toBe(true);
    expect(body.tripped).toBe(true);
    await bindings.DB.prepare(
      "UPDATE global_kill_switch SET tripped = 0, reason = NULL WHERE id = 1",
    ).run();
  });

  it("applies the request-time kill switch to close_position", async () => {
    await queue("close-kill");
    await SELF.fetch("https://example.com/api/kill-switch", {
      method: "POST",
      headers: headers("close-kill"),
      body: JSON.stringify({ tripped: true }),
    });
    const response = await queue(
      "close-kill",
      { choice: "close_position" },
      { "X-Wheel-Test-Hold": "AAPL260717P00050000" },
    );
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe("rejected");
  });

  it("rejects an unowned account id before building a DO name", async () => {
    await queue("owner-only");
    const stolen = await SELF.fetch(
      "https://example.com/api/proposals?account_id=not-owned",
      {
        method: "POST",
        headers: headers("intruder"),
        body: JSON.stringify({
          underlying: "AAPL",
          choice: "sell_put",
          account_id: "not-owned",
        }),
      },
    );
    expect(stolen.status).toBe(404);
  });

  it("refuses a second proposal on another strike of the same underlying", async () => {
    const first = await queue("cap-two-strikes");
    expect(first.status).toBe(200);
    expect(((await first.json()) as { status: string }).status).toBe("pending_approval");
    const second = await queue("cap-two-strikes");
    const body = (await second.json()) as { status: string; reasons?: string[] };
    expect(body.status).toBe("rejected");
    expect((body.reasons ?? []).join(" ")).toMatch(/contracts per symbol/);
  });

  it("uses the held share cost basis for covered calls and ignores the client value", async () => {
    const response = await SELF.fetch("https://example.com/api/screen/calls", {
      method: "POST",
      headers: headers("call-basis", {
        "X-Wheel-Test-Hold-Shares": "AAPL",
        "X-Wheel-Test-Cost-Basis": "42.5",
      }),
      body: JSON.stringify({ symbol: "AAPL", cost_basis: 1 }),
    });
    expect(response.status).toBe(202);
    const { run_id: runId } = (await response.json()) as { run_id: string };
    const run = await SELF.fetch(`https://example.com/api/screen/runs/${runId}`, {
      headers: headers("call-basis"),
    });
    const row = (await run.json()) as { params: string };
    const params = JSON.parse(row.params) as { cost_basis: number };
    expect(params.cost_basis).toBe(42.5);
  });

  it("fails closed at submit when the fresh quote is unavailable", async () => {
    const queued = await queue("submit-fresh");
    const pending = (await queued.json()) as { approval_id: string };
    const approved = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("submit-fresh", { "X-Wheel-Test-Missing-Source": "quote" }),
      },
    );
    expect(approved.status).toBe(409);
  });

  it("stores the server limit on the proposal and refuses a worse fresh sell quote", async () => {
    const queued = await queue("submit-rebind");
    const pending = (await queued.json()) as { approval_id: string; limit_price: number };
    expect(pending.limit_price).toBe(1.24);
    const ordersBefore = await SELF.fetch("https://example.com/api/orders", {
      headers: headers("submit-rebind"),
    });
    const listedBefore = (await ordersBefore.json()) as {
      orders: Array<{ limitPrice: number }>;
    };
    expect(listedBefore.orders[0]?.limitPrice).toBe(1.24);
    const approved = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("submit-rebind", {
          "X-Wheel-Test-Quote-Bid": "1.10",
          "X-Wheel-Test-Quote-Ask": "1.12",
        }),
      },
    );
    expect(approved.status).toBe(409);
    expect(((await approved.json()) as { error: string }).error).toMatch(/approved sell limit|fail closed/);
  });

  it("sends a better fresh sell limit and persists the sent price", async () => {
    const queued = await queue("submit-better");
    const pending = (await queued.json()) as { approval_id: string; limit_price: number };
    expect(pending.limit_price).toBe(1.24);
    const approved = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("submit-better", {
          "X-Wheel-Test-Quote-Bid": "1.30",
          "X-Wheel-Test-Quote-Ask": "1.32",
        }),
      },
    );
    expect(approved.status).toBe(200);
    const body = (await approved.json()) as { status: string; limit_price: number };
    expect(body.status).toBe("submitted");
    expect(body.limit_price).toBe(1.3);
    const orders = await SELF.fetch("https://example.com/api/orders", {
      headers: headers("submit-better"),
    });
    const listed = (await orders.json()) as {
      orders: Array<{ limitPrice: number; sentLimitPrice: number }>;
    };
    expect(listed.orders[0]?.limitPrice).toBe(1.24);
    expect(listed.orders[0]?.sentLimitPrice).toBe(1.3);
  });

  it("caps client screening buying power at the account budget", async () => {
    const submit = await SELF.fetch("https://example.com/api/screen/puts", {
      method: "POST",
      headers: headers("bp-cap"),
      body: JSON.stringify({ symbols: ["AAPL"], buying_power: 50000 }),
    });
    expect(submit.status).toBe(202);
    const { run_id: runId } = (await submit.json()) as { run_id: string };
    const run = await SELF.fetch(`https://example.com/api/screen/runs/${runId}`, {
      headers: headers("bp-cap"),
    });
    const row = (await run.json()) as { params: string };
    const params = JSON.parse(row.params) as { buying_power: number };
    expect(params.buying_power).toBe(10000);
  });

  it("refuses a second opening proposal after an unfilled submit", async () => {
    const queued = await queue("working-unfilled");
    const pending = (await queued.json()) as { approval_id: string };
    const approved = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      { method: "POST", headers: headers("working-unfilled") },
    );
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as { status: string }).status).toBe("submitted");
    const second = await queue("working-unfilled");
    const body = (await second.json()) as { status: string; reasons?: string[] };
    expect(body.status).toBe("rejected");
    expect((body.reasons ?? []).join(" ")).toMatch(/contracts per symbol/);
  });

  it("refuses submit of a second opening order while the first is working", async () => {
    const first = await queue("working-submit");
    const firstPending = (await first.json()) as { approval_id: string };
    const submitted = await SELF.fetch(
      `https://example.com/api/approvals/${firstPending.approval_id}/approve`,
      { method: "POST", headers: headers("working-submit") },
    );
    expect(((await submitted.json()) as { status: string }).status).toBe("submitted");
    const second = await queue("working-submit");
    expect(((await second.json()) as { status: string }).status).toBe("rejected");
  });

  it("requires an owned account_id when screening with multiple accounts", async () => {
    await queue("multi-budget");
    const bindings = env as unknown as Env;
    await bindings.DB.prepare(
      `INSERT INTO account_settings
       (user_id, account_id, paper, live_trading_opt_in, budget, kill_switch, auto_approve, created_at, updated_at)
       VALUES (?, ?, 1, 0, 8000, 0, 0, ?, ?)`,
    )
      .bind("multi-budget", "acct-two", new Date().toISOString(), new Date().toISOString())
      .run();
    const response = await SELF.fetch("https://example.com/api/screen/puts", {
      method: "POST",
      headers: headers("multi-budget"),
      body: JSON.stringify({ symbols: ["AAPL"], buying_power: 50000 }),
    });
    expect(response.status).toBe(409);
  });

  it("returns broker account values instead of hardcoded balances", async () => {
    await SELF.fetch("https://example.com/api/keys/alpaca", {
      method: "POST",
      headers: headers("acct-real"),
      body: JSON.stringify({
        key_value: "AKTEST123",
        key_name: "api_key",
        is_paper: true,
      }),
    });
    await queue("acct-real");
    const response = await SELF.fetch(
      "https://example.com/api/account?test_buying_power=12345",
      { headers: headers("acct-real") },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      available: boolean;
      buying_power: number;
      cash: number;
    };
    expect(body.available).toBe(true);
    expect(body.buying_power).toBe(12345);
    expect(body.cash).toBe(12345);
  });

  it("allows only one of two concurrent proposals for the same underlying", async () => {
    await SELF.fetch("https://example.com/api/orders", {
      headers: headers("concurrent-propose"),
    });
    const slow = { "X-Wheel-Test-Slow-Open-Orders": "40" };
    const [first, second] = await Promise.all([
      queue("concurrent-propose", {}, slow),
      queue("concurrent-propose", {}, slow),
    ]);
    const bodies = await Promise.all([first.json(), second.json()]) as Array<{
      status?: string;
    }>;
    const pending = bodies.filter((body) => body.status === "pending_approval");
    const rejected = bodies.filter((body) => body.status === "rejected");
    expect(pending).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it("fails safe when two approved siblings share one underlying", async () => {
    const queued = await queue("sibling-fail-safe");
    const pending = (await queued.json()) as { approval_id: string };
    await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("sibling-fail-safe", { "X-Wheel-Test-Defer-Submit": "1" }),
      },
    );
    const kill = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: headers("sibling-fail-safe"),
    });
    const accountId = ((await kill.json()) as { accounts: Array<{ account_id: string }> })
      .accounts[0]?.account_id;
    const bindings = env as unknown as Env;
    const stub = bindings.TRADING_ACCOUNT.get(
      bindings.TRADING_ACCOUNT.idFromName(`sibling-fail-safe:${accountId}`),
    );
    const secondId = await stub.seedApprovedForTest({
      userId: "sibling-fail-safe",
      accountId: accountId!,
      symbol: "AAPL260717P00055000",
      nowIso: NOW,
    });
    const first = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      { method: "POST", headers: headers("sibling-fail-safe") },
    );
    const second = await SELF.fetch(
      `https://example.com/api/approvals/${secondId}/approve`,
      { method: "POST", headers: headers("sibling-fail-safe") },
    );
    expect(first.status).toBe(409);
    expect(second.status).toBe(409);
    const firstBody = (await first.json()) as { error: string };
    const secondBody = (await second.json()) as { error: string };
    expect(firstBody.error).toMatch(/max contracts|daily notional|still open/);
    expect(secondBody.error).toMatch(/max contracts|daily notional|still open/);
    const orders = await SELF.fetch("https://example.com/api/orders", {
      headers: headers("sibling-fail-safe"),
    });
    const listed = (await orders.json()) as {
      orders: Array<{ status: string; brokerOrderId?: string | null }>;
    };
    expect(listed.orders.filter((row) => row.brokerOrderId).length).toBe(0);
  });

  it("allows only one of two different approved proposals to submit", async () => {
    const queued = await queue("concurrent-submit");
    const pending = (await queued.json()) as { approval_id: string };
    await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("concurrent-submit", { "X-Wheel-Test-Defer-Submit": "1" }),
      },
    );
    const kill = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: headers("concurrent-submit"),
    });
    const accountId = ((await kill.json()) as { accounts: Array<{ account_id: string }> })
      .accounts[0]?.account_id;
    const bindings = env as unknown as Env;
    const stub = bindings.TRADING_ACCOUNT.get(
      bindings.TRADING_ACCOUNT.idFromName(`concurrent-submit:${accountId}`),
    );
    const secondId = await stub.seedApprovedForTest({
      userId: "concurrent-submit",
      accountId: accountId!,
      symbol: "AAPL260717P00055000",
      nowIso: NOW,
    });
    const slow = { "X-Wheel-Test-Slow-Open-Orders": "40" };
    const submits = await Promise.all([
      SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
        method: "POST",
        headers: headers("concurrent-submit", slow),
      }),
      SELF.fetch(`https://example.com/api/approvals/${secondId}/approve`, {
        method: "POST",
        headers: headers("concurrent-submit", slow),
      }),
    ]);
    const submitBodies = await Promise.all(
      submits.map(async (row) => ({
        http: row.status,
        body: (await row.json()) as { status?: string; error?: string; reasons?: string[] },
      })),
    );
    expect(submitBodies.filter((row) => row.body.status === "submitted")).toHaveLength(0);
    expect(submitBodies.every((row) => row.http === 409)).toBe(true);
    expect(
      submitBodies.every((row) =>
        `${row.body.error ?? ""} ${(row.body.reasons ?? []).join(" ")}`.match(
          /max contracts|daily notional|still open/,
        ),
      ),
    ).toBe(true);
    const orders = await SELF.fetch("https://example.com/api/orders", {
      headers: headers("concurrent-submit"),
    });
    const listed = (await orders.json()) as {
      orders: Array<{ status: string; brokerOrderId?: string | null }>;
    };
    expect(
      listed.orders.filter((row) =>
        ["submitted", "accepted", "partially_filled"].includes(row.status),
      ),
    ).toHaveLength(0);
    expect(listed.orders.filter((row) => row.brokerOrderId).length).toBe(0);
  });

  it("reconciles a fill so the contract count is the position only", async () => {
    const queued = await queue("fill-life");
    const pending = (await queued.json()) as { approval_id: string };
    await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
      method: "POST",
      headers: headers("fill-life"),
    });
    const afterFill = await queue("fill-life", {}, { "X-Wheel-Test-Fill-Orders": "1" });
    expect(((await afterFill.json()) as { status: string }).status).toBe("rejected");
    const orders = await SELF.fetch("https://example.com/api/orders", {
      headers: headers("fill-life"),
    });
    const listed = (await orders.json()) as { orders: Array<{ status: string }> };
    expect(listed.orders.some((row) => row.status === "filled")).toBe(true);
    expect(
      listed.orders.some((row) => row.status === "filled" && Boolean((row as { filledAt?: string }).filledAt)),
    ).toBe(true);
  });

  it("uses the broker filled_at when reconciling a fill", async () => {
    const userId = "broker-filled-at";
    const created = "2026-06-12T14:00:00Z";
    const brokerFilledAt = "2026-06-15T03:50:00Z";
    const reconcileAt = "2026-06-15T14:00:00Z";
    const fillHeaders = {
      "X-Wheel-Test-Now": created,
      "X-Wheel-Test-Fill-Orders": "1",
      "X-Wheel-Test-Filled-At": brokerFilledAt,
    };
    await openFilledPut(userId, "AAPL", created);
    await openFilledPut(userId, "MSFT", created);
    await queueAt(userId, "GOOG", created, fillHeaders);

    const listed = await listFilled(userId, reconcileAt);
    expect(listed).toHaveLength(2);
    for (const row of listed) {
      expect(row.filledAt).toBe("2026-06-15T03:50:00.000Z");
    }

    const jun14 = await queueAt(userId, "GOOG", "2026-06-14T14:00:00Z");
    const jun14Body = (await jun14.json()) as { status: string; reasons?: string[] };
    expect(jun14Body.status).toBe("rejected");
    expect((jun14Body.reasons ?? []).join(" ")).toMatch(/daily notional/);

    const jun15 = await queueAt(userId, "GOOG", reconcileAt);
    expect(((await jun15.json()) as { status: string }).status).toBe("pending_approval");
  });

  it("uses the reconcile clock when the broker omits filled_at", async () => {
    const userId = "broker-filled-at-missing";
    const created = "2026-06-12T14:00:00Z";
    const reconcileAt = "2026-06-15T14:00:00Z";
    await openFilledPut(userId, "AAPL", created);
    await openFilledPut(userId, "MSFT", created);
    await queueAt(userId, "GOOG", reconcileAt, {
      "X-Wheel-Test-Fill-Orders": "1",
      "X-Wheel-Test-Omit-Filled-At": "1",
    });

    const listed = await listFilled(userId, reconcileAt);
    expect(listed).toHaveLength(2);
    for (const row of listed) {
      expect(row.filledAt).toBe("2026-06-15T14:00:00.000Z");
    }

    const jun15 = await queueAt(userId, "GOOG", reconcileAt);
    const jun15Body = (await jun15.json()) as { status: string; reasons?: string[] };
    expect(jun15Body.status).toBe("rejected");
    expect((jun15Body.reasons ?? []).join(" ")).toMatch(/daily notional/);

    const jun16 = await queueAt(userId, "GOOG", "2026-06-16T14:00:00Z");
    expect(((await jun16.json()) as { status: string }).status).toBe("pending_approval");
  });

  it("allows a new proposal after the filled position closes", async () => {
    const queued = await queue("close-reopen");
    const pending = (await queued.json()) as { approval_id: string };
    await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
      method: "POST",
      headers: headers("close-reopen"),
    });
    await queue("close-reopen", {}, { "X-Wheel-Test-Fill-Orders": "1" });
    const closed = await queue("close-reopen", { choice: "close_position" });
    const closePending = (await closed.json()) as { approval_id?: string; status: string };
    expect(closePending.status).toBe("pending_approval");
    const closeSubmit = await SELF.fetch(
      `https://example.com/api/approvals/${closePending.approval_id}/approve`,
      { method: "POST", headers: headers("close-reopen") },
    );
    expect(((await closeSubmit.json()) as { status: string }).status).toBe("submitted");
    const stillHeld = await queue("close-reopen");
    expect(((await stillHeld.json()) as { status: string }).status).toBe("rejected");
    const again = await queue("close-reopen", {}, { "X-Wheel-Test-Fill-Orders": "1" });
    const againBody = (await again.json()) as { status: string; reasons?: string[] };
    expect(againBody.status, (againBody.reasons ?? []).join(",")).toBe("pending_approval");
  });

  it("keeps a submitted row counted when status lookup fails", async () => {
    const queued = await queue("status-fail");
    const pending = (await queued.json()) as { approval_id: string };
    await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
      method: "POST",
      headers: headers("status-fail"),
    });
    const second = await queue("status-fail", {}, { "X-Wheel-Test-Fail-Status": "1" });
    expect(((await second.json()) as { status: string }).status).toBe("rejected");
  });

  it("fails closed when open orders cannot be fetched at creation or submit", async () => {
    const created = await queue(
      "open-orders-create",
      {},
      { "X-Wheel-Test-Fail-Open-Orders": "1" },
    );
    expect(created.status).toBe(409);
    expect(((await created.json()) as { error: string }).error).toMatch(/open orders failed: 503/);
    const queued = await queue("open-orders-submit");
    const pending = (await queued.json()) as { approval_id: string };
    const submitted = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("open-orders-submit", {
          "X-Wheel-Test-Fail-Open-Orders": "1",
        }),
      },
    );
    expect(submitted.status).toBe(409);
  });

  it("refuses a worse buy-to-close quote and accepts a better one", async () => {
    const queued = await queue("close-limit");
    const pending = (await queued.json()) as { approval_id: string };
    await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
      method: "POST",
      headers: headers("close-limit"),
    });
    await queue("close-limit", {}, { "X-Wheel-Test-Fill-Orders": "1" });
    const closed = await queue("close-limit", { choice: "close_position" });
    const closePending = (await closed.json()) as { approval_id: string; limit_price: number };
    expect(closePending.limit_price).toBe(1.26);
    const worse = await SELF.fetch(
      `https://example.com/api/approvals/${closePending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("close-limit", {
          "X-Wheel-Test-Quote-Bid": "1.38",
          "X-Wheel-Test-Quote-Ask": "1.40",
        }),
      },
    );
    expect(worse.status).toBe(409);
    expect(((await worse.json()) as { error: string }).error).toMatch(/approved buy limit|fail closed/);
    const better = await SELF.fetch(
      `https://example.com/api/approvals/${closePending.approval_id}/approve`,
      {
        method: "POST",
        headers: headers("close-limit", {
          "X-Wheel-Test-Quote-Bid": "1.18",
          "X-Wheel-Test-Quote-Ask": "1.20",
        }),
      },
    );
    expect(better.status).toBe(200);
    expect(((await better.json()) as { limit_price: number }).limit_price).toBe(1.2);
  });

  it("keeps filled opening notional on the NY trade date after a close", async () => {
    const approve = (userId: string, approvalId: string) =>
      SELF.fetch(`https://example.com/api/approvals/${approvalId}/approve`, {
        method: "POST",
        headers: headers(userId),
      });
    const first = await queue("daily-cap");
    await approve("daily-cap", ((await first.json()) as { approval_id: string }).approval_id);
    await queue("daily-cap", {}, { "X-Wheel-Test-Fill-Orders": "1" });
    const closeOne = await queue("daily-cap", { choice: "close_position" });
    await approve("daily-cap", ((await closeOne.json()) as { approval_id: string }).approval_id);
    const second = await queue("daily-cap", {}, { "X-Wheel-Test-Fill-Orders": "1" });
    const secondBody = (await second.json()) as { status: string; approval_id: string };
    expect(secondBody.status).toBe("pending_approval");
    await approve("daily-cap", secondBody.approval_id);
    await queue("daily-cap", {}, { "X-Wheel-Test-Fill-Orders": "1" });
    const closeTwo = await queue("daily-cap", { choice: "close_position" });
    await approve("daily-cap", ((await closeTwo.json()) as { approval_id: string }).approval_id);
    await queue("daily-cap", { choice: "close_position" }, { "X-Wheel-Test-Fill-Orders": "1" });
    const third = await queue("daily-cap");
    const thirdBody = (await third.json()) as { status: string; reasons?: string[] };
    expect(thirdBody.status).toBe("rejected");
    expect((thirdBody.reasons ?? []).join(" ")).toMatch(/daily notional/);
    const nextDay = await SELF.fetch("https://example.com/api/proposals", {
      method: "POST",
      headers: {
        ...headers("daily-cap"),
        "X-Wheel-Test-Now": "2026-06-16T14:00:00Z",
      },
      body: JSON.stringify({ underlying: "AAPL", choice: "sell_put" }),
    });
    expect(((await nextDay.json()) as { status: string }).status).toBe("pending_approval");
  });

  it("rejects a free-form order POST", async () => {
    const response = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: headers("legacy-order"),
      body: JSON.stringify({
        symbol: "AAPL260717P00050000",
        intent_type: "sell_put",
        side: "sell",
        qty: 1,
      }),
    });
    expect(response.status).toBe(400);
  });
});
