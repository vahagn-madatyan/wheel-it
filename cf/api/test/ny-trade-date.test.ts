import { describe, expect, it } from "vitest";
import { nyTradeDate } from "../src/calendar/market";
import { collectExposure } from "../src/sources";
import type { LedgerEntry } from "../src/ledger/memory";

function filled(overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    clientOrderId: "filled-1",
    userId: "u",
    accountId: "a",
    symbol: "AAPL260717P00050000",
    intentType: "sell_put",
    qty: 1,
    filledQty: 1,
    notional: 5000,
    status: "filled",
    createdAt: new Date("2026-06-15T14:00:00Z"),
    filledAt: new Date("2026-06-15T14:00:00Z"),
    rejectReasons: [],
    ...overrides,
  };
}

describe("nyTradeDate buckets", () => {
  it("rolls the New York date at 04:00 UTC in daylight time and 05:00 UTC in standard time", () => {
    expect(nyTradeDate(new Date("2026-06-16T03:59:59Z"))).toBe("2026-06-15");
    expect(nyTradeDate(new Date("2026-06-16T04:00:00Z"))).toBe("2026-06-16");
    expect(nyTradeDate(new Date("2026-01-16T04:59:59Z"))).toBe("2026-01-15");
    expect(nyTradeDate(new Date("2026-01-16T05:00:00Z"))).toBe("2026-01-16");
  });

  it("keeps the March 2026 DST change on the New York calendar", () => {
    expect(nyTradeDate(new Date("2026-03-08T04:59:59Z"))).toBe("2026-03-07");
    expect(nyTradeDate(new Date("2026-03-08T05:00:00Z"))).toBe("2026-03-08");
    expect(nyTradeDate(new Date("2026-03-08T06:59:59Z"))).toBe("2026-03-08");
    expect(nyTradeDate(new Date("2026-03-08T07:00:00Z"))).toBe("2026-03-08");
    expect(nyTradeDate(new Date("2026-03-09T03:59:59Z"))).toBe("2026-03-08");
    expect(nyTradeDate(new Date("2026-03-09T04:00:00Z"))).toBe("2026-03-09");
  });

  it("keeps the November 2026 DST change on the New York calendar", () => {
    expect(nyTradeDate(new Date("2026-11-01T03:59:59Z"))).toBe("2026-10-31");
    expect(nyTradeDate(new Date("2026-11-01T04:00:00Z"))).toBe("2026-11-01");
    expect(nyTradeDate(new Date("2026-11-01T05:59:59Z"))).toBe("2026-11-01");
    expect(nyTradeDate(new Date("2026-11-01T06:00:00Z"))).toBe("2026-11-01");
    expect(nyTradeDate(new Date("2026-11-02T04:59:59Z"))).toBe("2026-11-01");
    expect(nyTradeDate(new Date("2026-11-02T05:00:00Z"))).toBe("2026-11-02");
  });

  it("counts a fill from yesterday only when it filled today or is still working", () => {
    const createdYesterdayFilledToday = collectExposure({
      positions: [],
      ledger: [
        filled({
          createdAt: new Date("2026-06-15T14:00:00Z"),
          filledAt: new Date("2026-06-16T14:00:00Z"),
        }),
      ],
      openOrders: [],
      now: new Date("2026-06-16T14:00:00Z"),
    });
    expect(createdYesterdayFilledToday.dailyNotionalUsed).toBe(5000);

    const workingFromYesterday = collectExposure({
      positions: [],
      ledger: [
        filled({
          status: "submitted",
          filledQty: 0,
          filledAt: null,
          createdAt: new Date("2026-06-15T14:00:00Z"),
        }),
      ],
      openOrders: [],
      now: new Date("2026-06-16T14:00:00Z"),
    });
    expect(workingFromYesterday.dailyNotionalUsed).toBe(5000);

    const filledYesterday = collectExposure({
      positions: [],
      ledger: [
        filled({
          createdAt: new Date("2026-06-15T14:00:00Z"),
          filledAt: new Date("2026-06-15T20:00:00Z"),
        }),
      ],
      openOrders: [],
      now: new Date("2026-06-16T14:00:00Z"),
    });
    expect(filledYesterday.dailyNotionalUsed).toBe(0);
  });
});
