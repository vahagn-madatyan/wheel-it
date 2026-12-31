"""Single order gateway.

Every order and liquidation must pass through this class. It enforces:
paper mode by default, live opt-in, kill switches, the risk engine,
human approval, and ledger idempotency before any broker adapter call.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional

from config.features import AUTO_APPROVE_WITHIN_LIMITS
from config.risk import DEFAULT_RISK_CONFIG, RiskConfig
from core.approval import ApprovalError, ApprovalStore
from core.broker.base import BrokerAdapter, BrokerOrder, SubmitOrderRequest
from core.kill_switch import KillSwitchRegistry, KillSwitchTripped
from core.ledger import LedgerEntry, OrderLedger
from core.risk_engine import OrderIntent, RiskContext, RiskEngine


class OrderGatewayError(RuntimeError):
    """Raised when the gateway refuses to send an order to the broker."""


@dataclass
class GatewayResult:
    status: str
    client_order_id: str
    approval_id: Optional[str] = None
    broker_order: Optional[BrokerOrder] = None
    reasons: Optional[list[str]] = None
    idempotent_replay: bool = False


class OrderGateway:
    """The only component allowed to submit orders or liquidations."""

    def __init__(
        self,
        adapter: BrokerAdapter,
        *,
        risk_engine: Optional[RiskEngine] = None,
        ledger: Optional[OrderLedger] = None,
        approvals: Optional[ApprovalStore] = None,
        kill_switches: Optional[KillSwitchRegistry] = None,
        config: Optional[RiskConfig] = None,
    ) -> None:
        self.adapter = adapter
        self.config = config or DEFAULT_RISK_CONFIG
        self.risk_engine = risk_engine or RiskEngine(self.config)
        self.ledger = ledger or OrderLedger()
        self.approvals = approvals or ApprovalStore(self.config)
        self.kill_switches = kill_switches or KillSwitchRegistry()

    def request_order(
        self,
        intent: OrderIntent,
        context: RiskContext,
        *,
        now: Optional[datetime] = None,
    ) -> GatewayResult:
        current = now or datetime.now(timezone.utc)
        self._assert_mode(intent, context)
        try:
            if intent.intent_type in {"sell_put", "sell_call"}:
                self.kill_switches.assert_clear(intent.account_id)
        except KillSwitchTripped as exc:
            return GatewayResult(
                status="rejected",
                client_order_id=intent.idempotency_key,
                reasons=[str(exc)],
            )

        existing = self.ledger.get(intent.user_id, intent.idempotency_key)
        if existing is not None:
            return self._replay(existing)

        decision = self.risk_engine.evaluate(intent, context)
        if not decision.allowed:
            entry = LedgerEntry(
                client_order_id=intent.idempotency_key,
                user_id=intent.user_id,
                account_id=intent.account_id,
                symbol=intent.symbol,
                intent_type=intent.intent_type,
                qty=intent.qty,
                notional=intent.notional,
                status="rejected",
                created_at=current,
                reject_reasons=list(decision.reasons),
            )
            self.ledger.reserve(entry)
            if any("daily-loss" in r for r in decision.reasons):
                self.kill_switches.trip_account(
                    intent.account_id, "daily-loss kill switch"
                )
            return GatewayResult(
                status="rejected",
                client_order_id=intent.idempotency_key,
                reasons=list(decision.reasons),
            )

        entry = LedgerEntry(
            client_order_id=intent.idempotency_key,
            user_id=intent.user_id,
            account_id=intent.account_id,
            symbol=intent.symbol,
            intent_type=intent.intent_type,
            qty=intent.qty,
            notional=intent.notional,
            status="pending_approval",
            created_at=current,
        )
        stored, created = self.ledger.reserve(entry)
        if not created:
            return self._replay(stored)

        approval = self.approvals.create(
            user_id=intent.user_id,
            account_id=intent.account_id,
            client_order_id=intent.idempotency_key,
            now=current,
        )
        stored.approval_id = approval.approval_id

        if self._should_auto_approve(intent):
            try:
                self.approvals.auto_approve(approval, now=current)
            except ApprovalError:
                stored.status = "pending_approval"
                return GatewayResult(
                    status="pending_approval",
                    client_order_id=intent.idempotency_key,
                    approval_id=approval.approval_id,
                )
            return self._submit(intent, stored, current)

        if approval.status == "expired":
            stored.status = "expired"
            return GatewayResult(
                status="expired",
                client_order_id=intent.idempotency_key,
                approval_id=approval.approval_id,
                reasons=["approval expired at market close"],
            )

        return GatewayResult(
            status="pending_approval",
            client_order_id=intent.idempotency_key,
            approval_id=approval.approval_id,
        )

    def approve_and_submit(
        self,
        *,
        user_id: str,
        approval_id: str,
        intent: OrderIntent,
        now: Optional[datetime] = None,
    ) -> GatewayResult:
        current = now or datetime.now(timezone.utc)
        approval = self.approvals.approve(approval_id, user_id=user_id, now=current)
        entry = self.ledger.get(user_id, approval.client_order_id)
        if entry is None:
            raise OrderGatewayError("ledger entry missing for approval")
        if entry.status == "submitted":
            return self._replay(entry)
        if intent.idempotency_key != entry.client_order_id:
            raise OrderGatewayError("intent does not match approved order")
        if intent.user_id != user_id:
            raise OrderGatewayError("cannot approve another user's order")
        return self._submit(intent, entry, current)

    def _submit(
        self, intent: OrderIntent, entry: LedgerEntry, now: datetime
    ) -> GatewayResult:
        if entry.status == "submitted":
            return self._replay(entry)

        if not self.adapter.paper and not intent.live_opt_in:
            raise OrderGatewayError(
                "live orders are impossible without per-account opt-in"
            )

        if intent.intent_type in {"liquidate", "close_position"}:
            broker_order = self.adapter.close_position(
                intent.symbol, intent.idempotency_key
            )
        else:
            broker_order = self.adapter.submit_order(
                SubmitOrderRequest(
                    symbol=intent.symbol,
                    qty=intent.qty,
                    side=intent.side,
                    client_order_id=intent.idempotency_key,
                )
            )
        self.ledger.mark_submitted(
            intent.user_id,
            intent.idempotency_key,
            broker_order.broker_order_id,
            submitted_at=now,
        )
        return GatewayResult(
            status="submitted",
            client_order_id=intent.idempotency_key,
            approval_id=entry.approval_id,
            broker_order=broker_order,
        )

    def _replay(self, entry: LedgerEntry) -> GatewayResult:
        return GatewayResult(
            status=entry.status,
            client_order_id=entry.client_order_id,
            approval_id=entry.approval_id,
            reasons=list(entry.reject_reasons) or None,
            idempotent_replay=True,
        )

    def _assert_mode(self, intent: OrderIntent, context: RiskContext) -> None:
        if self.config.paper_only and (not intent.paper or not self.adapter.paper):
            raise OrderGatewayError("paper mode is required; live trading is disabled")
        if not intent.paper or not self.adapter.paper:
            if not (intent.live_opt_in and context.live_opt_in):
                raise OrderGatewayError(
                    "live orders are impossible without per-account opt-in"
                )

    def _should_auto_approve(self, intent: OrderIntent) -> bool:
        if not self.config.auto_approve and not AUTO_APPROVE_WITHIN_LIMITS:
            return False
        if not self.config.auto_approve:
            return False
        return intent.notional <= self.config.auto_approve_max_notional
