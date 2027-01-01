"""Deterministic risk engine. Fail closed on missing or stale data."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Optional

from config.risk import DEFAULT_RISK_CONFIG, RiskConfig
from core.market_calendar import ny_trade_date


@dataclass(frozen=True)
class OrderIntent:
    user_id: str
    account_id: str
    symbol: str
    underlying: str
    side: str
    qty: int
    intent_type: str
    notional: float
    idempotency_key: str
    strike: Optional[float] = None
    delta: Optional[float] = None
    quote_timestamp: Optional[datetime] = None
    earnings_date: Optional[date] = None
    paper: bool = True
    live_opt_in: bool = False
    limit_price: Optional[float] = None


@dataclass
class RiskContext:
    open_positions: int
    contracts_on_symbol: int
    daily_pnl: Optional[float]
    daily_notional_used: float
    budget_remaining: float
    now: datetime
    paper_account: bool = True
    live_opt_in: bool = False


@dataclass
class RiskDecision:
    allowed: bool
    reasons: list[str] = field(default_factory=list)

    def reject(self, reason: str) -> None:
        self.allowed = False
        self.reasons.append(reason)


class RiskEngine:
    def __init__(self, config: RiskConfig | None = None) -> None:
        self.config = config or DEFAULT_RISK_CONFIG

    def evaluate(self, intent: OrderIntent, context: RiskContext) -> RiskDecision:
        decision = RiskDecision(allowed=True)
        cfg = self.config

        if cfg.paper_only and (not intent.paper or not context.paper_account):
            decision.reject("paper_only: live trading is disabled")

        if not intent.paper and not (intent.live_opt_in and context.live_opt_in):
            decision.reject("live trading requires explicit per-account opt-in")

        if intent.qty <= 0:
            decision.reject("quantity must be positive")

        if intent.intent_type in {"sell_put", "sell_call"}:
            self._evaluate_opening(intent, context, decision)
        elif intent.intent_type in {"liquidate", "close_position"}:
            self._evaluate_liquidation(intent, context, decision)
        else:
            decision.reject(f"unknown intent_type: {intent.intent_type}")

        return decision

    def _evaluate_opening(
        self, intent: OrderIntent, context: RiskContext, decision: RiskDecision
    ) -> None:
        cfg = self.config

        if intent.qty > cfg.max_contracts_per_symbol:
            decision.reject(
                f"qty {intent.qty} exceeds max contracts per symbol "
                f"({cfg.max_contracts_per_symbol})"
            )

        if context.contracts_on_symbol + intent.qty > cfg.max_contracts_per_symbol:
            decision.reject("max contracts per symbol would be exceeded")

        if context.open_positions >= cfg.max_open_positions:
            decision.reject(
                f"open positions {context.open_positions} already at max "
                f"({cfg.max_open_positions})"
            )

        if intent.notional > cfg.max_position_notional:
            decision.reject(
                f"position notional {intent.notional} exceeds max "
                f"{cfg.max_position_notional}"
            )

        if context.daily_notional_used + intent.notional > cfg.max_daily_notional:
            decision.reject("max daily notional would be exceeded")

        if intent.notional > context.budget_remaining:
            decision.reject("insufficient remaining budget")

        if intent.notional > cfg.default_budget:
            decision.reject("order notional exceeds default budget")

        self._check_delta(intent, decision)
        self._check_earnings(intent, context, decision)
        self._check_quote_freshness(intent, context, decision)
        self._check_daily_loss(context, decision)

    def _evaluate_liquidation(
        self, intent: OrderIntent, context: RiskContext, decision: RiskDecision
    ) -> None:
        # Liquidations still fail closed on missing session data, but they
        # reduce risk so delta/earnings/budget checks do not apply.
        if context.daily_pnl is None:
            decision.reject("daily P&L is missing; fail closed")
        if intent.quote_timestamp is None:
            decision.reject("quote timestamp is missing; fail closed")
        else:
            self._check_quote_freshness(intent, context, decision)

    def _check_delta(self, intent: OrderIntent, decision: RiskDecision) -> None:
        if intent.delta is None:
            decision.reject("delta is missing; fail closed")
            return
        abs_delta = abs(intent.delta)
        if intent.intent_type == "sell_put":
            lo, hi = self.config.put_delta_min, self.config.put_delta_max
        else:
            lo, hi = self.config.call_delta_min, self.config.call_delta_max
        if abs_delta < lo or abs_delta > hi:
            decision.reject(
                f"delta {abs_delta:.4f} outside allowed range {lo:.2f}-{hi:.2f}"
            )

    def _check_earnings(
        self, intent: OrderIntent, context: RiskContext, decision: RiskDecision
    ) -> None:
        if intent.earnings_date is None:
            decision.reject("earnings date is missing; fail closed")
            return
        today = ny_trade_date(context.now)
        days = (intent.earnings_date - today).days
        if 0 <= days <= self.config.earnings_exclusion_days:
            decision.reject(
                f"earnings within {self.config.earnings_exclusion_days} days"
            )

    def _check_quote_freshness(
        self, intent: OrderIntent, context: RiskContext, decision: RiskDecision
    ) -> None:
        if intent.quote_timestamp is None:
            decision.reject("quote timestamp is missing; fail closed")
            return
        ts = intent.quote_timestamp
        now = context.now
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        age = (now - ts).total_seconds()
        if age < 0:
            decision.reject("quote timestamp is in the future; fail closed")
        elif age > self.config.quote_max_age_seconds:
            decision.reject("quote is stale; fail closed")

    def _check_daily_loss(self, context: RiskContext, decision: RiskDecision) -> None:
        if context.daily_pnl is None:
            decision.reject("daily P&L is missing; fail closed")
            return
        if context.daily_pnl <= -abs(self.config.daily_loss_limit):
            decision.reject("daily-loss kill switch: loss limit reached")
