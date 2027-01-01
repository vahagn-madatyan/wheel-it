import { DEFAULT_RISK_CONFIG, type RiskConfig } from "./config";

export interface OrderIntent {
  userId: string;
  accountId: string;
  symbol: string;
  underlying: string;
  side: string;
  qty: number;
  intentType: string;
  notional: number;
  idempotencyKey: string;
  strike?: number | null;
  delta?: number | null;
  quoteTimestamp?: Date | null;
  earningsDate?: string | null;
  paper: boolean;
  liveOptIn: boolean;
  orderType?: string;
  limitPrice?: number | null;
  bid?: number | null;
  ask?: number | null;
  expiry?: string;
}

export interface RiskContext {
  openPositions: number;
  contractsOnSymbol: number;
  dailyPnl: number | null;
  dailyNotionalUsed: number;
  budgetRemaining: number;
  now: Date;
  paperAccount: boolean;
  liveOptIn: boolean;
}

export interface RiskDecision {
  allowed: boolean;
  reasons: string[];
}

function reject(decision: RiskDecision, reason: string): void {
  decision.allowed = false;
  decision.reasons.push(reason);
}

export class RiskEngine {
  constructor(readonly config: RiskConfig = DEFAULT_RISK_CONFIG) {}

  evaluate(intent: OrderIntent, context: RiskContext): RiskDecision {
    const decision: RiskDecision = { allowed: true, reasons: [] };
    const cfg = this.config;

    if (cfg.paperOnly && (!intent.paper || !context.paperAccount)) {
      reject(decision, "paper_only: live trading is disabled");
    }
    if (!intent.paper && !(intent.liveOptIn && context.liveOptIn)) {
      reject(decision, "live trading requires explicit per-account opt-in");
    }
    if (intent.qty <= 0) {
      reject(decision, "quantity must be positive");
    }
    this.assertSideMatchesIntent(intent, decision);

    if (intent.intentType === "sell_put" || intent.intentType === "sell_call") {
      this.evaluateOpening(intent, context, decision);
    } else if (
      intent.intentType === "liquidate" ||
      intent.intentType === "close_position"
    ) {
      this.evaluateLiquidation(intent, context, decision);
    } else {
      reject(decision, `unknown intent_type: ${intent.intentType}`);
    }
    return decision;
  }

  private assertSideMatchesIntent(intent: OrderIntent, decision: RiskDecision): void {
    if (intent.intentType === "sell_put" || intent.intentType === "sell_call") {
      if (intent.side.toLowerCase() !== "sell") {
        reject(decision, "side does not match opening intent");
      }
      return;
    }
    if (intent.intentType === "liquidate" || intent.intentType === "close_position") {
      if (intent.side.toLowerCase() !== "buy") {
        reject(decision, "side does not match close intent");
      }
    }
  }

  private evaluateOpening(
    intent: OrderIntent,
    context: RiskContext,
    decision: RiskDecision,
  ): void {
    const cfg = this.config;
    if (intent.qty > cfg.maxContractsPerSymbol) {
      reject(
        decision,
        `qty ${intent.qty} exceeds max contracts per symbol (${cfg.maxContractsPerSymbol})`,
      );
    }
    if (context.contractsOnSymbol + intent.qty > cfg.maxContractsPerSymbol) {
      reject(decision, "max contracts per symbol would be exceeded");
    }
    if (context.openPositions >= cfg.maxOpenPositions) {
      reject(
        decision,
        `open positions ${context.openPositions} already at max (${cfg.maxOpenPositions})`,
      );
    }
    if (intent.notional > cfg.maxPositionNotional) {
      reject(
        decision,
        `position notional ${intent.notional} exceeds max ${cfg.maxPositionNotional}`,
      );
    }
    if (context.dailyNotionalUsed + intent.notional > cfg.maxDailyNotional) {
      reject(decision, "max daily notional would be exceeded");
    }
    if (intent.notional > context.budgetRemaining) {
      reject(decision, "insufficient remaining budget");
    }
    if (intent.notional > cfg.defaultBudget) {
      reject(decision, "order notional exceeds default budget");
    }
    this.checkDelta(intent, decision);
    this.checkEarnings(intent, context, decision);
    this.checkQuoteFreshness(intent, context, decision);
    this.checkDailyLoss(context, decision);
  }

  private evaluateLiquidation(
    intent: OrderIntent,
    context: RiskContext,
    decision: RiskDecision,
  ): void {
    if (context.dailyPnl === null) {
      reject(decision, "daily P&L is missing; fail closed");
    }
    if (intent.quoteTimestamp == null) {
      reject(decision, "quote timestamp is missing; fail closed");
    } else {
      this.checkQuoteFreshness(intent, context, decision);
    }
  }

  private checkDelta(intent: OrderIntent, decision: RiskDecision): void {
    if (intent.delta == null) {
      reject(decision, "delta is missing; fail closed");
      return;
    }
    const absDelta = Math.abs(intent.delta);
    const lo =
      intent.intentType === "sell_put"
        ? this.config.putDeltaMin
        : this.config.callDeltaMin;
    const hi =
      intent.intentType === "sell_put"
        ? this.config.putDeltaMax
        : this.config.callDeltaMax;
    if (absDelta < lo || absDelta > hi) {
      reject(
        decision,
        `delta ${absDelta.toFixed(4)} outside allowed range ${lo.toFixed(2)}-${hi.toFixed(2)}`,
      );
    }
  }

  private checkEarnings(
    intent: OrderIntent,
    context: RiskContext,
    decision: RiskDecision,
  ): void {
    if (intent.earningsDate == null || intent.earningsDate === "") {
      reject(decision, "earnings date is missing; fail closed");
      return;
    }
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(context.now);
    const earnings = intent.earningsDate.slice(0, 10);
    const days = Math.round(
      (Date.parse(`${earnings}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
        86_400_000,
    );
    if (days >= 0 && days <= this.config.earningsExclusionDays) {
      reject(
        decision,
        `earnings within ${this.config.earningsExclusionDays} days`,
      );
    }
  }

  private checkQuoteFreshness(
    intent: OrderIntent,
    context: RiskContext,
    decision: RiskDecision,
  ): void {
    if (intent.quoteTimestamp == null) {
      reject(decision, "quote timestamp is missing; fail closed");
      return;
    }
    const age = (context.now.getTime() - intent.quoteTimestamp.getTime()) / 1000;
    if (age < 0) {
      reject(decision, "quote timestamp is in the future; fail closed");
    } else if (age > this.config.quoteMaxAgeSeconds) {
      reject(decision, "quote is stale; fail closed");
    }
  }

  private checkDailyLoss(context: RiskContext, decision: RiskDecision): void {
    if (context.dailyPnl === null) {
      reject(decision, "daily P&L is missing; fail closed");
      return;
    }
    if (context.dailyPnl <= -Math.abs(this.config.dailyLossLimit)) {
      reject(decision, "daily-loss kill switch: loss limit reached");
    }
  }
}
