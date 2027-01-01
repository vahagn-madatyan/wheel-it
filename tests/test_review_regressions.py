"""Regression tests for the PR #13 review."""

from __future__ import annotations

from types import SimpleNamespace

from apps.api.services.trading import (
    intent_idempotency_key,
    intent_idempotency_key_from_payload,
    parse_contract,
)
from core.order_gateway import OrderGatewayError
from apps.local.alpaca_paper_fake import _position_payload
from core.state_manager import update_state
from tests.phase0_helpers import NOW, make_gateway, valid_context, valid_put_intent


def test_qty_minus_one_point_zero_parses():
    pos = SimpleNamespace(
        symbol="WHEEL270130P00045000",
        qty="-1.0",
        avg_entry_price="1.25",
        asset_class=__import__("alpaca.trading.enums", fromlist=["AssetClass"]).AssetClass.US_OPTION,
    )
    state = update_state([pos])
    assert state["WHEEL"]["type"] == "short_put"


def test_fake_emits_qty_as_decimal_string():
    payload = _position_payload(
        {
            "asset_id": "abc",
            "symbol": "WHEEL270130P00045000",
            "asset_class": "us_option",
            "avg_entry_price": 1.25,
            "qty": -1,
            "side": "short",
            "cost_basis": 125.0,
            "market_value": -125.0,
        }
    )
    assert payload["qty"] == "-1.0"
    assert isinstance(payload["qty"], str)


def test_server_idempotency_key_is_stable_and_dedupes():
    key_a = intent_idempotency_key(
        user_id="user-a",
        account_id="acct-a",
        symbol="WHEEL270130P00045000",
        side="sell",
        qty=1,
        strike=45.0,
        expiry="270130",
        intent_type="sell_put",
    )
    key_b = intent_idempotency_key(
        user_id="user-a",
        account_id="acct-a",
        symbol="WHEEL270130P00045000",
        side="sell",
        qty=1,
        strike=45.0,
        expiry="270130",
        intent_type="sell_put",
    )
    assert key_a == key_b
    gateway, adapter = make_gateway()
    intent = valid_put_intent(
        idempotency_key=key_a,
        symbol="WHEEL270130P00045000",
        underlying="WHEEL",
        strike=45.0,
    )
    first = gateway.request_order(intent, valid_context(), now=NOW)
    second = gateway.request_order(intent, valid_context(), now=NOW)
    assert first.status == "pending_approval"
    assert second.idempotent_replay is True
    assert adapter.submit_calls == 0


def test_queue_approve_kill_switch_then_no_submit():
    import pytest

    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    gateway.approvals.approve(pending.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", intent.idempotency_key, "approved")
    gateway.kill_switches.trip_account("acct-a", "account kill switch")
    with pytest.raises(OrderGatewayError, match="kill switch"):
        gateway.submit_approved_order(
            user_id="user-a",
            approval_id=pending.approval_id,
            intent=intent,
            context=valid_context(),
            now=NOW,
        )
    assert adapter.submit_calls == 0
    assert gateway.ledger.get("user-a", intent.idempotency_key).status == "approved"


def test_restart_reconciliation_looks_up_without_resubmit():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    gateway.approve_and_submit(
        user_id=intent.user_id,
        approval_id=pending.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW,
    )
    assert adapter.submit_calls == 1
    gateway.ledger.mark_status(intent.user_id, intent.idempotency_key, "submitting")
    reconciled = gateway.reconcile_submitting_orders(user_id=intent.user_id, now=NOW)
    assert len(reconciled) == 1
    assert reconciled[0].status == "submitted"
    assert adapter.submit_calls == 1
    assert gateway.ledger.get(intent.user_id, intent.idempotency_key).status == "submitted"


def test_idempotency_key_is_derived_from_intent_payload():
    payload = {
        "user_id": "user-a",
        "account_id": "acct-a",
        "symbol": "WHEEL270130P00045000",
        "underlying": "WHEEL",
        "side": "sell",
        "qty": 1,
        "intent_type": "sell_put",
        "strike": 45.0,
        "expiry": "270130",
        "quote_timestamp": "2026-06-15T14:00:00+00:00",
    }
    key = intent_idempotency_key_from_payload(payload)
    payload["quote_timestamp"] = "2026-06-15T15:00:00+00:00"
    assert intent_idempotency_key_from_payload(payload) == key


def test_parse_contract_reads_strike_from_symbol():
    underlying, right, strike, expiry = parse_contract("WHEEL270130P00045000")
    assert underlying == "WHEEL"
    assert right == "P"
    assert strike == 45.0
    assert expiry == "270130"


def test_daily_notional_excludes_the_order_being_submitted():
    from core.risk_engine import RiskEngine

    intent = valid_put_intent(notional=5500.0)
    context = valid_context(daily_notional_used=4500.0, budget_remaining=5500.0)
    decision = RiskEngine().evaluate(intent, context)
    assert decision.allowed is True
    doubled = valid_context(daily_notional_used=10000.0, budget_remaining=0.0)
    blocked = RiskEngine().evaluate(intent, doubled)
    assert blocked.allowed is False


def test_missing_earnings_still_fail_closed():
    from core.risk_engine import RiskEngine

    decision = RiskEngine().evaluate(
        valid_put_intent(earnings_date=None),
        valid_context(),
    )
    assert decision.allowed is False
    assert any("earnings" in reason for reason in decision.reasons)
