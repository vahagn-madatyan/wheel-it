import assert from "node:assert/strict";
import test from "node:test";
import {
  axisTicks,
  breakeven,
  cashCollateral,
  maxGain,
  maxLoss,
  payoffAt,
  payoffFromOrder,
  payoffSeries,
  type Payoff,
} from "./payoff.ts";

const put: Payoff = { kind: "short_put", strike: 50, premium: 1.25, qty: 2 };
const call: Payoff = { kind: "covered_call", strike: 200, premium: 3, qty: 1, costBasis: 190 };

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);
}

test("short put: (P − max(K − price, 0)) × 100 × qty", () => {
  near(payoffAt(put, 60), 250);
  near(payoffAt(put, 50), 250);
  near(payoffAt(put, 48.75), 0);
  near(payoffAt(put, 45), -750);
  near(breakeven(put)!, 48.75);
  near(maxGain(put), 250);
  near(maxLoss(put), -9750);
  assert.equal(cashCollateral(put), 10_000);
});

test("covered call: (price − C + P − max(price − K, 0)) × 100 × qty", () => {
  near(payoffAt(call, 187), 0);
  near(payoffAt(call, 200), 1300);
  near(payoffAt(call, 250), 1300);
  near(payoffAt(call, 180), -700);
  near(breakeven(call)!, 187);
  near(maxGain(call), 1300);
  near(maxLoss(call), -18_700);
  assert.equal(cashCollateral(call), null);
});

test("a call struck below breakeven has no breakeven and can only lose", () => {
  const underwater: Payoff = { ...call, strike: 180, costBasis: 190 };
  assert.equal(breakeven(underwater), null);
  near(maxGain(underwater), -700);
});

test("builds inputs from server data only when nothing is missing", () => {
  const order = { intentType: "sell_put", symbol: "F260717P00050000", limitPrice: 1.25, qty: 2 };
  assert.deepEqual(payoffFromOrder(order), put);
  assert.equal(payoffFromOrder({ ...order, limitPrice: null }), null);
  assert.equal(payoffFromOrder({ ...order, limitPrice: 0 }), null);
  assert.equal(payoffFromOrder({ ...order, qty: undefined }), null);
  assert.equal(payoffFromOrder({ ...order, symbol: "F" }), null);
  assert.equal(payoffFromOrder({ ...order, intentType: "close_position" }), null);
  // A call sold as a put would be a mismatch, not something to plot.
  assert.equal(payoffFromOrder({ ...order, symbol: "F260717C00050000" }), null);

  const covered = { intentType: "sell_call", symbol: "AAPL260717C00200000", limitPrice: 3, qty: 1 };
  assert.equal(payoffFromOrder(covered), null);
  assert.equal(payoffFromOrder({ ...covered, costBasis: null }), null);
  assert.deepEqual(payoffFromOrder({ ...covered, costBasis: 190 }), call);
});

test("the plotted series contains strike and breakeven exactly and never goes below $0", () => {
  for (const payoff of [put, call]) {
    const points = payoffSeries(payoff);
    assert.ok(points.some((point) => point.price === payoff.strike));
    assert.ok(points.some((point) => Math.abs(point.value) < 1e-6));
    assert.ok(points.every((point) => point.price >= 0));
    assert.ok(points.every((point, i) => i === 0 || point.price > points[i - 1]!.price));
    for (const point of points) near(point.value, payoffAt(payoff, point.price));
  }
  const penny = payoffSeries({ kind: "short_put", strike: 1, premium: 0.5, qty: 1 });
  assert.equal(penny[0]!.price, 0);
});

test("axis values are round, evenly spaced and include zero", () => {
  assert.deepEqual(axisTicks(-597, 260, 4), [-500, -250, 0, 250]);
  assert.deepEqual(axisTicks(13.2, 17.1, 5), [14, 15, 16, 17]);
  assert.deepEqual(axisTicks(10.1, 11.4, 5), [10.5, 11]);
  assert.deepEqual(axisTicks(5, 5, 4), []);
});
