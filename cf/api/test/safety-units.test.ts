import { describe, expect, it } from "vitest";
import { ApprovalStore } from "../src/approval/memory";
import { assertOauthTokenUrl, LiveEndpointRefused } from "../src/broker/endpoints";
import {
  AlpacaMarketCalendar,
  installMarketCalendar,
  MissingCalendar,
} from "../src/calendar/market";
import { OrderGateway } from "../src/gateway/orderGateway";
import { FakeBrokerAdapter } from "../src/broker/fake";
import { RiskEngine } from "../src/risk/engine";
import { makeGateway, NOW, validContext, validPutIntent } from "./helpers";

describe("unit safety regressions", () => {
  it("uses the live calendar instead of one captured at ApprovalStore construction", () => {
    installMarketCalendar(new MissingCalendar());
    const store = new ApprovalStore();
    installMarketCalendar(
      AlpacaMarketCalendar.fromDays([
        { date: "2026-06-15", open: "09:30", close: "16:00" },
      ]),
    );
    const approval = store.create({
      userId: "u",
      accountId: "a",
      clientOrderId: "c1",
      now: NOW,
    });
    expect(approval.status).toBe("pending");
  });

  it("bounds a pre-set limit price against the fresh quote", async () => {
    const adapter = new FakeBrokerAdapter(true);
    const gateway = new OrderGateway(adapter);
    const intent = validPutIntent({ limitPrice: 9.99 });
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    await expect(
      gateway.approveAndSubmit({
        userId: "user-a",
        approvalId: pending.approvalId!,
        intent,
        context: validContext(),
        now: NOW,
      }),
    ).rejects.toThrow(/bound|limit/);
    expect(adapter.submitCalls).toBe(0);
  });

  it("uses the New York date for the earnings window", () => {
    // 2026-06-16 03:00 UTC is still 2026-06-15 in New York.
    const decision = new RiskEngine().evaluate(
      validPutIntent({
        earningsDate: "2026-06-23",
        quoteTimestamp: new Date("2026-06-16T02:59:30Z"),
      }),
      validContext({ now: new Date("2026-06-16T03:00:00Z") }),
    );
    expect(decision.allowed, decision.reasons.join(",")).toBe(true);
  });

  it("rejects a side that does not match the intent", () => {
    const decision = new RiskEngine().evaluate(
      validPutIntent({ side: "buy" }),
      validContext(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.join(" ")).toMatch(/side/);
  });

  it("applies the request-time kill switch to close_position", async () => {
    const { gateway } = makeGateway();
    gateway.killSwitches.tripAccount("acct-a", "halt");
    const result = await gateway.requestOrder(
      validPutIntent({
        intentType: "close_position",
        side: "buy",
        idempotencyKey: "close-1",
      }),
      validContext(),
      NOW,
    );
    expect(result.status).toBe("rejected");
  });

  it("counts contracts per underlying rather than OCC symbol", async () => {
    const adapter = new FakeBrokerAdapter(true);
    adapter.setPositions([
      { symbol: "AAPL260717P00050000", qty: -1, assetClass: "us_option", avgEntryPrice: 1 },
      { symbol: "AAPL260717C00050000", qty: -1, assetClass: "us_option", avgEntryPrice: 1 },
    ]);
    const { buildServerRiskInputs } = await import("../src/sources");
    const { TestEarningsProvider } = await import("../src/earnings");
    const { OrderLedger } = await import("../src/ledger/memory");
    const built = await buildServerRiskInputs({
      request: {
        userId: "u",
        accountId: "a",
        symbol: "AAPL260821P00050000",
        qty: 1,
        side: "sell",
        intentType: "sell_put",
        idempotencyKey: "k",
      },
      adapter,
      earnings: new TestEarningsProvider(),
      ledger: new OrderLedger(),
      budget: 10_000,
      now: NOW,
    });
    expect(built.context.contractsOnSymbol).toBe(2);
  });

  it("counts pending ledger rows toward the per-underlying contract cap", async () => {
    const adapter = new FakeBrokerAdapter(true);
    const { buildServerRiskInputs } = await import("../src/sources");
    const { TestEarningsProvider } = await import("../src/earnings");
    const { OrderLedger } = await import("../src/ledger/memory");
    const ledger = new OrderLedger();
    ledger.reserve({
      clientOrderId: "pending-1",
      userId: "u",
      accountId: "a",
      symbol: "AAPL260717P00050000",
      intentType: "sell_put",
      qty: 1,
      notional: 5000,
      status: "pending_approval",
      createdAt: NOW,
      rejectReasons: [],
    });
    const built = await buildServerRiskInputs({
      request: {
        userId: "u",
        accountId: "a",
        symbol: "AAPL260717P00055000",
        qty: 1,
        side: "sell",
        intentType: "sell_put",
        idempotencyKey: "k2",
      },
      adapter,
      earnings: new TestEarningsProvider(),
      ledger,
      budget: 10_000,
      now: NOW,
    });
    expect(built.context.contractsOnSymbol).toBe(1);
    expect(built.context.openPositions).toBe(1);
    expect(built.context.dailyNotionalUsed).toBe(5000);
  });

  it("refuses close_position when the option is not held", async () => {
    const adapter = new FakeBrokerAdapter(true);
    const { buildServerRiskInputs } = await import("../src/sources");
    const { TestEarningsProvider } = await import("../src/earnings");
    const { OrderLedger } = await import("../src/ledger/memory");
    await expect(
      buildServerRiskInputs({
        request: {
          userId: "u",
          accountId: "a",
          symbol: "AAPL260717P00050000",
          qty: 1,
          side: "buy",
          intentType: "close_position",
          idempotencyKey: "k",
        },
        adapter,
        earnings: new TestEarningsProvider(),
        ledger: new OrderLedger(),
        budget: 10_000,
        now: NOW,
      }),
    ).rejects.toThrow(/held/);
  });

  it("uses the America/New_York date for the Finnhub window", async () => {
    const { FinnhubEarningsProvider } = await import("../src/earnings");
    let requested = "";
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requested = String(input);
      return new Response(JSON.stringify({ earningsCalendar: [] }), { status: 200 });
    }) as typeof fetch;
    await new FinnhubEarningsProvider("key").lookup("AAPL");
    globalThis.fetch = original;
    const ny = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    expect(requested).toContain(`from=${ny}`);
  });

  it("refuses an OAuth token URL on an unexpected host", () => {
    expect(() => assertOauthTokenUrl("https://evil.example/oauth/token")).toThrow(
      LiveEndpointRefused,
    );
  });
});
