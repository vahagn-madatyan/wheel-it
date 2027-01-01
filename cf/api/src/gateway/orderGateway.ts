import { ApprovalStore, type Approval } from "../approval/memory";
import type { BrokerAdapter, BrokerOrder } from "../broker/types";
import { MarketOrderRejected } from "../broker/alpaca";
import { KillSwitchRegistry, KillSwitchTripped } from "../killSwitch";
import { OrderLedger, type LedgerEntry } from "../ledger/memory";
import { DEFAULT_RISK_CONFIG, type RiskConfig } from "../risk/config";
import {
  RiskEngine,
  type OrderIntent,
  type RiskContext,
} from "../risk/engine";
import {
  assertLimitPriceBound,
  assertNeverWorseThanApproved,
  limitPriceFromQuote,
  LimitPriceError,
} from "./limitPrice";

export class OrderGatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderGatewayError";
  }
}

export interface GatewayResult {
  status: string;
  clientOrderId: string;
  approvalId?: string | null;
  brokerOrder?: BrokerOrder | null;
  reasons?: string[] | null;
  limitPrice?: number | null;
  idempotentReplay: boolean;
}

export class OrderGateway {
  adapter: BrokerAdapter;
  readonly config: RiskConfig;
  readonly riskEngine: RiskEngine;
  readonly ledger: OrderLedger;
  readonly approvals: ApprovalStore;
  readonly killSwitches: KillSwitchRegistry;
  autoApproveFlag: boolean;

  constructor(
    adapter: BrokerAdapter,
    options: {
      riskEngine?: RiskEngine;
      ledger?: OrderLedger;
      approvals?: ApprovalStore;
      killSwitches?: KillSwitchRegistry;
      config?: RiskConfig;
      autoApproveFlag?: boolean;
    } = {},
  ) {
    this.adapter = adapter;
    this.config = options.config ?? DEFAULT_RISK_CONFIG;
    this.riskEngine = options.riskEngine ?? new RiskEngine(this.config);
    this.ledger = options.ledger ?? new OrderLedger();
    this.approvals = options.approvals ?? new ApprovalStore(this.config);
    this.killSwitches = options.killSwitches ?? new KillSwitchRegistry();
    this.autoApproveFlag = options.autoApproveFlag ?? false;
  }

  async requestOrder(
    intent: OrderIntent,
    context: RiskContext,
    now = new Date(),
  ): Promise<GatewayResult> {
    this.assertMode(intent, context);
    try {
      this.killSwitches.assertClear(intent.accountId);
    } catch (error) {
      if (error instanceof KillSwitchTripped) {
        return {
          status: "rejected",
          clientOrderId: intent.idempotencyKey,
          reasons: [error.message],
          idempotentReplay: false,
        };
      }
      throw error;
    }

    const existing = this.ledger.get(intent.userId, intent.idempotencyKey);
    if (existing) {
      if (existing.status === "submitting") {
        return this.reconcileEntry(existing, now);
      }
      return this.replay(existing);
    }

    let approvedLimit: number;
    try {
      approvedLimit = this.approvedLimitFromIntent(intent);
    } catch (error) {
      if (error instanceof LimitPriceError) {
        throw new OrderGatewayError(error.message);
      }
      throw error;
    }

    const decision = this.riskEngine.evaluate(intent, context);
    if (!decision.allowed) {
      const entry: LedgerEntry = {
        clientOrderId: intent.idempotencyKey,
        userId: intent.userId,
        accountId: intent.accountId,
        symbol: intent.symbol,
        intentType: intent.intentType,
        qty: intent.qty,
        notional: intent.notional,
        status: "rejected",
        createdAt: now,
        rejectReasons: [...decision.reasons],
      };
      this.ledger.reserve(entry);
      if (decision.reasons.some((reason) => reason.includes("daily-loss"))) {
        this.killSwitches.tripAccount(intent.accountId, "daily-loss kill switch");
      }
      return {
        status: "rejected",
        clientOrderId: intent.idempotencyKey,
        reasons: [...decision.reasons],
        idempotentReplay: false,
      };
    }

    const reserved = this.ledger.reserve({
      clientOrderId: intent.idempotencyKey,
      userId: intent.userId,
      accountId: intent.accountId,
      symbol: intent.symbol,
      intentType: intent.intentType,
      qty: intent.qty,
      notional: intent.notional,
      limitPrice: approvedLimit,
      status: "pending_approval",
      createdAt: now,
      rejectReasons: [],
    });
    if (!reserved.created) {
      if (reserved.entry.status === "submitting") {
        return this.reconcileEntry(reserved.entry, now);
      }
      return this.replay(reserved.entry);
    }

    const approval = this.approvals.create({
      userId: intent.userId,
      accountId: intent.accountId,
      clientOrderId: intent.idempotencyKey,
      now,
    });
    reserved.entry.approvalId = approval.approvalId;

    if (this.shouldAutoApprove(intent)) {
      try {
        this.approvals.autoApprove(approval, now);
      } catch {
        this.ledger.markStatus(
          intent.userId,
          intent.idempotencyKey,
          "pending_approval",
          "pending_approval",
        );
        return {
          status: "pending_approval",
          clientOrderId: intent.idempotencyKey,
          approvalId: approval.approvalId,
          idempotentReplay: false,
        };
      }
      this.ledger.markStatus(intent.userId, intent.idempotencyKey, "approved", "pending_approval");
      return this.submitApprovedOrder({
        userId: intent.userId,
        approvalId: approval.approvalId,
        intent,
        context,
        now,
      });
    }

    if (approval.status === "expired") {
      this.ledger.markStatus(intent.userId, intent.idempotencyKey, "expired", "pending_approval");
      return {
        status: "expired",
        clientOrderId: intent.idempotencyKey,
        approvalId: approval.approvalId,
        reasons: ["approval expired at market close"],
        limitPrice: approvedLimit,
        idempotentReplay: false,
      };
    }

    return {
      status: "pending_approval",
      clientOrderId: intent.idempotencyKey,
      approvalId: approval.approvalId,
      limitPrice: approvedLimit,
      idempotentReplay: false,
    };
  }

