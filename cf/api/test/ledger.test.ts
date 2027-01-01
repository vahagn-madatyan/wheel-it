import { describe, expect, it } from "vitest";
import {
  DuplicateClientOrderId,
  IllegalLedgerTransition,
  OrderLedger,
  type LedgerEntry,
} from "../src/ledger/memory";

function entry(overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    clientOrderId: "cid-1",
    userId: "user-a",
    accountId: "acct-a",
    symbol: "AAPL",
    intentType: "sell_put",
    qty: 1,
    notional: 5000,
    status: "pending_approval",
    createdAt: new Date(),
    rejectReasons: [],
    ...overrides,
  };
}

describe("ledger", () => {
  it("reserve is idempotent for the same payload", () => {
    const ledger = new OrderLedger();
    const first = ledger.reserve(entry());
    const second = ledger.reserve(entry());
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.entry.clientOrderId).toBe(first.entry.clientOrderId);
  });

  it("rejects the same client id with a different payload", () => {
    const ledger = new OrderLedger();
    ledger.reserve(entry());
    expect(() => ledger.reserve(entry({ symbol: "MSFT" }))).toThrow(DuplicateClientOrderId);
  });

  it("mark submitted is idempotent", () => {
    const ledger = new OrderLedger();
    ledger.reserve(entry());
    ledger.markStatus("user-a", "cid-1", "approved", "pending_approval");
    ledger.markStatus("user-a", "cid-1", "submitting", "approved");
    ledger.markSubmitted("user-a", "cid-1", "broker-1");
    const again = ledger.markSubmitted("user-a", "cid-1", "broker-2");
    expect(again.brokerOrderId).toBe("broker-1");
  });

  it("records filledAt through markStatus", () => {
    const ledger = new OrderLedger();
    ledger.reserve(entry());
    ledger.markStatus("user-a", "cid-1", "approved", "pending_approval");
    ledger.markStatus("user-a", "cid-1", "submitting", "approved");
    ledger.markSubmitted("user-a", "cid-1", "broker-1");
    const filledAt = new Date("2026-06-15T15:30:00Z");
    ledger.markStatus("user-a", "cid-1", "filled", undefined, filledAt);
    expect(ledger.get("user-a", "cid-1")?.filledAt?.toISOString()).toBe(filledAt.toISOString());
    expect(ledger.get("user-a", "cid-1")?.status).toBe("filled");
  });

  it("refuses an illegal status transition", () => {
    const ledger = new OrderLedger();
    ledger.reserve(entry());
    expect(() => ledger.markStatus("user-a", "cid-1", "submitted")).toThrow(
      IllegalLedgerTransition,
    );
    expect(ledger.get("user-a", "cid-1")?.status).toBe("pending_approval");
    ledger.markStatus("user-a", "cid-1", "approved", "pending_approval");
    expect(() =>
      ledger.markStatus("user-a", "cid-1", "filled", "approved"),
    ).toThrow(IllegalLedgerTransition);
  });

  it("isolates users that share a client order id", () => {
    const ledger = new OrderLedger();
    ledger.reserve(entry({ userId: "user-a", clientOrderId: "shared" }));
    ledger.reserve(entry({ userId: "user-b", clientOrderId: "shared", accountId: "acct-b" }));
    expect(ledger.get("user-a", "shared")?.accountId).toBe("acct-a");
    expect(ledger.get("user-b", "shared")?.accountId).toBe("acct-b");
  });
});
