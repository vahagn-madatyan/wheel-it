import { describe, expect, it } from "vitest";
import {
  buildPutsFromQuotes,
  scoreChain,
  selectBestExpiry,
} from "../../../src/screener/chain";

describe("selectBestExpiry", () => {
  it("picks closest to targetDTE", () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const d7 = new Date(today.getTime() + 7 * 86400000).toISOString().slice(0, 10);
    const d30 = new Date(today.getTime() + 30 * 86400000).toISOString().slice(0, 10);
    const d45 = new Date(today.getTime() + 45 * 86400000).toISOString().slice(0, 10);

    expect(selectBestExpiry([d7, d30, d45], 30)).toBe(d30);
    expect(selectBestExpiry([d7, d30, d45], 7)).toBe(d7);
    expect(selectBestExpiry([d7, d30, d45], 40)).toBe(d45);
  });

  it("excludes expirations with DTE < 1", () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const yesterday = new Date(today.getTime() - 86400000).toISOString().slice(0, 10);
    const todayStr = today.toISOString().slice(0, 10);
    const d30 = new Date(today.getTime() + 30 * 86400000).toISOString().slice(0, 10);

    expect(selectBestExpiry([yesterday, todayStr, d30], 1)).toBe(d30);
  });

  it("returns null when no valid expirations", () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today.getTime() - 86400000).toISOString().slice(0, 10);

    expect(selectBestExpiry([yesterday], 30)).toBeNull();
    expect(selectBestExpiry([], 30)).toBeNull();
  });
});

describe("buildPutsFromQuotes", () => {
  it("marks ITM puts and computes spread", () => {
    const puts = buildPutsFromQuotes(
      [
        {
          symbol: "AAPL260717P00180000",
          bid: 2.4,
          ask: 2.6,
          delta: -0.45,
          iv: 0.3,
          oi: 200,
          volume: 20,
          last: 2.5,
        },
        {
          symbol: "AAPL260717P00150000",
          bid: 1.2,
          ask: 1.3,
          delta: -0.22,
          iv: 0.28,
          oi: 800,
          volume: 40,
          last: 1.25,
        },
      ],
      175,
      30,
    );
    expect(puts).toHaveLength(2);
    expect(puts[0]?.itm).toBe(false);
    expect(puts[1]?.itm).toBe(true);
    expect(puts[0]?.spreadPct).toBeGreaterThan(0);
  });
});

describe("scoreChain", () => {
  it("scores OTM puts and returns chain metadata", () => {
    const expiry = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const chain = scoreChain(
      "AAPL",
      [expiry],
      expiry,
      [
        {
          symbol: "AAPL260717P00150000",
          bid: 1.24,
          ask: 1.26,
          delta: -0.22,
          iv: 0.3,
          oi: 900,
          volume: 50,
          last: 1.25,
        },
      ],
      175,
      0.25,
    );
    expect(chain.symbol).toBe("AAPL");
    expect(chain.puts[0]?.putScore).toBeGreaterThan(0);
  });
});
