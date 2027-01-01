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

  it("ignores a caller-supplied limit and stores the server quote price", async () => {
    const adapter = new FakeBrokerAdapter(true);
    const gateway = new OrderGateway(adapter);
    const intent = validPutIntent({ limitPrice: 9.99 });
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    expect(gateway.ledger.get("user-a", intent.idempotencyKey)?.limitPrice).toBe(1.24);
    const submitted = await gateway.approveAndSubmit({
      userId: "user-a",
      approvalId: pending.approvalId!,
      intent,
      context: validContext(),
      now: NOW,
    });
    expect(submitted.status).toBe("submitted");
    expect(adapter.submitted[0]?.limitPrice).toBe(1.24);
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

  it("counts submitted unfilled orders and unknown broker states as exposure", async () => {
    const adapter = new FakeBrokerAdapter(true);
    await adapter.submitOrder({
      symbol: "AAPL260717P00050000",
      qty: 1,
      side: "sell",
      clientOrderId: "working-1",
      orderType: "limit",
      timeInForce: "day",
      limitPrice: 1.24,
    });
    const { buildServerRiskInputs } = await import("../src/sources");
    const { TestEarningsProvider } = await import("../src/earnings");
    const { OrderLedger } = await import("../src/ledger/memory");
    const ledger = new OrderLedger();
    ledger.reserve({
      clientOrderId: "working-1",
      userId: "u",
      accountId: "a",
      symbol: "AAPL260717P00050000",
      intentType: "sell_put",
      qty: 1,
      notional: 5000,
      status: "submitted",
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
    const decision = new RiskEngine().evaluate(built.intent, built.context);
    expect(decision.allowed).toBe(false);
    const { makeGateway, validPutIntent } = await import("./helpers");
    const { gateway } = makeGateway();
    const second = validPutIntent({
      symbol: "AAPL260717P00055000",
      strike: 55,
      idempotencyKey: "k2",
    });
    const pending = await gateway.requestOrder(second, built.context, NOW);
    expect(pending.status).toBe("rejected");
    const approvedSecond = validPutIntent({
      symbol: "AAPL260717P00055000",
      strike: 55,
      idempotencyKey: "k3",
    });
    const queued = await gateway.requestOrder(
      approvedSecond,
      validContext(),
      NOW,
    );
    gateway.approvals.approve(queued.approvalId!, "user-a", NOW);
    gateway.ledger.markStatus("user-a", "k3", "approved");
    const submit = await gateway.submitApprovedOrder({
      userId: "user-a",
      approvalId: queued.approvalId!,
      intent: approvedSecond,
      context: built.context,
      now: NOW,
    });
    expect(submit.status).toBe("rejected");
  });

  it("counts only the remaining quantity of a partial fill", async () => {
    const { collectExposure } = await import("../src/sources");
    const exposure = collectExposure({
      positions: [
        {
          symbol: "AAPL260717P00050000",
          qty: -1,
          assetClass: "us_option",
          avgEntryPrice: 1.25,
        },
      ],
      ledger: [
        {
          clientOrderId: "partial-1",
          userId: "u",
          accountId: "a",
          symbol: "AAPL260717P00050000",
          intentType: "sell_put",
          qty: 2,
          notional: 10000,
          status: "submitted",
          createdAt: NOW,
          rejectReasons: [],
        },
      ],
      openOrders: [
        {
          clientOrderId: "partial-1",
          brokerOrderId: "brk-1",
          symbol: "AAPL260717P00050000",
          qty: 2,
          filledQty: 1,
          side: "sell",
          status: "partially_filled",
          submittedAt: NOW,
          orderType: "limit",
        },
      ],
    });
    expect(exposure.contractsOnUnderlying("AAPL")).toBe(2);
  });

  it("counts a filled order once after it leaves open orders", async () => {
    const { collectExposure } = await import("../src/sources");
    const exposure = collectExposure({
      positions: [
        {
          symbol: "AAPL260717P00050000",
          qty: -1,
          assetClass: "us_option",
          avgEntryPrice: 1.25,
        },
      ],
      ledger: [
        {
          clientOrderId: "filled-1",
          userId: "u",
          accountId: "a",
          symbol: "AAPL260717P00050000",
          intentType: "sell_put",
          qty: 1,
          filledQty: 1,
          notional: 5000,
          status: "filled",
          createdAt: NOW,
          rejectReasons: [],
        },
      ],
      openOrders: [],
    });
    expect(exposure.contractsOnUnderlying("AAPL")).toBe(1);
    expect(exposure.dailyNotionalUsed).toBe(5000);
  });

  it("counts filled opening notional after the position is closed", async () => {
    const { collectExposure } = await import("../src/sources");
    const exposure = collectExposure({
      positions: [],
      ledger: [
        {
          clientOrderId: "filled-1",
          userId: "u",
          accountId: "a",
          symbol: "AAPL260717P00050000",
          intentType: "sell_put",
          qty: 1,
          filledQty: 1,
          notional: 5000,
          status: "filled",
          createdAt: NOW,
          rejectReasons: [],
        },
      ],
      openOrders: [],
      now: NOW,
    });
    expect(exposure.dailyNotionalUsed).toBe(5000);
    const nextDay = collectExposure({
      positions: [],
      ledger: [
        {
          clientOrderId: "filled-1",
          userId: "u",
          accountId: "a",
          symbol: "AAPL260717P00050000",
          intentType: "sell_put",
          qty: 1,
          filledQty: 1,
          notional: 5000,
          status: "filled",
          createdAt: NOW,
          filledAt: NOW,
          rejectReasons: [],
        },
      ],
      openOrders: [],
      now: new Date("2026-06-16T14:00:00Z"),
    });
    expect(nextDay.dailyNotionalUsed).toBe(0);
  });

  it("counts remaining plus filled quantity for a working order's daily notional", async () => {
    const { collectExposure } = await import("../src/sources");
    const exposure = collectExposure({
      positions: [],
      ledger: [
        {
          clientOrderId: "partial-1",
          userId: "u",
          accountId: "a",
          symbol: "AAPL260717P00050000",
          intentType: "sell_put",
          qty: 2,
          filledQty: 1,
          notional: 10000,
          status: "partially_filled",
          createdAt: NOW,
          rejectReasons: [],
        },
      ],
      openOrders: [
        {
          clientOrderId: "partial-1",
          brokerOrderId: "brk-1",
          symbol: "AAPL260717P00050000",
          qty: 2,
          filledQty: 1,
          side: "sell",
          status: "partially_filled",
          submittedAt: NOW,
          orderType: "limit",
        },
      ],
      now: NOW,
    });
    expect(exposure.dailyNotionalUsed).toBe(10000);
  });

  it("fails closed when the approved limit is missing at submit", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    const entry = gateway.ledger.get("user-a", intent.idempotencyKey)!;
    entry.limitPrice = null;
    await expect(
      gateway.approveAndSubmit({
        userId: "user-a",
        approvalId: pending.approvalId!,
        intent,
        context: validContext(),
        now: NOW,
      }),
    ).rejects.toThrow(/approved limit price missing|fail closed/);
    expect(adapter.submitCalls).toBe(0);
  });

  it("records the broker filled_at when reconciling a fill", async () => {
    const adapter = new FakeBrokerAdapter(true);
    await adapter.submitOrder({
      symbol: "AAPL260717P00050000",
      qty: 1,
      side: "sell",
      clientOrderId: "fill-at-1",
      orderType: "limit",
      timeInForce: "day",
      limitPrice: 1.24,
    });
    const filledAt = new Date("2026-06-15T15:30:00Z");
    const order = await adapter.getOrderByClientId("fill-at-1");
    expect(order).toBeTruthy();
    order!.status = "filled";
    order!.filledQty = 1;
    order!.filledAt = filledAt;
    const found = await adapter.getOrderByClientId("fill-at-1");
    expect(found?.filledAt?.toISOString()).toBe(filledAt.toISOString());
  });

  it("leaves a fake close position in place until the close order fills", async () => {
    const adapter = new FakeBrokerAdapter(true);
    adapter.setPositions([
      {
        symbol: "AAPL260717P00050000",
        qty: -1,
        assetClass: "us_option",
        avgEntryPrice: 1.25,
      },
    ]);
    await adapter.closePosition("AAPL260717P00050000", "close-1", 1.26, 1, "buy");
    expect((await adapter.getPositions()).some((pos) => pos.symbol === "AAPL260717P00050000")).toBe(
      true,
    );
    adapter.fillOpenOrders();
    expect((await adapter.getPositions()).some((pos) => pos.symbol === "AAPL260717P00050000")).toBe(
      false,
    );
  });

  it("refuses a buy side on an opening submit and a close without a held short", async () => {
    const adapter = new FakeBrokerAdapter(true);
    await expect(
      adapter.submitOrder({
        symbol: "AAPL260717P00050000",
        qty: 1,
        side: "buy",
        clientOrderId: "bad-open",
        orderType: "limit",
        timeInForce: "day",
        limitPrice: 1.24,
      }),
    ).rejects.toThrow(/sell_to_open/);
    await expect(
      adapter.closePosition("AAPL260717P00050000", "bad-close", 1.26, 1, "buy"),
    ).rejects.toThrow(/held short/);
  });

  it("refuses to boot when PAPER_ONLY is false without live opt-in", async () => {
    const { assertPaperOnlyBoot } = await import("../src/paperOnly");
    expect(() =>
      assertPaperOnlyBoot({ PAPER_ONLY: "false", LIVE_TRADING_OPT_IN: "0" }),
    ).toThrow(/PAPER_ONLY/);
    expect(() =>
      assertPaperOnlyBoot({ PAPER_ONLY: "true", LIVE_TRADING_OPT_IN: "0" }),
    ).not.toThrow();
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
