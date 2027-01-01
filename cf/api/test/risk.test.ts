import { describe, expect, it } from "vitest";
import { RiskEngine } from "../src/risk/engine";
import { NOW, validContext, validPutIntent } from "./helpers";

describe("risk engine", () => {
  it("allows a valid put", () => {
    const decision = new RiskEngine().evaluate(validPutIntent(), validContext());
    expect(decision.allowed, decision.reasons.join(",")).toBe(true);
  });

  it("rejects delta outside range", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ delta: -0.4 }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.some((r) => r.includes("delta"))).toBe(true);
  });

  it("fails closed on missing delta", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ delta: null }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.some((r) => r.includes("missing"))).toBe(true);
  });

  it("fails closed on missing earnings", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ earningsDate: null }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.some((r) => r.includes("earnings"))).toBe(true);
  });

  it("rejects earnings within seven days", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ earningsDate: "2026-06-18" }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.some((r) => r.includes("earnings"))).toBe(true);
  });

  it("fails closed on stale quote", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ quoteTimestamp: new Date(NOW.getTime() - 2 * 3600_000) }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.some((r) => r.includes("stale"))).toBe(true);
  });

  it("fails closed on missing quote", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ quoteTimestamp: null }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
  });

  it("fails closed on missing daily pnl", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent(),
      validContext({ dailyPnl: null }),
    );
    expect(decision.allowed).toBe(false);
  });

  it("trips daily-loss kill switch", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent(),
      validContext({ dailyPnl: -250 }),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.some((r) => r.includes("daily-loss"))).toBe(true);
  });

  it("enforces max open positions", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent(),
      validContext({ openPositions: 5 }),
    );
    expect(decision.allowed).toBe(false);
  });

  it("enforces one contract per symbol", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ qty: 2 }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
  });

  it("enforces max position notional", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ strike: 150, notional: 15_000 }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
  });

  it("enforces max daily notional", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent(),
      validContext({ dailyNotionalUsed: 9_000 }),
    );
    expect(decision.allowed).toBe(false);
  });

  it("enforces remaining budget", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent(),
      validContext({ budgetRemaining: 1_000 }),
    );
    expect(decision.allowed).toBe(false);
  });

  it("rejects live intent when paper only", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ paper: false, liveOptIn: true }),
      validContext({ paperAccount: false, liveOptIn: true }),
    );
    expect(decision.allowed).toBe(false);
    expect(
      decision.reasons.some((r) => r.includes("paper_only") || r.includes("live")),
    ).toBe(true);
  });

  it("does not double-count the order being submitted in daily notional", () => {
    const intent = validPutIntent({ notional: 5500 });
    const allowed = new RiskEngine().evaluate(
      intent,
      validContext({ dailyNotionalUsed: 4500, budgetRemaining: 5500 }),
    );
    expect(allowed.allowed).toBe(true);
    const blocked = new RiskEngine().evaluate(
      intent,
      validContext({ dailyNotionalUsed: 10000, budgetRemaining: 0 }),
    );
    expect(blocked.allowed).toBe(false);
  });
});
