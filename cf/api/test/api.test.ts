import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { authHeaders } from "./helpers";

const USER_A = "user-a";
const USER_B = "user-b";
const NOW = "2026-06-15T14:00:00Z";

function tradeHeaders(userId: string, extra: Record<string, string> = {}): HeadersInit {
  return { ...authHeaders(userId), "X-Wheel-Test-Now": NOW, ...extra };
}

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
    const first = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: tradeHeaders(USER_A),
      body: JSON.stringify({
        symbol: "AAPL260717P00050000",
        intent_type: "sell_put",
        qty: 1,
      }),
    });
    expect(first.status).toBe(200);
    const listed = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: authHeaders(USER_A),
    });
    const before = (await listed.json()) as {
      accounts: Array<{ account_id: string }>;
    };
    const accountId = before.accounts[0]?.account_id;
    expect(accountId).toBeTruthy();
    await SELF.fetch(`https://example.com/api/kill-switch?account_id=${accountId}`, {
      method: "POST",
      headers: authHeaders(USER_A),
      body: JSON.stringify({ tripped: true, account_id: accountId }),
    });
    const response = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: authHeaders(USER_A),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { tripped: boolean };
    expect(body.tripped).toBe(true);
  });

  it("queues a paper order without submitting", async () => {
    const response = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: tradeHeaders("user-queue"),
      body: JSON.stringify({
        symbol: "AAPL260717P00050000",
        intent_type: "sell_put",
        qty: 1,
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
        symbol: "AAPL260717P00050000",
        intent_type: "sell_put",
        order_type: "market",
      }),
    });
    expect(response.status).toBe(400);
  });

  it("returns 404 for another user's account snapshot", async () => {
    const created = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: tradeHeaders("owner-a"),
      body: JSON.stringify({
        symbol: "AAPL260717P00050000",
        intent_type: "sell_put",
        qty: 1,
      }),
    });
    expect(created.status).toBe(200);
    const ownerKill = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: authHeaders("owner-a"),
    });
    const ownerBody = (await ownerKill.json()) as {
      accounts: Array<{ account_id: string }>;
    };
    const accountId = ownerBody.accounts[0]?.account_id;
    const stolen = await SELF.fetch(
      `https://example.com/api/orders?account_id=${accountId}`,
      { headers: authHeaders(USER_B) },
    );
    expect(stolen.status).toBe(404);
  });
});
