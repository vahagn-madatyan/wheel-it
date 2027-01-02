import { applyD1Migrations, reset, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { authHeaders } from "./helpers";

const NOW = "2026-06-15T14:00:00Z";
const YESTERDAY = "2026-06-14T14:00:00Z";

const COUNTED_STATUSES = [
  "pending_approval",
  "approved",
  "submitting",
  "submitted",
  "accepted",
  "partially_filled",
  "filled",
  "unknown",
] as const;

const TERMINAL_STATUSES = [
  "rejected",
  "expired",
  "canceled",
  "cancelled",
  "failed",
] as const;

const PATHS = ["create", "submit", "alarm", "cron"] as const;

function headers(userId: string, extra: Record<string, string> = {}): HeadersInit {
  return { ...authHeaders(userId), "X-Wheel-Test-Now": NOW, ...extra };
}

async function queue(userId: string, extra: Record<string, string> = {}) {
  return SELF.fetch("https://example.com/api/proposals", {
    method: "POST",
    headers: headers(userId, extra),
    body: JSON.stringify({ underlying: "AAPL", choice: "sell_put" }),
  });
}

async function accountStub(userId: string) {
  const kill = await SELF.fetch("https://example.com/api/kill-switch", {
    headers: headers(userId),
  });
  const accountId = ((await kill.json()) as { accounts: Array<{ account_id: string }> })
    .accounts[0]?.account_id;
  const bindings = env as unknown as Env;
  return {
    accountId: accountId!,
    stub: bindings.TRADING_ACCOUNT.get(
      bindings.TRADING_ACCOUNT.idFromName(`${userId}:${accountId}`),
    ),
  };
}

async function seedSibling(
  userId: string,
  status: string,
  createdAt = NOW,
  filledAt?: string,
) {
  const queued = await queue(userId);
  const pending = (await queued.json()) as { approval_id: string };
  await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/reject`, {
    method: "POST",
    headers: headers(userId),
  });
  const { accountId, stub } = await accountStub(userId);
  await stub.rememberTestNow(NOW);
  await stub.seedLedgerForTest({
    userId,
    accountId,
    symbol: "AAPL260717P00055000",
    status,
    createdAt,
    ...(filledAt ? { filledAt } : {}),
    clientOrderId: `sibling-${status}`,
    notional: 5500,
  });
  return stub;
}

// Every account wakes itself once a second. Without this, the accounts of finished
// tests keep working in the background and can push a later test past its time limit.
afterEach(async () => {
  await reset();
  const bindings = env as unknown as Env;
  await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS ?? []);
});

describe("exposure invariant across paths", () => {
  for (const status of COUNTED_STATUSES) {
    for (const path of PATHS) {
      it(`counts a ${status} sibling on ${path}`, async () => {
        const userId = `inv-${status}-${path}`;
        if (path === "create") {
          await seedSibling(userId, status, NOW, status === "filled" ? NOW : undefined);
          const created = await queue(userId);
          expect(((await created.json()) as { status: string }).status).toBe("rejected");
          return;
        }
        const queued = await queue(userId);
        const pending = (await queued.json()) as { approval_id: string };
        const { stub } = await accountStub(userId);
        await stub.rememberTestNow(NOW);
        await stub.seedLedgerForTest({
          userId,
          accountId: (await accountStub(userId)).accountId,
          symbol: "AAPL260717P00055000",
          status,
          createdAt: NOW,
          ...(status === "filled" ? { filledAt: NOW } : {}),
          clientOrderId: `sibling-${status}`,
          notional: 5500,
        });
        await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
          method: "POST",
          headers: headers(userId, { "X-Wheel-Test-Defer-Submit": "1" }),
        });
        if (path === "submit") {
          const submitted = await SELF.fetch(
            `https://example.com/api/approvals/${pending.approval_id}/approve`,
            { method: "POST", headers: headers(userId) },
          );
          expect(submitted.status).toBe(409);
          expect(((await submitted.json()) as { status: string }).status).toBe("rejected");
          return;
        }
        if (path === "alarm") {
          await stub.runAlarmForTest();
        } else {
          const worker = (await import("../src/index")).default;
          await worker.scheduled({} as ScheduledController, env as unknown as Env);
        }
        const orders = await SELF.fetch("https://example.com/api/orders", {
          headers: headers(userId),
        });
        const listed = (await orders.json()) as {
          orders: Array<{ status: string; symbol: string }>;
        };
        const candidate = listed.orders.find((row) => row.symbol === "AAPL260717P00050000");
        expect(candidate).toBeTruthy();
        expect(["submitted", "accepted", "partially_filled"]).not.toContain(candidate?.status);
      });
    }
  }

  for (const status of TERMINAL_STATUSES) {
    for (const path of PATHS) {
      it(`does not count a ${status} sibling on ${path}`, async () => {
        const userId = `term-${status}-${path}`;
        if (path === "create") {
          await seedSibling(userId, status);
          const created = await queue(userId);
          expect(((await created.json()) as { status: string }).status).toBe("pending_approval");
          return;
        }
        const queued = await queue(userId);
        const pending = (await queued.json()) as { approval_id: string };
        const { accountId, stub } = await accountStub(userId);
        await stub.rememberTestNow(NOW);
        await stub.seedLedgerForTest({
          userId,
          accountId,
          symbol: "AAPL260717P00055000",
          status,
          createdAt: NOW,
          clientOrderId: `sibling-${status}`,
          notional: 5500,
        });
        await SELF.fetch(`https://example.com/api/approvals/${pending.approval_id}/approve`, {
          method: "POST",
          headers: headers(userId, { "X-Wheel-Test-Defer-Submit": "1" }),
        });
        if (path === "submit") {
          const submitted = await SELF.fetch(
            `https://example.com/api/approvals/${pending.approval_id}/approve`,
            { method: "POST", headers: headers(userId) },
          );
          expect(((await submitted.json()) as { status: string }).status).toBe("submitted");
          return;
        }
        if (path === "alarm") {
          await stub.runAlarmForTest();
        } else {
          const worker = (await import("../src/index")).default;
          await worker.scheduled({} as ScheduledController, env as unknown as Env);
        }
        const orders = await SELF.fetch("https://example.com/api/orders", {
          headers: headers(userId),
        });
        const listed = (await orders.json()) as {
          orders: Array<{ status: string; symbol: string }>;
        };
        const candidate = listed.orders.find((row) => row.symbol === "AAPL260717P00050000");
        expect(["submitted", "accepted"]).toContain(candidate?.status);
      });
    }
  }

  it("does not count a fill from a previous New York trade date", async () => {
    const userId = "filled-yesterday";
    await seedSibling(userId, "filled", YESTERDAY, YESTERDAY);
    const created = await queue(userId);
    expect(((await created.json()) as { status: string }).status).toBe("pending_approval");
  });
});
