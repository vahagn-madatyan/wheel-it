import assert from "node:assert/strict";
import test from "node:test";
import { budgetText, parseBudget } from "./budget-amount.ts";

function error(text: string): string {
  const result = parseBudget(text);
  assert.ok("error" in result, `"${text}" should be refused`);
  return result.error;
}

test("parseBudget reads plain, grouped and decimal amounts", () => {
  for (const [text, value] of [
    ["10000", 10_000],
    ["10,000", 10_000],
    ["10,000.50", 10_000.5],
    [" $1,250,000 ", 1_250_000],
    ["0.01", 0.01],
    [".5", 0.5],
  ] as const) {
    assert.deepEqual(parseBudget(text), { value }, text);
  }
});

test("parseBudget refuses anything else with a specific message", () => {
  assert.match(error(""), /Enter a budget/);
  assert.match(error("   "), /Enter a budget/);
  assert.match(error("$"), /Enter a budget/);
  for (const text of ["0", "0.00", "-5", "\u22125", "-1,000"]) assert.match(error(text), /above \$0/);
  for (const text of ["ten", "1e5", "10k", "0x10", "NaN", "Infinity", "10 000", "+5"]) {
    assert.match(error(text), /numbers only/, text);
  }
  for (const text of ["10,00", "1,0000", ",100", "10.000,50", "1.2.3", "10.", ".", "1,,000"]) {
    assert.match(error(text), /commas and decimal point/, text);
  }
  assert.match(error("10.005"), /2 decimal places/);
  assert.match(error("99999999999999999999"), /smaller/);
});

test("budgetText shows cents only when there are some", () => {
  assert.equal(budgetText(10_000), "10,000");
  assert.equal(budgetText(10_000.5), "10,000.50");
  assert.deepEqual(parseBudget(budgetText(1_234.05)), { value: 1_234.05 });
});
