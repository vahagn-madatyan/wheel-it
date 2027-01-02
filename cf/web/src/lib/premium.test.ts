import assert from "node:assert/strict";
import test from "node:test";
import { estimatedPremium, summarizePremium } from "./premium.ts";

const NOW = new Date(2026, 5, 12, 15, 0);
const at = (day: number, month = 5) => new Date(2026, month, day, 11, 0).toISOString();

const fill = {
  intentType: "sell_put",
  filledQty: 2,
  limitPrice: 0.5,
  sentLimitPrice: 0.55,
  filledAt: at(10),
};

test("premium is filled contracts × 100 × limit, for sales only", () => {
  assert.equal(estimatedPremium(fill), 110);
  assert.equal(estimatedPremium({ ...fill, sentLimitPrice: null }), 100);
  assert.equal(estimatedPremium({ ...fill, intentType: "sell_call" }), 110);
  assert.equal(estimatedPremium({ ...fill, intentType: "close_position" }), null);
  assert.equal(estimatedPremium({ ...fill, filledQty: 0 }), null);
  assert.equal(estimatedPremium({ ...fill, limitPrice: null, sentLimitPrice: null }), null);
});

test("groups fills by local day inside the range", () => {
  const orders = [fill, { ...fill, filledAt: at(10) }, { ...fill, filledAt: at(1) }];
  const week = summarizePremium(orders, "7D", NOW);
  assert.equal(week.buckets.length, 7);
  assert.equal(week.total, 220);
  assert.equal(week.fills, 2);
  assert.equal(week.buckets.find((bucket) => bucket.key === "2026-06-10")?.total, 220);
  const month = summarizePremium(orders, "30D", NOW);
  assert.equal(month.buckets.length, 30);
  assert.equal(month.total, 330);
});

test("the All range widens to weeks and then months", () => {
  const weeks = summarizePremium([fill, { ...fill, filledAt: at(1, 3) }], "All", NOW);
  assert.equal(weeks.unit, "week");
  assert.equal(weeks.total, 220);
  const months = summarizePremium(
    [fill, { ...fill, filledAt: new Date(2025, 5, 3, 11).toISOString() }],
    "All",
    NOW,
  );
  assert.equal(months.unit, "month");
  assert.equal(months.buckets.length, 13);
  assert.equal(months.total, 220);
});

test("fills that cannot be dated or priced are reported, not guessed", () => {
  const summary = summarizePremium(
    [
      { ...fill, filledAt: null },
      { ...fill, limitPrice: null, sentLimitPrice: null },
      { ...fill, filledQty: 0, filledAt: null },
    ],
    "All",
    NOW,
  );
  assert.equal(summary.fills, 0);
  assert.equal(summary.total, 0);
  assert.equal(summary.excluded, 2);
});
