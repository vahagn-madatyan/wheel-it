import assert from "node:assert/strict";
import test from "node:test";
import { mergePositions, shareCostBasis } from "./wheel.ts";

test("broker rows and wheel state become one row per stock", () => {
  const rows = mergePositions(
    [
      { symbol: "MSFT260717P00380000", qty: -1, avgEntryPrice: 4.1 },
      { symbol: "AAPL", qty: 100, avgEntryPrice: 192.4 },
      { symbol: "AAPL260717C00200000", qty: -1, avgEntryPrice: 2.8 },
    ],
    {
      MSFT: {
        type: "short_put",
        positions: [{ type: "short_put", symbol: "MSFT260717P00380000", qty: -1 }],
      },
      AAPL: {
        type: "short_call",
        positions: [
          { type: "long_shares", symbol: "AAPL", qty: 100 },
          { type: "short_call", symbol: "AAPL260717C00200000", qty: -1 },
        ],
      },
    },
  );
  assert.deepEqual(
    rows.map((row) => [row.underlying, row.stage, row.shares?.qty ?? 0, row.options.length]),
    [
      ["AAPL", "call", 100, 1],
      ["MSFT", "put", 0, 1],
    ],
  );
  assert.equal(rows[0]!.options[0]!.avgEntryPrice, 2.8);
});

test("only held short options can be closed", () => {
  const rows = mergePositions(
    [
      { symbol: "F", qty: 100, avgEntryPrice: 12 },
      { symbol: "KO260717P00060000", qty: 1, avgEntryPrice: 1 },
      { symbol: "GM260717P00040000", qty: -1, avgEntryPrice: 1 },
    ],
    { GM: { type: "short_put" } },
  );
  assert.deepEqual(
    rows.map((row) => [row.underlying, row.stage, row.canClose]),
    [
      ["F", "shares", false],
      ["GM", "put", true],
      ["KO", null, false],
    ],
  );
});

test("a holding the server tracks but the broker list lacks still appears, without a price", () => {
  const [row] = mergePositions([], {
    GOOG: { type: "long_shares", positions: [{ type: "long_shares", symbol: "GOOG", qty: 50 }] },
  });
  assert.equal(row!.stage, "shares");
  assert.equal(row!.shares!.avgEntryPrice, null);
});

test("covered-call cost basis needs a full lot and a known price", () => {
  assert.equal(shareCostBasis([{ symbol: "AAPL", qty: 100, avgEntryPrice: 192.4 }], "AAPL"), 192.4);
  assert.equal(shareCostBasis([{ symbol: "AAPL", qty: 99, avgEntryPrice: 192.4 }], "AAPL"), null);
  assert.equal(shareCostBasis([{ symbol: "AAPL", qty: 100, avgEntryPrice: 0 }], "AAPL"), null);
  assert.equal(shareCostBasis(undefined, "AAPL"), null);
});

test("an adjusted option the server files under another name is not listed twice", () => {
  const rows = mergePositions(
    [{ symbol: "F1260717P00012000", qty: -1, avgEntryPrice: 0.4 }],
    {
      F1260717P00012000: {
        type: "short_shares",
        positions: [{ type: "short_shares", symbol: "F1260717P00012000", qty: -1 }],
      },
    },
  );
  assert.deepEqual(rows.map((row) => row.underlying), ["F1"]);
});
