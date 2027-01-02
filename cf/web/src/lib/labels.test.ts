import assert from "node:assert/strict";
import test from "node:test";
import { actionLabel, explain, reasonText, statusInfo } from "./labels.ts";

test("server enums read as plain language", () => {
  assert.equal(actionLabel("sell_put"), "Sell put");
  assert.equal(actionLabel("sell_call"), "Sell covered call");
  assert.equal(actionLabel("close_position"), "Close position");
  assert.equal(statusInfo("pending_approval").label, "To approve");
  // Approved only means you said yes; the broker may still have refused it.
  assert.equal(statusInfo("approved").label, "Approved, not sent");
  assert.equal(statusInfo("something_new").label, "Something new");
});

test("known reasons are rewritten and unknown ones are kept", () => {
  assert.equal(
    reasonText("account budget unconfirmed; fail closed"),
    "Your budget is not confirmed yet.",
  );
  assert.equal(
    reasonText("position notional 12000.50 exceeds max 10000"),
    "This order needs $12,000.50. The limit per position is $10,000.00.",
  );
  assert.equal(reasonText("something the client has never seen"), "Something the client has never seen.");
  assert.match(reasonText("fail closed"), /refused/);
});

test("fixable problems link to where they are fixed", () => {
  assert.equal(explain(["account budget unconfirmed; fail closed"]).fix?.href, "/settings#budget");
  assert.equal(explain(["broker keys not configured"]).fix?.href, "/settings#alpaca");
  assert.equal(explain(["Finnhub API key missing; fail closed"]).fix?.href, "/settings#finnhub");
  assert.equal(explain(["Account kill switch is tripped"]).fix?.href, "/kill-switch");
  assert.equal(explain(["quote is stale"]).fix, null);
  assert.equal(explain(["quote is stale", "quote is stale"]).reasons.length, 1);
});
