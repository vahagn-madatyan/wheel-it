import { describe, expect, it } from "vitest";
import { ApprovalStore } from "../src/approval/memory";
import {
  approvalExpiresAt,
  WeekdayMarketCalendar,
} from "../src/calendar/market";
import { installTestCalendar } from "./helpers";

describe("approval expiry", () => {
  it("expires after fifteen minutes during the session", () => {
    installTestCalendar();
    const created = new Date("2026-06-15T14:00:00Z");
    const expires = approvalExpiresAt(created, 15 * 60_000, new WeekdayMarketCalendar());
    expect(expires.toISOString()).toBe(new Date(created.getTime() + 15 * 60_000).toISOString());
  });

  it("expires at market close when sooner than ttl", () => {
    const created = new Date("2026-06-15T19:50:00Z"); // 15:50 ET
    const expires = approvalExpiresAt(created, 15 * 60_000, new WeekdayMarketCalendar());
    expect(expires.toISOString()).toBe(new Date("2026-06-15T20:00:00Z").toISOString());
  });

  it("expires immediately after the close", () => {
    installTestCalendar();
    const store = new ApprovalStore();
    const created = new Date("2026-06-15T20:30:00Z");
    const approval = store.create({
      userId: "u",
      accountId: "a",
      clientOrderId: "c1",
      now: created,
    });
    expect(approval.status).toBe("expired");
  });

  it("approves before expiry", () => {
    installTestCalendar();
    const store = new ApprovalStore();
    const created = new Date("2026-06-15T14:00:00Z");
    const approval = store.create({
      userId: "u",
      accountId: "a",
      clientOrderId: "c1",
      now: created,
    });
    const decided = store.approve(
      approval.approvalId,
      "u",
      new Date(created.getTime() + 5 * 60_000),
    );
    expect(decided.status).toBe("approved");
  });
});
