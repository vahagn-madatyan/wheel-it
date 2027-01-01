import assert from "node:assert/strict";
import test from "node:test";

test("currency formatting stays readable on cards", () => {
  const formatted = Number(10000).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
  assert.equal(formatted, "$10,000.00");
});
