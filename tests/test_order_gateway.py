"""Order gateway: paper default, live opt-in, approval, idempotency."""

from datetime import timedelta

import pytest

from config.risk import RiskConfig
from unittest.mock import MagicMock

from core.broker.alpaca import AlpacaBrokerAdapter, LiveTradingDisabled, UnknownOrderSide
from core.broker.base import BrokerPosition, SubmitOrderRequest
from core.cli_gateway import call_intent, liquidation_intent
from core.order_gateway import OrderGateway, OrderGatewayError
from core.risk_engine import OrderIntent
from tests.phase0_helpers import NOW, make_gateway, valid_context, valid_put_intent


def test_paper_order_requires_approval_and_does_not_hit_broker():
    gateway, adapter = make_gateway()
    result = gateway.request_order(valid_put_intent(), valid_context(), now=NOW)
    assert result.status == "pending_approval"
    assert result.approval_id
    assert adapter.submit_calls == 0


def test_live_order_impossible_without_opt_in():
    gateway, adapter = make_gateway(paper=False)
    intent = valid_put_intent(paper=False, live_opt_in=False)
    context = valid_context(paper_account=False, live_opt_in=False)
    with pytest.raises(OrderGatewayError, match="opt-in|paper"):
        gateway.request_order(intent, context, now=NOW)
    assert adapter.submit_calls == 0


def test_live_adapter_cannot_be_constructed_without_opt_in():
    with pytest.raises(LiveTradingDisabled):
        AlpacaBrokerAdapter("k", "s", paper=False, live_opt_in=False)


def test_approve_then_submit_hits_fake_broker_once():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    submitted = gateway.approve_and_submit(
        user_id="user-a",
        approval_id=pending.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW + timedelta(minutes=1),
    )
    assert submitted.status == "submitted"
    assert adapter.submit_calls == 1


def test_retry_with_same_idempotency_key_does_not_double_submit():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    first = gateway.request_order(intent, valid_context(), now=NOW)
    gateway.approve_and_submit(
        user_id="user-a",
        approval_id=first.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW + timedelta(minutes=1),
    )
    replay = gateway.request_order(intent, valid_context(), now=NOW + timedelta(minutes=2))
    assert replay.idempotent_replay is True
    assert adapter.submit_calls == 1


def test_expired_approval_cannot_submit():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    with pytest.raises(Exception, match="expired"):
        gateway.approve_and_submit(
            user_id="user-a",
            approval_id=pending.approval_id,
            intent=intent,
            context=valid_context(),
            now=NOW + timedelta(minutes=16),
        )
    assert adapter.submit_calls == 0


def test_auto_approve_off_by_default():
    gateway, adapter = make_gateway()
    assert gateway.config.auto_approve is False
    result = gateway.request_order(valid_put_intent(), valid_context(), now=NOW)
    assert result.status == "pending_approval"
    assert adapter.submit_calls == 0


def test_auto_approve_within_limits_when_enabled():
    adapter = make_gateway()[1]
    cfg = RiskConfig(auto_approve=True, auto_approve_max_notional=20_000)
    gateway = OrderGateway(adapter, config=cfg)
    result = gateway.request_order(valid_put_intent(), valid_context(), now=NOW)
    assert result.status == "submitted"
    assert adapter.submit_calls == 1


def test_kill_switch_blocks_opening_orders():
    gateway, adapter = make_gateway()
    gateway.kill_switches.trip_global("halt")
    result = gateway.request_order(valid_put_intent(), valid_context(), now=NOW)
    assert result.status == "rejected"
    assert adapter.submit_calls == 0


def test_other_user_cannot_approve():
    gateway, adapter = make_gateway()
    pending = gateway.request_order(valid_put_intent(), valid_context(), now=NOW)
    with pytest.raises(Exception, match="not found"):
        gateway.approve_and_submit(
            user_id="user-b",
            approval_id=pending.approval_id,
            intent=valid_put_intent(user_id="user-b"),
            context=valid_context(),
            now=NOW,
        )
    assert adapter.submit_calls == 0


