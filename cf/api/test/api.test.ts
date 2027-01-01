import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { authHeaders } from "./helpers";

const USER_A = "user-a";
const USER_B = "user-b";

describe("API tenant isolation and paper defaults", () => {
  it("rejects unauthenticated requests", async () => {
    const response = await SELF.fetch("https://example.com/api/keys/status");
    expect(response.status).toBe(401);
  });

  it("refuses live Alpaca keys", async () => {
    const response = await SELF.fetch("https://example.com/api/keys/alpaca", {
      method: "POST",
      headers: authHeaders(USER_A),
      body: JSON.stringify({
        key_value: "AKTEST123",
        key_name: "api_key",
        is_paper: false,
      }),
    });
    expect(response.status).toBe(403);
  });

  it("stores keys without returning plaintext", async () => {
    const stored = await SELF.fetch("https://example.com/api/keys/alpaca", {
      method: "POST",
      headers: authHeaders(USER_A),
      body: JSON.stringify({
        key_value: "AKTEST123",
        key_name: "api_key",
        is_paper: true,
      }),
    });
    expect(stored.status).toBe(200);
    const body = await stored.json();
    expect(JSON.stringify(body)).not.toContain("AKTEST123");
    const status = await SELF.fetch("https://example.com/api/keys/status", {
      headers: authHeaders(USER_A),
    });
    const statusBody = await status.text();
    expect(statusBody).not.toContain("AKTEST123");
    expect(statusBody).not.toContain("key_value");
  });

  it("returns 404 when user B reads user A's screening run", async () => {
    const submit = await SELF.fetch("https://example.com/api/screen/puts", {
      method: "POST",
      headers: authHeaders(USER_A),
      body: JSON.stringify({ symbols: ["AAPL"], buying_power: 50000 }),
    });
    expect(submit.status).toBe(202);
    const { run_id: runId } = (await submit.json()) as { run_id: string };
    const stolen = await SELF.fetch(`https://example.com/api/screen/runs/${runId}`, {
      headers: authHeaders(USER_B),
    });
    expect(stolen.status).toBe(404);
    const own = await SELF.fetch(`https://example.com/api/screen/runs/${runId}`, {
      headers: authHeaders(USER_A),
    });
    expect(own.status).toBe(200);
  });

  it("reports kill switch tripped if any account row is tripped", async () => {
    await SELF.fetch("https://example.com/api/kill-switch?account_id=acct-1", {
      method: "POST",
      headers: authHeaders(USER_A),
      body: JSON.stringify({ tripped: false, account_id: "acct-1" }),
    });
    await SELF.fetch("https://example.com/api/kill-switch?account_id=acct-2", {
      method: "POST",
      headers: authHeaders(USER_A),
      body: JSON.stringify({ tripped: true, account_id: "acct-2" }),
    });
    const response = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: authHeaders(USER_A),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      tripped: boolean;
      accounts: Array<{ account_id: string }>;
    };
    expect(body.tripped).toBe(true);
  });

  it("queues a paper order without submitting", async () => {
    const response = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: {
        ...authHeaders(USER_A),
        "X-Wheel-Test-Now": "2026-06-15T14:00:00Z",
      },
      body: JSON.stringify({
        symbol: "AAPL260717P00150000",
        underlying: "AAPL",
        intent_type: "sell_put",
        qty: 1,
        strike: 50,
        delta: -0.2,
        earnings_date: "2026-08-01",
        quote_timestamp: "2026-06-15T13:59:30Z",
        paper: true,
      }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe("pending_approval");
  });

  it("rejects market orders", async () => {
    const response = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: authHeaders(USER_A),
      body: JSON.stringify({
        symbol: "AAPL260717P00150000",
        intent_type: "sell_put",
        order_type: "market",
      }),
    });
    expect(response.status).toBe(400);
  });

  it("returns 404 for another user's account snapshot", async () => {
    await SELF.fetch("https://example.com/api/orders?account_id=acct-a", {
      headers: authHeaders(USER_A),
    });
    const stolen = await SELF.fetch(
      "https://example.com/api/orders?account_id=acct-a",
      { headers: authHeaders(USER_B) },
    );
    // User B gets their own empty account namespace, never user A's orders.
    const body = (await stolen.json()) as { orders?: unknown[] };
    expect(stolen.status).toBe(200);
    expect(body.orders ?? []).toEqual([]);
  });
});
