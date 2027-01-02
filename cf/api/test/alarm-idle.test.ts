import { runInDurableObject, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { authHeaders } from "./helpers";

const NOW = "2026-06-15T14:00:00Z";

function headers(userId: string): HeadersInit {
  return { ...authHeaders(userId), "X-Wheel-Test-Now": NOW };
}

async function accountStub(userId: string) {
  const kill = await SELF.fetch("https://example.com/api/kill-switch", {
    headers: headers(userId),
  });
  const accountId = ((await kill.json()) as { accounts: Array<{ account_id: string }> })
    .accounts[0]?.account_id;
  const bindings = env as unknown as Env;
  return bindings.TRADING_ACCOUNT.get(
    bindings.TRADING_ACCOUNT.idFromName(`${userId}:${accountId}`),
  );
}

async function scheduledAlarm(stub: DurableObjectStub): Promise<number | null> {
  return runInDurableObject(stub, async (_instance, state) => state.storage.getAlarm());
}

describe("account alarm lifetime", () => {
  it("keeps an alarm while an approval is pending", async () => {
    const userId = "alarm-pending";
    const queued = await SELF.fetch("https://example.com/api/proposals", {
      method: "POST",
      headers: headers(userId),
      body: JSON.stringify({ underlying: "AAPL", choice: "sell_put" }),
    });
    expect(((await queued.json()) as { status: string }).status).toBe("pending_approval");
    const stub = await accountStub(userId);
    const alarmAt = await scheduledAlarm(stub);
    expect(alarmAt).not.toBeNull();
    expect(alarmAt!).toBeGreaterThan(Date.now());
  });

  it("clears the alarm after the queued order is rejected", async () => {
    const userId = "alarm-idle";
    const queued = await SELF.fetch("https://example.com/api/proposals", {
      method: "POST",
      headers: headers(userId),
      body: JSON.stringify({ underlying: "AAPL", choice: "sell_put" }),
    });
    const pending = (await queued.json()) as { approval_id: string };
    const stub = await accountStub(userId);
    expect(await scheduledAlarm(stub)).not.toBeNull();

    const rejected = await SELF.fetch(
      `https://example.com/api/approvals/${pending.approval_id}/reject`,
      { method: "POST", headers: headers(userId) },
    );
    expect(rejected.status).toBe(200);
    await stub.runAlarmForTest();

    expect(await scheduledAlarm(stub)).toBeNull();
  });
});
