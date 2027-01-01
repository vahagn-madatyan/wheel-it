import { describe, expect, it } from "vitest";
import {
  AlpacaMarketCalendar,
  approvalExpiresAt,
  WeekdayMarketCalendar,
} from "../src/calendar/market";

describe("market calendar", () => {
  it("converts UTC to America/New_York for the session", () => {
    const calendar = new WeekdayMarketCalendar();
    expect(calendar.isMarketOpen(new Date("2026-06-15T14:00:00Z"))).toBe(true);
    expect(calendar.isMarketOpen(new Date("2026-06-15T20:30:00Z"))).toBe(false);
  });

  it("respects holidays and early closes from Alpaca calendar days", () => {
    const calendar = AlpacaMarketCalendar.fromDays([
      { date: "2026-06-15", open: "09:30", close: "16:00" },
      { date: "2026-11-27", open: "09:30", close: "13:00" },
    ]);
    expect(calendar.isMarketOpen(new Date("2026-07-03T14:00:00Z"))).toBe(false);
    expect(calendar.isMarketOpen(new Date("2026-11-27T17:00:00Z"))).toBe(true);
    expect(calendar.isMarketOpen(new Date("2026-11-27T18:30:00Z"))).toBe(false);
    const created = new Date("2026-11-27T17:50:00Z"); // 12:50 ET
    const expires = approvalExpiresAt(created, 15 * 60_000, calendar);
    expect(expires.toISOString()).toBe(
      calendar.sessionCloseOn(created).toISOString(),
    );
  });

  it("treats July 3, 2026 as closed when the Alpaca calendar has no session", () => {
    const calendar = AlpacaMarketCalendar.fromDays([
      { date: "2026-07-02", open: "09:30", close: "16:00" },
    ]);
    expect(calendar.isMarketOpen(new Date("2026-07-03T14:00:00Z"))).toBe(false);
  });

  it("cannot be forced open by env", () => {
    const calendar = new WeekdayMarketCalendar();
    const afterClose = new Date("2026-06-15T20:30:00Z");
    expect(calendar.isMarketOpen(afterClose)).toBe(false);
    expect(approvalExpiresAt(afterClose, 15 * 60_000, calendar).toISOString()).toBe(
      afterClose.toISOString(),
    );
  });
});
