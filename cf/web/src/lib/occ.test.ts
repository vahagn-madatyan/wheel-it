import assert from "node:assert/strict";
import test from "node:test";
import {
  daysToExpiration,
  expirationText,
  formatStrike,
  optionLabel,
  parseOcc,
  underlyingOf,
} from "./occ.ts";

const JUNE = new Date("2026-06-12T18:00:00Z");

test("reads underlying, side, strike and expiry from an OCC symbol", () => {
  assert.deepEqual(parseOcc("MSFT260717P00380000"), {
    raw: "MSFT260717P00380000",
    underlying: "MSFT",
    right: "put",
    strike: 380,
    expiry: "2026-07-17",
  });
  assert.equal(parseOcc("F260717C00012500")?.strike, 12.5);
  assert.equal(parseOcc("F     260717C00012500")?.underlying, "F");
});

test("labels contracts the way people say them", () => {
  assert.equal(optionLabel("MSFT260717P00380000", JUNE), "MSFT $380 Put · Jul 17");
  assert.equal(optionLabel("F260717C00012500", JUNE), "F $12.50 Call · Jul 17");
  assert.equal(optionLabel("SPY260717P00000125", JUNE), "SPY $0.125 Put · Jul 17");
  assert.equal(optionLabel("AMZN260717C01250000", JUNE), "AMZN $1,250 Call · Jul 17");
});

test("adds the year only when it is not the current one in New York", () => {
  assert.equal(optionLabel("MSFT270115P00380000", JUNE), "MSFT $380 Put · Jan 15, 2027");
  // 02:00 UTC on January 1 is still the previous year in New York.
  const newYear = new Date("2027-01-01T02:00:00Z");
  assert.equal(optionLabel("MSFT261231P00380000", newYear), "MSFT $380 Put · Dec 31");
});

test("falls back to the raw text when a symbol cannot be parsed", () => {
  for (const raw of [
    "AAPL",
    "MSFT260717X00380000",
    "MSFT261317P00380000",
    "MSFT260230P00380000",
    "MSFT260717P00000000",
    "MSFT260717P0038000",
  ]) {
    assert.equal(parseOcc(raw), null, raw);
    assert.equal(optionLabel(raw, JUNE), raw);
  }
  assert.equal(optionLabel(null, JUNE), "Unknown contract");
  assert.equal(underlyingOf("AAPL"), "AAPL");
  assert.equal(underlyingOf("AAPL260717C00200000"), "AAPL");
  assert.equal(underlyingOf(null), "");
});

test("counts days to expiration on the New York calendar", () => {
  assert.equal(daysToExpiration("2026-07-17", JUNE), 35);
  // 03:30 UTC on June 13 is still June 12 in New York.
  assert.equal(daysToExpiration("2026-06-12", new Date("2026-06-13T03:30:00Z")), 0);
  assert.equal(expirationText("2026-06-12", JUNE), "Expires today");
  assert.equal(expirationText("2026-06-13", JUNE), "1 day left");
  assert.equal(expirationText("2026-06-11", JUNE), "Expired");
});

test("strikes keep the decimals they need", () => {
  assert.equal(formatStrike(380), "$380");
  assert.equal(formatStrike(12.5), "$12.50");
  assert.equal(formatStrike(7.125), "$7.125");
  // 4.89 * 100 and 1.1 * 100 are not whole numbers in floating point.
  assert.equal(formatStrike(4.89), "$4.89");
  assert.equal(formatStrike(1.1), "$1.10");
});
