import { describe, expect, it } from "vitest";
import { paperAccountUrl } from "../../src/keys/verify";

describe("paper account URL", () => {
  it("never allows the live Alpaca host", () => {
    expect(() => paperAccountUrl("https://api.alpaca.markets")).toThrow();
    expect(() => paperAccountUrl("https://broker-api.alpaca.markets")).toThrow();
  });
});
