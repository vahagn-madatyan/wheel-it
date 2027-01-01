import { describe, expect, it } from "vitest";
import { AlpacaBrokerAdapter, LiveTradingDisabled } from "../src/broker/alpaca";
import { OrderGateway, OrderGatewayError } from "../src/gateway/orderGateway";
import { DEFAULT_RISK_CONFIG } from "../src/risk/config";
import { makeGateway, NOW, validContext, validPutIntent } from "./helpers";

describe("order gateway", () => {
  it("requires approval and does not hit the broker", async () => {
    const { gateway, adapter } = makeGateway();
    const result = await gateway.requestOrder(validPutIntent(), validContext(), NOW);
    expect(result.status).toBe("pending_approval");
    expect(result.approvalId).toBeTruthy();
    expect(adapter.submitCalls).toBe(0);
  });

  it("makes live orders impossible without opt-in", async () => {
    const { gateway, adapter } = makeGateway(false);
    await expect(
      gateway.requestOrder(
        validPutIntent({ paper: false, liveOptIn: false }),
        validContext({ paperAccount: false, liveOptIn: false }),
        NOW,
      ),
    ).rejects.toThrow(/opt-in|paper/);
    expect(adapter.submitCalls).toBe(0);
  });

  it("cannot construct a live adapter without opt-in", () => {
    expect(
      () => new AlpacaBrokerAdapter({ apiKey: "k", secretKey: "s" }, { paper: false, liveOptIn: false }),
    ).toThrow(LiveTradingDisabled);
  });

  it("submits once after approval", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    const submitted = await gateway.approveAndSubmit({
      userId: "user-a",
      approvalId: pending.approvalId!,
      intent,
      context: validContext(),
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(submitted.status).toBe("submitted");
    expect(adapter.submitCalls).toBe(1);
    expect(adapter.submitted[0]?.orderType).toBe("limit");
  });

  it("does not double submit on idempotent retry", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const first = await gateway.requestOrder(intent, validContext(), NOW);
    await gateway.approveAndSubmit({
      userId: "user-a",
      approvalId: first.approvalId!,
      intent,
      context: validContext(),
      now: new Date(NOW.getTime() + 60_000),
    });
    const replay = await gateway.requestOrder(
      intent,
      validContext(),
      new Date(NOW.getTime() + 120_000),
    );
    expect(replay.idempotentReplay).toBe(true);
    expect(adapter.submitCalls).toBe(1);
  });

  it("cannot submit an expired approval", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    await expect(
      gateway.approveAndSubmit({
        userId: "user-a",
        approvalId: pending.approvalId!,
        intent,
        context: validContext(),
        now: new Date(NOW.getTime() + 16 * 60_000),
      }),
    ).rejects.toThrow(/expired/);
    expect(adapter.submitCalls).toBe(0);
  });

  it("keeps auto-approve off by default", async () => {
    const { gateway, adapter } = makeGateway();
    expect(gateway.config.autoApprove).toBe(false);
    const result = await gateway.requestOrder(validPutIntent(), validContext(), NOW);
    expect(result.status).toBe("pending_approval");
    expect(adapter.submitCalls).toBe(0);
  });

  it("auto-approves within limits when enabled", async () => {
    const { adapter } = makeGateway();
    const gateway = new OrderGateway(adapter, {
      config: { ...DEFAULT_RISK_CONFIG, autoApprove: true, autoApproveMaxNotional: 20_000 },
    });
    const result = await gateway.requestOrder(validPutIntent(), validContext(), NOW);
    expect(result.status).toBe("submitted");
    expect(adapter.submitCalls).toBe(1);
  });

  it("blocks opening orders when the kill switch is tripped", async () => {
    const { gateway, adapter } = makeGateway();
    gateway.killSwitches.tripGlobal("halt");
    const result = await gateway.requestOrder(validPutIntent(), validContext(), NOW);
    expect(result.status).toBe("rejected");
    expect(adapter.submitCalls).toBe(0);
  });

  it("does not let another user approve", async () => {
    const { gateway, adapter } = makeGateway();
    const pending = await gateway.requestOrder(validPutIntent(), validContext(), NOW);
    await expect(
      gateway.approveAndSubmit({
        userId: "user-b",
        approvalId: pending.approvalId!,
        intent: validPutIntent({ userId: "user-b" }),
        context: validContext(),
        now: NOW,
      }),
    ).rejects.toThrow(/not found/);
    expect(adapter.submitCalls).toBe(0);
  });

  it("rechecks the account kill switch at submit", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    gateway.approvals.approve(pending.approvalId!, "user-a", new Date(NOW.getTime() + 60_000));
    gateway.ledger.markStatus("user-a", intent.idempotencyKey, "approved");
    gateway.killSwitches.tripAccount("acct-a", "manual halt");
    await expect(
      gateway.submitApprovedOrder({
        userId: "user-a",
        approvalId: pending.approvalId!,
        intent,
        context: validContext(),
        now: new Date(NOW.getTime() + 120_000),
      }),
    ).rejects.toThrow(/kill switch/);
    expect(adapter.submitCalls).toBe(0);
    expect(gateway.ledger.get("user-a", intent.idempotencyKey)?.status).toBe("approved");
  });

  it("rechecks the global kill switch at submit", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    gateway.approvals.approve(pending.approvalId!, "user-a", new Date(NOW.getTime() + 60_000));
    gateway.ledger.markStatus("user-a", intent.idempotencyKey, "approved");
    gateway.killSwitches.tripGlobal("ops halt");
    await expect(
      gateway.submitApprovedOrder({
        userId: "user-a",
        approvalId: pending.approvalId!,
        intent,
        context: validContext(),
        now: new Date(NOW.getTime() + 120_000),
      }),
    ).rejects.toThrow(/kill switch/);
    expect(adapter.submitCalls).toBe(0);
  });

  it("refuses submit if approval expires after approve", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    gateway.approvals.approve(pending.approvalId!, "user-a", new Date(NOW.getTime() + 60_000));
    gateway.ledger.markStatus("user-a", intent.idempotencyKey, "approved");
    await expect(
      gateway.submitApprovedOrder({
        userId: "user-a",
        approvalId: pending.approvalId!,
        intent,
        context: validContext({ now: new Date(NOW.getTime() + 16 * 60_000) }),
        now: new Date(NOW.getTime() + 16 * 60_000),
      }),
    ).rejects.toThrow(/expired/);
    expect(adapter.submitCalls).toBe(0);
  });

  it("rechecks risk at submit", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    gateway.approvals.approve(pending.approvalId!, "user-a", new Date(NOW.getTime() + 60_000));
    gateway.ledger.markStatus("user-a", intent.idempotencyKey, "approved");
    const result = await gateway.submitApprovedOrder({
      userId: "user-a",
      approvalId: pending.approvalId!,
      intent,
      context: validContext({
        now: new Date(NOW.getTime() + 120_000),
        dailyPnl: null,
      }),
      now: new Date(NOW.getTime() + 120_000),
    });
    expect(result.status).toBe("rejected");
    expect(adapter.submitCalls).toBe(0);
  });

  it("reconciles a submitting row without resubmitting", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    await gateway.approveAndSubmit({
      userId: intent.userId,
      approvalId: pending.approvalId!,
      intent,
      context: validContext(),
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(adapter.submitCalls).toBe(1);
    const entry = gateway.ledger.get(intent.userId, intent.idempotencyKey)!;
    entry.status = "submitting";
    const reconciled = await gateway.reconcileSubmittingOrders(
      intent.userId,
      new Date(NOW.getTime() + 120_000),
    );
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0]?.status).toBe("submitted");
    expect(adapter.submitCalls).toBe(1);
  });

  it("does not resubmit a submitting row with no broker order", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent();
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    gateway.approvals.approve(pending.approvalId!, "user-a", new Date(NOW.getTime() + 60_000));
    gateway.ledger.markStatus("user-a", intent.idempotencyKey, "approved", "pending_approval");
    gateway.ledger.markStatus("user-a", intent.idempotencyKey, "submitting", "approved");
    const result = await gateway.submitApprovedOrder({
      userId: "user-a",
      approvalId: pending.approvalId!,
      intent,
      context: validContext(),
      now: new Date(NOW.getTime() + 120_000),
    });
    expect(result.status).toBe("submitting");
    expect(adapter.submitCalls).toBe(0);
  });

  it("rejects market orders at the gateway", async () => {
    const { gateway, adapter } = makeGateway();
    const intent = validPutIntent({ orderType: "market" });
    const pending = await gateway.requestOrder(intent, validContext(), NOW);
    await expect(
      gateway.approveAndSubmit({
        userId: "user-a",
        approvalId: pending.approvalId!,
        intent,
        context: validContext(),
        now: new Date(NOW.getTime() + 60_000),
      }),
    ).rejects.toThrow(/limit/);
    expect(adapter.submitCalls).toBe(0);
  });
});