def _queue_and_approve(gateway, intent, *, approve_at):
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    gateway.approvals.approve(
        pending.approval_id, user_id=intent.user_id, now=approve_at
    )
    gateway.ledger.mark_status(intent.user_id, intent.idempotency_key, "approved")
    return pending


def test_kill_switch_after_approval_blocks_submit():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = _queue_and_approve(gateway, intent, approve_at=NOW + timedelta(minutes=1))
    gateway.kill_switches.trip_account(intent.account_id, "manual halt")
    with pytest.raises(OrderGatewayError, match="kill switch"):
        gateway.submit_approved_order(
            user_id=intent.user_id,
            approval_id=pending.approval_id,
            intent=intent,
            context=valid_context(),
            now=NOW + timedelta(minutes=2),
        )
    assert adapter.submit_calls == 0
    assert gateway.ledger.get(intent.user_id, intent.idempotency_key).status == "approved"


def test_global_kill_switch_after_approval_blocks_submit():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = _queue_and_approve(gateway, intent, approve_at=NOW + timedelta(minutes=1))
    gateway.kill_switches.trip_global("ops halt")
    with pytest.raises(OrderGatewayError, match="kill switch"):
        gateway.submit_approved_order(
            user_id=intent.user_id,
            approval_id=pending.approval_id,
            intent=intent,
            context=valid_context(),
            now=NOW + timedelta(minutes=2),
        )
    assert adapter.submit_calls == 0


def test_expiry_between_approve_and_submit_refuses():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = _queue_and_approve(gateway, intent, approve_at=NOW + timedelta(minutes=1))
    with pytest.raises(OrderGatewayError, match="expired"):
        gateway.submit_approved_order(
            user_id=intent.user_id,
            approval_id=pending.approval_id,
            intent=intent,
            context=valid_context(now=NOW + timedelta(minutes=16)),
            now=NOW + timedelta(minutes=16),
        )
    assert adapter.submit_calls == 0


def test_submit_approved_order_rechecks_risk():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = _queue_and_approve(gateway, intent, approve_at=NOW + timedelta(minutes=1))
    stale = valid_context(
        now=NOW + timedelta(minutes=2),
        daily_pnl=None,
    )
    result = gateway.submit_approved_order(
        user_id=intent.user_id,
        approval_id=pending.approval_id,
        intent=intent,
        context=stale,
        now=NOW + timedelta(minutes=2),
    )
    assert result.status == "rejected"
    assert adapter.submit_calls == 0


def test_submitting_row_is_reconciled_without_resubmit():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    gateway.approve_and_submit(
        user_id=intent.user_id,
        approval_id=pending.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW + timedelta(minutes=1),
    )
    assert adapter.submit_calls == 1
    gateway.ledger.mark_status(intent.user_id, intent.idempotency_key, "submitting")
    reconciled = gateway.reconcile_submitting_orders(
        user_id=intent.user_id, now=NOW + timedelta(minutes=2)
    )
    assert len(reconciled) == 1
    assert reconciled[0].status == "submitted"
    assert adapter.submit_calls == 1
    assert gateway.ledger.get(intent.user_id, intent.idempotency_key).status == "submitted"


def _call_intent(**overrides):
    intent = call_intent(
        user_id="user-a",
        account_id="acct-a",
        symbol="AAPL260717C00150000",
        underlying="AAPL",
        strike=50.0,
        delta=0.20,
        earnings_date=valid_put_intent().earnings_date,
        quote_timestamp=valid_put_intent().quote_timestamp,
        idempotency_key="call-1",
    )
    if overrides:
        data = intent.__dict__.copy()
        data.update(overrides)
        return OrderIntent(**data)
    return intent


def _liquidation(symbol="AAPL260717P00150000", **overrides):
    intent = liquidation_intent(
        user_id="user-a",
        account_id="acct-a",
        symbol=symbol,
        quote_timestamp=valid_put_intent().quote_timestamp,
        idempotency_key="liq-1",
    )
    if overrides:
        data = intent.__dict__.copy()
        data.update(overrides)
        return OrderIntent(**data)
    return intent


def test_sell_put_rejects_a_call_symbol():
    gateway, adapter = make_gateway()
    intent = valid_put_intent(symbol="AAPL260717C00150000")
    result = gateway.request_order(intent, valid_context(), now=NOW)
    assert result.status == "rejected"
    assert any("put OCC symbol" in reason for reason in result.reasons or [])
    assert adapter.submit_calls == 0


