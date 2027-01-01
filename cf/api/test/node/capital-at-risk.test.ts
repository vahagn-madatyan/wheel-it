import { describe, expect, it } from "vitest";
import { capitalAtRisk } from "../../src/wheel/state";

describe("display capital at risk", () => {
  it("matches the local alice seed of AAPL shares plus a MSFT put", () => {
    expect(
      capitalAtRisk([
        { symbol: "AAPL", qty: 100, avgEntryPrice: 172.5 },
        { symbol: "MSFT260717P00380000", qty: -1, avgEntryPrice: 4.1 },
      ]),
    ).toBe(55_250);
  });
});
