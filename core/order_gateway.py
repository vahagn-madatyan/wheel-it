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
from core.approval import Approval, ApprovalError, ApprovalStore
from core.broker.base import BrokerAdapter, BrokerOrder, SubmitOrderRequest
from core.kill_switch import KillSwitchRegistry, KillSwitchTripped
from core.ledger import LedgerEntry, OrderLedger
from core.market_hours import to_ny
from core.risk_engine import OrderIntent, RiskContext, RiskEngine
from core.utils import parse_option_symbol

OPENING_INTENTS = {"sell_put", "sell_call"}
CLOSING_INTENTS = {"liquidate", "close_position"}
SHARES_PER_CONTRACT = 100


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
            self.kill_switches.assert_clear(intent.account_id)
        except KillSwitchTripped as exc:
            return GatewayResult(
                status="rejected",
                client_order_id=intent.idempotency_key,
                reasons=[str(exc)],
            )

        existing = self.ledger.get(intent.user_id, intent.idempotency_key)
        if existing is not None:
            if existing.status == "submitting":
                return self._reconcile_entry(existing, current)
            return self._replay(existing)

        shape_reasons = self._intent_shape_reasons(intent)
        if shape_reasons:
            return self._reject_request(intent, current, shape_reasons)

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
            if stored.status == "submitting":
                return self._reconcile_entry(stored, current)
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
            stored.status = "approved"
            return self.submit_approved_order(
                user_id=intent.user_id,
                approval_id=approval.approval_id,
                intent=intent,
                context=context,
                now=current,
            )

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
        context: RiskContext,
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
        self.ledger.mark_status(user_id, approval.client_order_id, "approved")
        return self.submit_approved_order(
            user_id=user_id,
            approval_id=approval_id,
            intent=intent,
            context=context,
            now=current,
        )

    def submit_approved_order(
        self,
        *,
        user_id: str,
        approval_id: str,
        intent: OrderIntent,
        context: RiskContext,
        now: Optional[datetime] = None,
    ) -> GatewayResult:
        """Submit an already-approved order after re-checking every safety gate.

        Workers and other callers must use this method. ``_submit`` is private
        to the gateway.
        """
        current = now or datetime.now(timezone.utc)
        approval = self._require_approval(approval_id, user_id)
        entry = self.ledger.get(user_id, approval.client_order_id)
        if entry is None:
            raise OrderGatewayError("ledger entry missing for approval")
        if intent.idempotency_key != entry.client_order_id:
            raise OrderGatewayError("intent does not match approved order")
        if intent.user_id != user_id:
            raise OrderGatewayError("cannot submit another user's order")

        if entry.status == "submitted":
            return self._replay(entry)
        if entry.status == "submitting":
            return self._reconcile_entry(entry, current)

        self._assert_approval_submittable(approval, current)
        self._assert_mode(intent, context)
        self._assert_kill_switch_clear(intent.account_id)

        shape_reasons = self._intent_shape_reasons(intent)
        if shape_reasons:
            return GatewayResult(
                status="rejected",
                client_order_id=intent.idempotency_key,
                approval_id=approval.approval_id,
                reasons=shape_reasons,
            )

        decision = self.risk_engine.evaluate(intent, context)
        if not decision.allowed:
            if any("daily-loss" in r for r in decision.reasons):
                self.kill_switches.trip_account(
                    intent.account_id, "daily-loss kill switch"
                )
            return GatewayResult(
                status="rejected",
                client_order_id=intent.idempotency_key,
                approval_id=approval.approval_id,
                reasons=list(decision.reasons),
            )

        return self._submit(intent, entry, current)

    def reconcile_submitting_orders(
        self,
        *,
        user_id: Optional[str] = None,
        now: Optional[datetime] = None,
    ) -> list[GatewayResult]:
        """Resolve in-flight ``submitting`` rows by broker lookup, never by resubmit."""
        current = now or datetime.now(timezone.utc)
        results: list[GatewayResult] = []
        for entry in self.ledger.list_by_status("submitting", user_id=user_id):
            results.append(self._reconcile_entry(entry, current))
        return results

    def _submit(
        self, intent: OrderIntent, entry: LedgerEntry, now: datetime
    ) -> GatewayResult:
        if entry.status == "submitted":
            return self._replay(entry)
        if entry.status == "submitting":
            return self._reconcile_entry(entry, now)

        # Record the idempotency key as in-flight before any broker call so a
        # crash cannot cause a blind resubmit on restart.
        self.ledger.mark_status(intent.user_id, intent.idempotency_key, "submitting")

        if intent.limit_price is None or float(intent.limit_price) <= 0:
            raise OrderGatewayError("limit price is missing; fail closed")
        if intent.side not in {"buy", "sell"}:
            raise OrderGatewayError(f"unsupported order side: {intent.side}")
        broker_order = self.adapter.submit_order(
            SubmitOrderRequest(
                symbol=intent.symbol,
                qty=intent.qty,
                side=intent.side,
                client_order_id=intent.idempotency_key,
                order_type="limit",
                limit_price=float(intent.limit_price),
                position_effect=(
                    "close" if intent.intent_type in CLOSING_INTENTS else "open"
                ),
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

    def _reconcile_entry(self, entry: LedgerEntry, now: datetime) -> GatewayResult:
        found = self.adapter.get_order_by_client_id(entry.client_order_id)
        if found is None:
            return GatewayResult(
                status="submitting",
                client_order_id=entry.client_order_id,
                approval_id=entry.approval_id,
                reasons=["broker order not found; not resubmitting"],
                idempotent_replay=True,
            )
        self.ledger.mark_submitted(
            entry.user_id,
            entry.client_order_id,
            found.broker_order_id,
            submitted_at=now,
        )
        return GatewayResult(
            status="submitted",
            client_order_id=entry.client_order_id,
            approval_id=entry.approval_id,
            broker_order=found,
            idempotent_replay=True,
        )

    def _replay(self, entry: LedgerEntry) -> GatewayResult:
        return GatewayResult(
            status=entry.status,
            client_order_id=entry.client_order_id,
            approval_id=entry.approval_id,
            reasons=list(entry.reject_reasons) or None,
            idempotent_replay=True,
        )

    def _reject_request(
        self, intent: OrderIntent, now: datetime, reasons: list[str]
    ) -> GatewayResult:
        entry = LedgerEntry(
            client_order_id=intent.idempotency_key,
            user_id=intent.user_id,
            account_id=intent.account_id,
            symbol=intent.symbol,
            intent_type=intent.intent_type,
            qty=intent.qty,
            notional=intent.notional,
            status="rejected",
            created_at=now,
            reject_reasons=list(reasons),
        )
        self.ledger.reserve(entry)
        return GatewayResult(
            status="rejected",
            client_order_id=intent.idempotency_key,
            reasons=list(reasons),
        )

    def _intent_shape_reasons(self, intent: OrderIntent) -> list[str]:
        """Reject intents the caller is not allowed to choose.

        Opening orders must match the OCC right and sell side. Covered calls
        also need enough underlying shares. Closes must name an open broker
        position and cannot exceed the held quantity. Re-read at submit.
        """
        reasons: list[str] = []
        if intent.qty <= 0:
            reasons.append("quantity must be positive")
        if intent.limit_price is None or float(intent.limit_price) <= 0:
            reasons.append("limit price is missing; fail closed")

        if intent.intent_type in OPENING_INTENTS:
            reasons.extend(self._opening_shape_reasons(intent))
        elif intent.intent_type in CLOSING_INTENTS:
            reasons.extend(self._closing_shape_reasons(intent))
        else:
            reasons.append(f"unknown intent_type: {intent.intent_type}")
        return reasons

    def _opening_shape_reasons(self, intent: OrderIntent) -> list[str]:
        reasons: list[str] = []
        if intent.side != "sell":
            reasons.append(
                f"{intent.intent_type} requires side 'sell', got {intent.side!r}"
            )
        try:
            underlying, right, _strike = parse_option_symbol(intent.symbol)
        except ValueError:
            reasons.append(f"{intent.intent_type} requires an OCC option symbol")
            return reasons
        expected_right = "P" if intent.intent_type == "sell_put" else "C"
        if right != expected_right:
            reasons.append(
                f"{intent.intent_type} requires a "
                f"{'put' if expected_right == 'P' else 'call'} OCC symbol"
            )
        if intent.underlying and intent.underlying != underlying:
            reasons.append("symbol underlying does not match intent underlying")
        if intent.intent_type == "sell_call":
            shares = self._long_shares(underlying)
            covered = self._short_call_contracts(underlying)
            needed = SHARES_PER_CONTRACT * (intent.qty + covered)
            if shares < needed:
                reasons.append(
                    "sell_call requires enough underlying shares to cover the call"
                )
        return reasons

    def _closing_shape_reasons(self, intent: OrderIntent) -> list[str]:
        signed = self._signed_qty(intent.symbol)
        if intent.side == "buy":
            if signed >= 0:
                return [
                    f"{intent.intent_type} buy-to-close requires a short position in {intent.symbol}"
                ]
            held = abs(signed)
        elif intent.side == "sell":
            if signed <= 0:
                return [
                    f"{intent.intent_type} sell-to-close requires a long position in {intent.symbol}"
                ]
            held = signed
        else:
            return [f"{intent.intent_type} close side must be buy or sell"]
        if intent.qty > held:
            return [
                f"{intent.intent_type} qty {intent.qty} exceeds held qty {held:g}"
            ]
        return []

    def _positions(self):
        return list(self.adapter.get_positions())

    def _signed_qty(self, symbol: str) -> float:
        held = 0.0
        for pos in self._positions():
            if pos.symbol == symbol:
                held += float(pos.qty)
        return held

    def _long_shares(self, underlying: str) -> float:
        shares = 0.0
        for pos in self._positions():
            if pos.symbol != underlying:
                continue
            try:
                parse_option_symbol(pos.symbol)
            except ValueError:
                qty = float(pos.qty)
                if qty > 0:
                    shares += qty
        return shares

    def _short_call_contracts(self, underlying: str) -> float:
        contracts = 0.0
        for pos in self._positions():
            try:
                parsed_underlying, right, _strike = parse_option_symbol(pos.symbol)
            except ValueError:
                continue
            if parsed_underlying == underlying and right == "C" and float(pos.qty) < 0:
                contracts += abs(float(pos.qty))
        return contracts

    def _assert_mode(self, intent: OrderIntent, context: RiskContext) -> None:
        if self.config.paper_only and (not intent.paper or not self.adapter.paper):
            raise OrderGatewayError("paper mode is required; live trading is disabled")
        if not intent.paper or not self.adapter.paper:
            if not (intent.live_opt_in and context.live_opt_in):
                raise OrderGatewayError(
                    "live orders are impossible without per-account opt-in"
                )
        if not self.adapter.paper and not intent.live_opt_in:
            raise OrderGatewayError(
                "live orders are impossible without per-account opt-in"
            )

    def _assert_kill_switch_clear(self, account_id: str) -> None:
        try:
            self.kill_switches.assert_clear(account_id)
        except KillSwitchTripped as exc:
            raise OrderGatewayError(str(exc)) from exc

    def _require_approval(self, approval_id: str, user_id: str) -> Approval:
        approval = self.approvals.get(approval_id)
        if approval is None or approval.user_id != user_id:
            raise OrderGatewayError("approval not found")
        return approval

    def _assert_approval_submittable(self, approval: Approval, now: datetime) -> None:
        if approval.status != "approved":
            raise OrderGatewayError(f"approval is {approval.status}")
        if to_ny(now) >= to_ny(approval.expires_at):
            raise OrderGatewayError("approval expired")

    def _should_auto_approve(self, intent: OrderIntent) -> bool:
        if not self.config.auto_approve and not AUTO_APPROVE_WITHIN_LIMITS:
            return False
        if not self.config.auto_approve:
            return False
        return intent.notional <= self.config.auto_approve_max_notional