def test_close_of_unheld_position_rejected_at_request_and_submit():
    gateway, adapter = make_gateway()
    intent = _liquidation()
    requested = gateway.request_order(intent, valid_context(), now=NOW)
    assert requested.status == "rejected"
    assert any("short position" in reason for reason in requested.reasons or [])
    assert adapter.submit_calls == 0

    adapter.set_positions(
        [BrokerPosition(symbol=intent.symbol, qty=-1, asset_class="us_option")]
    )
    pending = gateway.request_order(
        _liquidation(idempotency_key="liq-2"), valid_context(), now=NOW
    )
    assert pending.status == "pending_approval"
    gateway.approvals.approve(pending.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "liq-2", "approved")
    adapter.set_positions([])
    submitted = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending.approval_id,
        intent=_liquidation(idempotency_key="liq-2"),
        context=valid_context(),
        now=NOW,
    )
    assert submitted.status == "rejected"
    assert any("short position" in reason for reason in submitted.reasons or [])
    assert adapter.submit_calls == 0


def test_position_closed_between_approve_and_submit_is_refused():
    gateway, adapter = make_gateway()
    intent = _liquidation()
    adapter.set_positions(
        [BrokerPosition(symbol=intent.symbol, qty=-1, asset_class="us_option")]
    )
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    assert pending.status == "pending_approval"
    gateway.approvals.approve(pending.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", intent.idempotency_key, "approved")
    adapter.set_positions([])
    result = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW,
    )
    assert result.status == "rejected"
    assert adapter.submit_calls == 0
    assert gateway.ledger.get("user-a", intent.idempotency_key).status == "approved"


def test_unknown_side_raises_and_does_not_buy():
    trade_client = MagicMock()
    adapter = AlpacaBrokerAdapter(
        "k", "s", paper=True, trade_client=trade_client
    )
    with pytest.raises(UnknownOrderSide, match="unknown order side"):
        adapter.submit_order(
            SubmitOrderRequest(
                symbol="AAPL260717P00150000",
                qty=1,
                side="close",
                client_order_id="bad-side",
                order_type="limit",
                limit_price=1.25,
            )
        )
    trade_client.submit_order.assert_not_called()


def test_liquidation_refused_at_request_when_kill_switch_tripped():
    gateway, adapter = make_gateway()
    intent = _liquidation()
    adapter.set_positions(
        [BrokerPosition(symbol=intent.symbol, qty=-1, asset_class="us_option")]
    )
    gateway.kill_switches.trip_account(intent.account_id, "manual halt")
    result = gateway.request_order(intent, valid_context(), now=NOW)
    assert result.status == "rejected"
    assert any("kill switch" in reason.lower() for reason in result.reasons or [])
    assert adapter.submit_calls == 0
    assert gateway.ledger.get("user-a", intent.idempotency_key) is None


def test_sell_call_requires_covering_shares():
    gateway, adapter = make_gateway()
    intent = _call_intent()
    missing = gateway.request_order(intent, valid_context(), now=NOW)
    assert missing.status == "rejected"
    adapter.set_positions(
        [BrokerPosition(symbol="AAPL", qty=100, asset_class="us_equity")]
    )
    queued = gateway.request_order(
        _call_intent(idempotency_key="call-2"), valid_context(), now=NOW
    )
    assert queued.status == "pending_approval"


def test_submitting_row_without_broker_order_is_not_resubmitted():
    gateway, adapter = make_gateway()
    intent = valid_put_intent()
    pending = _queue_and_approve(gateway, intent, approve_at=NOW + timedelta(minutes=1))
    gateway.ledger.mark_status(intent.user_id, intent.idempotency_key, "submitting")
    result = gateway.submit_approved_order(
        user_id=intent.user_id,
        approval_id=pending.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW + timedelta(minutes=2),
    )
    assert result.status == "submitting"
    assert adapter.submit_calls == 0
    assert gateway.ledger.get(intent.user_id, intent.idempotency_key).status == "submitting"