  async approveAndSubmit(input: {
    userId: string;
    approvalId: string;
    intent: OrderIntent;
    context: RiskContext;
    now?: Date;
  }): Promise<GatewayResult> {
    const now = input.now ?? new Date();
    const approval = this.approvals.approve(input.approvalId, input.userId, now);
    const entry = this.ledger.get(input.userId, approval.clientOrderId);
    if (!entry) {
      throw new OrderGatewayError("ledger entry missing for approval");
    }
    if (entry.status === "submitted") {
      return this.replay(entry);
    }
    if (input.intent.idempotencyKey !== entry.clientOrderId) {
      throw new OrderGatewayError("intent does not match approved order");
    }
    if (input.intent.userId !== input.userId) {
      throw new OrderGatewayError("cannot approve another user's order");
    }
    this.ledger.markStatus(input.userId, approval.clientOrderId, "approved", "pending_approval");
    return this.submitApprovedOrder({
      userId: input.userId,
      approvalId: input.approvalId,
      intent: input.intent,
      context: input.context,
      now,
    });
  }

  async submitApprovedOrder(input: {
    userId: string;
    approvalId: string;
    intent: OrderIntent;
    context: RiskContext;
    now?: Date;
  }): Promise<GatewayResult> {
    const now = input.now ?? new Date();
    const approval = this.requireApproval(input.approvalId, input.userId);
    const entry = this.ledger.get(input.userId, approval.clientOrderId);
    if (!entry) {
      throw new OrderGatewayError("ledger entry missing for approval");
    }
    if (input.intent.idempotencyKey !== entry.clientOrderId) {
      throw new OrderGatewayError("intent does not match approved order");
    }
    if (input.intent.userId !== input.userId) {
      throw new OrderGatewayError("cannot submit another user's order");
    }
    if (entry.status === "submitted") {
      return this.replay(entry);
    }
    if (entry.status === "submitting") {
      return this.reconcileEntry(entry, now);
    }

    this.assertApprovalSubmittable(approval, now);
    this.assertMode(input.intent, input.context);
    this.assertKillSwitchClear(input.intent.accountId);

    const decision = this.riskEngine.evaluate(input.intent, input.context);
    if (!decision.allowed) {
      if (decision.reasons.some((reason) => reason.includes("daily-loss"))) {
        this.killSwitches.tripAccount(
          input.intent.accountId,
          "daily-loss kill switch",
        );
      }
      return {
        status: "rejected",
        clientOrderId: input.intent.idempotencyKey,
        approvalId: approval.approvalId,
        reasons: [...decision.reasons],
        idempotentReplay: false,
      };
    }

    return this.submit(input.intent, entry, now);
  }

  async reconcileSubmittingOrders(
    userId?: string,
    now = new Date(),
  ): Promise<GatewayResult[]> {
    const results: GatewayResult[] = [];
    for (const entry of this.ledger.listByStatus("submitting", userId)) {
      results.push(await this.reconcileEntry(entry, now));
    }
    return results;
  }

