"""Worker must not submit a close after the position is gone."""

from core.broker.base import BrokerPosition
from core.broker.fake import FakeBrokerAdapter
from core.order_gateway import OrderGateway
from tests.phase0_helpers import NOW, valid_context, valid_put_intent


def _liquidation(**overrides):
    return valid_put_intent(
        intent_type="liquidate",
        side="buy",
        symbol="AAPL250418P00200000",
        idempotency_key="liq-1",
        **overrides,
    )


def test_worker_refuses_close_when_position_is_no_longer_held():
    adapter = FakeBrokerAdapter()
    gateway = OrderGateway(adapter)
    intent = _liquidation()
    adapter.set_positions(
        [BrokerPosition(symbol=intent.symbol, qty="-1.0", asset_class="us_option")]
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


def test_worker_allows_close_when_position_is_still_held():
    adapter = FakeBrokerAdapter()
    gateway = OrderGateway(adapter)
    intent = _liquidation()
    adapter.set_positions(
        [BrokerPosition(symbol=intent.symbol, qty="-1.0", asset_class="us_option")]
    )
    assert adapter.get_positions()[0].qty == "-1.0"
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    gateway.approvals.approve(pending.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", intent.idempotency_key, "approved")
    result = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW,
    )
    assert result.status == "submitted"
    assert adapter.submit_calls == 1
    assert adapter.submitted[0].order_type == "limit"
    assert adapter.submitted[0].side == "buy"
    assert adapter.get_positions() == []
