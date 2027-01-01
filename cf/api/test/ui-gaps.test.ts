import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { authHeaders } from "./helpers";

const NOW = "2026-06-15T14:00:00Z";

function headers(userId: string, extra: Record<string, string> = {}): HeadersInit {
  return { ...authHeaders(userId), "X-Wheel-Test-Now": NOW, ...extra };
}

describe("UI API gaps", () => {
  it("keeps /api/me and budget isolated between users", async () => {
    const aliceMe = await SELF.fetch("https://example.com/api/me", {
      headers: authHeaders("alice-iso@example.com"),
    });
    const bobMe = await SELF.fetch("https://example.com/api/me", {
      headers: authHeaders("bob-iso@example.com"),
    });
    expect(((await aliceMe.json()) as { user_id: string }).user_id).toBe(
      "alice-iso@example.com",
    );
    expect(((await bobMe.json()) as { user_id: string }).user_id).toBe(
      "bob-iso@example.com",
    );

    const bobBudget = await SELF.fetch("https://example.com/api/account/budget", {
      method: "POST",
      headers: authHeaders("bob-iso@example.com"),
      body: JSON.stringify({ confirmed: true, budget: 25000 }),
    });
    expect(bobBudget.status).toBe(200);
    const bobOwned = (await bobBudget.json()) as { account_id: string; budget: number };
    expect(bobOwned.budget).toBe(25000);

    const stolenGet = await SELF.fetch(
      `https://example.com/api/account/budget?account_id=${bobOwned.account_id}`,
      { headers: authHeaders("alice-iso@example.com") },
    );
    expect(stolenGet.status).toBe(404);

    const stolenPost = await SELF.fetch(
      `https://example.com/api/account/budget?account_id=${bobOwned.account_id}`,
      {
        method: "POST",
        headers: authHeaders("alice-iso@example.com"),
        body: JSON.stringify({
          confirmed: true,
          budget: 1,
          account_id: bobOwned.account_id,
        }),
      },
    );
    expect(stolenPost.status).toBe(404);

    const bobRead = await SELF.fetch("https://example.com/api/account/budget", {
      headers: authHeaders("bob-iso@example.com"),
    });
    const bobBody = (await bobRead.json()) as { budget: number };
    expect(bobBody.budget).toBe(25000);
  });

  it("returns the Access subject email from GET /api/me", async () => {
    const response = await SELF.fetch("https://example.com/api/me", {
      headers: authHeaders("me-user@example.com"),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { email: string | null; user_id: string };
    expect(body.user_id).toBe("me-user@example.com");
    expect(body.email).toBe("me-user@example.com");
  });

  it("creates one account when dashboard and budget load together", async () => {
    const userId = "first-load-race";
    const [account, budget] = await Promise.all([
      SELF.fetch("https://example.com/api/account", { headers: authHeaders(userId) }),
      SELF.fetch("https://example.com/api/account/budget", { headers: authHeaders(userId) }),
    ]);
    expect(account.status).toBe(200);
    expect(budget.status).toBe(200);
    const confirmed = await SELF.fetch("https://example.com/api/account/budget", {
      method: "POST",
      headers: { ...authHeaders(userId), Origin: "https://example.com" },
      body: JSON.stringify({ confirmed: true, budget: 10000 }),
    });
    expect(confirmed.status).toBe(200);
    const bindings = env as unknown as Env;
    const rows = await bindings.DB.prepare(
      "SELECT account_id FROM account_settings WHERE user_id = ?",
    )
      .bind(userId)
      .all<{ account_id: string }>();
    expect(rows.results).toHaveLength(1);
  });

  it("rejects cross-origin mutating requests", async () => {
    const response = await SELF.fetch("https://example.com/api/account/budget", {
      method: "POST",
      headers: {
        ...authHeaders("csrf-user"),
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ confirmed: true, budget: 10000 }),
    });
    expect(response.status).toBe(403);
  });

  it("rejects mutating requests that omit Origin", async () => {
    const response = await SELF.fetch("https://example.com/api/account/budget", {
      method: "POST",
      headers: {
        "X-Wheel-Dev-User": "csrf-missing",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirmed: true, budget: 10000 }),
    });
    expect(response.status).toBe(403);
  });

  it("allows same-origin mutating requests", async () => {
    const response = await SELF.fetch("https://example.com/api/account/budget", {
      method: "POST",
      headers: {
        ...authHeaders("csrf-ok"),
        Origin: "https://example.com",
      },
      body: JSON.stringify({ confirmed: true, budget: 10000 }),
    });
    expect(response.status).toBe(200);
  });

  it("returns scored put screen results", async () => {
    const submit = await SELF.fetch("https://example.com/api/screen/puts", {
      method: "POST",
      headers: headers("screen-real"),
      body: JSON.stringify({ symbols: ["F"], preset: "moderate", buying_power: 50000 }),
    });
    expect(submit.status).toBe(202);
    const { run_id: runId } = (await submit.json()) as { run_id: string };
    const run = await SELF.fetch(`https://example.com/api/screen/runs/${runId}`, {
      headers: headers("screen-real"),
    });
    const body = (await run.json()) as {
      results: { results: Array<{ symbol: string; wheelScore?: number }> };
    };
    expect(body.results.results[0]?.symbol).toBe("F");
    expect(body.results.results[0]?.wheelScore).toBeGreaterThan(0);
  });

  it("includes symbol, intent, limit, and expiry on approvals", async () => {
    const queued = await SELF.fetch("https://example.com/api/proposals", {
      method: "POST",
      headers: headers("approval-join"),
      body: JSON.stringify({ underlying: "AAPL", choice: "sell_put" }),
    });
    expect(queued.status).toBe(200);
    const listed = await SELF.fetch("https://example.com/api/approvals", {
      headers: headers("approval-join"),
    });
    const body = (await listed.json()) as {
      approvals: Array<{
        symbol: string;
        intent_type: string;
        limit_price: number;
        expires_at: string;
        status: string;
      }>;
    };
    const pending = body.approvals.find((row) => row.status === "pending");
    expect(pending?.symbol).toMatch(/^AAPL/);
    expect(pending?.intent_type).toBe("sell_put");
    expect(pending?.limit_price).toBe(1.24);
    expect(pending?.expires_at).toBeTruthy();
  });

  it("returns the per-account kill switch reason", async () => {
    await SELF.fetch("https://example.com/api/proposals", {
      method: "POST",
      headers: headers("kill-reason"),
      body: JSON.stringify({ underlying: "AAPL", choice: "sell_put" }),
    });
    await SELF.fetch("https://example.com/api/kill-switch", {
      method: "POST",
      headers: headers("kill-reason"),
      body: JSON.stringify({ tripped: true, reason: "owner halt" }),
    });
    const response = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: headers("kill-reason"),
    });
    const body = (await response.json()) as {
      accounts: Array<{ reason: string | null; kill_switch: boolean }>;
    };
    expect(body.accounts[0]?.kill_switch).toBe(true);
    expect(body.accounts[0]?.reason).toBe("owner halt");
  });

  it("cancels open orders when the kill switch trips", async () => {
    const queued = await SELF.fetch("https://example.com/api/proposals", {
      method: "POST",
      headers: headers("kill-cancel"),
      body: JSON.stringify({ underlying: "AAPL", choice: "sell_put" }),
    });
    expect(queued.status).toBe(200);
    const queuedBody = (await queued.json()) as { approval_id: string };
    const approved = await SELF.fetch(
      `https://example.com/api/approvals/${queuedBody.approval_id}/approve`,
      { method: "POST", headers: headers("kill-cancel") },
    );
    expect(approved.status).toBe(200);
    const tripped = await SELF.fetch("https://example.com/api/kill-switch", {
      method: "POST",
      headers: headers("kill-cancel"),
      body: JSON.stringify({ tripped: true, reason: "owner halt" }),
    });
    expect(tripped.status).toBe(200);
    const body = (await tripped.json()) as { canceled: string[] };
    expect(body.canceled.length).toBeGreaterThan(0);
  });

  it("keeps every position on an underlying in wheel_state", async () => {
    await SELF.fetch("https://example.com/api/keys/alpaca", {
      method: "POST",
      headers: headers("wheel-legs"),
      body: JSON.stringify({ key_value: "AKTEST123", key_name: "api_key", is_paper: true }),
    });
    await SELF.fetch("https://example.com/api/proposals", {
      method: "POST",
      headers: headers("wheel-legs", { "X-Wheel-Test-Hold-Shares": "AAPL" }),
      body: JSON.stringify({ underlying: "MSFT", choice: "sell_put" }),
    });
    const kill = await SELF.fetch("https://example.com/api/kill-switch", {
      headers: headers("wheel-legs"),
    });
    const accountId = ((await kill.json()) as { accounts: Array<{ account_id: string }> })
      .accounts[0]?.account_id;
    const bindings = env as unknown as Env;
    const stub = bindings.TRADING_ACCOUNT.get(
      bindings.TRADING_ACCOUNT.idFromName(`wheel-legs:${accountId}`),
    );
    await stub.configureTestSources({ holdShares: "AAPL", shareCostBasis: 170 });
    const response = await SELF.fetch("https://example.com/api/positions", {
      headers: headers("wheel-legs"),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      positions: Array<{ symbol: string }>;
      wheel_state: Record<string, { positions: Array<{ symbol: string }> }>;
    };
    expect(body.positions.length).toBeGreaterThan(0);
    expect(body.wheel_state.AAPL?.positions.length).toBeGreaterThan(0);
  });
});