  /** Private submit path. Nothing outside this class may call the broker. */
  private async submit(
    intent: OrderIntent,
    entry: LedgerEntry,
    now: Date,
  ): Promise<GatewayResult> {
    if (entry.status === "submitted") {
      return this.replay(entry);
    }
    if (entry.status === "submitting") {
      return this.reconcileEntry(entry, now);
    }

    const orderType = intent.orderType ?? "limit";
    if (orderType !== "limit") {
      throw new MarketOrderRejected("market orders are rejected; options orders are limit only");
    }

    const quote = {
      symbol: intent.symbol,
      bid: intent.bid ?? null,
      ask: intent.ask ?? null,
      timestamp: intent.quoteTimestamp ?? null,
      delta: intent.delta ?? null,
    };
    const approvedLimit = entry.limitPrice;
    let limitPrice: number;
    try {
      if (approvedLimit == null) {
        throw new LimitPriceError("approved limit price missing; fail closed");
      }
      limitPrice = limitPriceFromQuote(
        intent.side,
        quote,
        this.config.limitPriceBoundBps,
      );
      assertLimitPriceBound(limitPrice, quote, this.config.limitPriceBoundBps);
      assertNeverWorseThanApproved(intent.side, limitPrice, approvedLimit);
    } catch (error) {
      if (error instanceof LimitPriceError) {
        throw new OrderGatewayError(error.message);
      }
      throw error;
    }

    this.ledger.markStatus(intent.userId, intent.idempotencyKey, "submitting", "approved");
    entry.sentLimitPrice = limitPrice;

    let brokerOrder: BrokerOrder;
    if (
      intent.intentType === "liquidate" ||
      intent.intentType === "close_position"
    ) {
      brokerOrder = await this.adapter.closePosition(
        intent.symbol,
        intent.idempotencyKey,
        limitPrice,
        intent.qty,
        intent.side,
      );
    } else {
      brokerOrder = await this.adapter.submitOrder({
        symbol: intent.symbol,
        qty: intent.qty,
        side: intent.side,
        clientOrderId: intent.idempotencyKey,
        orderType: "limit",
        timeInForce: "day",
        limitPrice,
      });
    }
    this.ledger.markSubmitted(
      intent.userId,
      intent.idempotencyKey,
      brokerOrder.brokerOrderId,
      now,
    );
    return {
      status: "submitted",
      clientOrderId: intent.idempotencyKey,
      approvalId: entry.approvalId ?? null,
      brokerOrder,
      limitPrice,
      idempotentReplay: false,
    };
  }

  private async reconcileEntry(
    entry: LedgerEntry,
    now: Date,
  ): Promise<GatewayResult> {
    const found = await this.adapter.getOrderByClientId(entry.clientOrderId);
    if (!found) {
      return {
        status: "submitting",
        clientOrderId: entry.clientOrderId,
        approvalId: entry.approvalId ?? null,
        reasons: ["broker order not found; not resubmitting"],
        idempotentReplay: true,
      };
    }
    this.ledger.markSubmitted(
      entry.userId,
      entry.clientOrderId,
      found.brokerOrderId,
      now,
    );
    return {
      status: "submitted",
      clientOrderId: entry.clientOrderId,
      approvalId: entry.approvalId ?? null,
      brokerOrder: found,
      idempotentReplay: true,
    };
  }

  private replay(entry: LedgerEntry): GatewayResult {
    return {
      status: entry.status,
      clientOrderId: entry.clientOrderId,
      approvalId: entry.approvalId ?? null,
      reasons: entry.rejectReasons.length ? [...entry.rejectReasons] : null,
      idempotentReplay: true,
    };
  }

  private assertMode(intent: OrderIntent, context: RiskContext): void {
    if (this.config.paperOnly && (!intent.paper || !this.adapter.paper)) {
      throw new OrderGatewayError(
        "paper mode is required; live trading is disabled",
      );
    }
    if (!intent.paper || !this.adapter.paper) {
      if (!(intent.liveOptIn && context.liveOptIn)) {
        throw new OrderGatewayError(
          "live orders are impossible without per-account opt-in",
        );
      }
    }
    if (!this.adapter.paper && !intent.liveOptIn) {
      throw new OrderGatewayError(
        "live orders are impossible without per-account opt-in",
      );
    }
  }

  private assertKillSwitchClear(accountId: string): void {
    try {
      this.killSwitches.assertClear(accountId);
    } catch (error) {
      if (error instanceof KillSwitchTripped) {
        throw new OrderGatewayError(error.message);
      }
      throw error;
    }
  }

  private requireApproval(approvalId: string, userId: string): Approval {
    const approval = this.approvals.get(approvalId);
    if (!approval || approval.userId !== userId) {
      throw new OrderGatewayError("approval not found");
    }
    return approval;
  }

  private assertApprovalSubmittable(approval: Approval, now: Date): void {
    if (approval.status !== "approved") {
      throw new OrderGatewayError(`approval is ${approval.status}`);
    }
    if (now.getTime() >= approval.expiresAt.getTime()) {
      throw new OrderGatewayError("approval expired");
    }
  }

  private approvedLimitFromIntent(intent: OrderIntent): number {
    const quote = {
      symbol: intent.symbol,
      bid: intent.bid ?? null,
      ask: intent.ask ?? null,
      timestamp: intent.quoteTimestamp ?? null,
      delta: intent.delta ?? null,
    };
    return limitPriceFromQuote(intent.side, quote, this.config.limitPriceBoundBps);
  }

  private shouldAutoApprove(intent: OrderIntent): boolean {
    if (!this.config.autoApprove && !this.autoApproveFlag) {
      return false;
    }
    if (!this.config.autoApprove) {
      return false;
    }
    return intent.notional <= this.config.autoApproveMaxNotional;
  }
}
