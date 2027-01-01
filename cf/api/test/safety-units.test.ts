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
import { NOW, validContext, validPutIntent } from "./helpers";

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

  it("refuses an OAuth token URL on an unexpected host", () => {
    expect(() => assertOauthTokenUrl("https://evil.example/oauth/token")).toThrow(
      LiveEndpointRefused,
    );
  });
});
