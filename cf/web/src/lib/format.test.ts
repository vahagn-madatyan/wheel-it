import assert from "node:assert/strict";
import test from "node:test";
import { clock, compactMoney, dayHeading, duration, money, percent, quantity, signedMoney } from "./format.ts";

test("money uses a real minus sign and never turns missing into zero", () => {
  assert.equal(money(1234.5), "$1,234.50");
  assert.equal(money(0), "$0.00");
  assert.equal(money(-124), "−$124.00");
  assert.equal(money(-0.001), "$0.00");
  for (const missing of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(money(missing), "—");
    assert.equal(signedMoney(missing), "—");
    assert.equal(percent(missing), "—");
    assert.equal(quantity(missing), "—");
  }
});

test("gains and losses are signed", () => {
  assert.equal(signedMoney(124), "+$124.00");
  assert.equal(signedMoney(-124), "−$124.00");
  assert.equal(signedMoney(0), "$0.00");
});

test("an over-budget percentage keeps its true value", () => {
  assert.equal(percent((55_250 / 10_000) * 100), "552.5%");
  assert.equal(percent(68), "68%");
});

test("axis ticks stay short", () => {
  assert.equal(compactMoney(-1200), "−$1,200");
  assert.equal(compactMoney(38_000), "$38K");
  assert.equal(compactMoney(12.5), "$13");
  assert.equal(compactMoney(2.25), "$2.25");
});

test("countdowns stop at zero", () => {
  assert.equal(clock(899_000), "14:59");
  assert.equal(clock(61_200), "1:02");
  assert.equal(clock(-5), "0:00");
});

test("durations read as words", () => {
  assert.equal(duration(900), "15 minutes");
  assert.equal(duration(60), "1 minute");
  assert.equal(duration(90), "90 seconds");
});

test("day headings name recent days", () => {
  const now = new Date(2026, 5, 12, 9);
  assert.equal(dayHeading(new Date(2026, 5, 12, 1).toISOString(), now), "Today");
  assert.equal(dayHeading(new Date(2026, 5, 11, 23).toISOString(), now), "Yesterday");
  assert.equal(dayHeading(new Date(2026, 5, 3, 12).toISOString(), now), "Wed, Jun 3");
  assert.equal(dayHeading(null, now), "Date unavailable");
});
