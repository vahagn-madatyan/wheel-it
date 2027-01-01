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
