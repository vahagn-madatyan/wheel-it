"""Worker must not submit a close after the position is gone."""

from types import SimpleNamespace

import pytest

from apps.api.services.proposals import ProposalError
from apps.worker.main import _assert_submit_still_valid
from core.broker.fake import FakeBrokerAdapter
from core.order_gateway import OrderGateway
from tests.phase0_helpers import NOW, valid_context, valid_put_intent


def test_worker_refuses_close_when_position_is_no_longer_held():
    intent = valid_put_intent(
        intent_type="liquidate",
        side="close",
        symbol="AAPL250418P00200000",
    )
    with pytest.raises(ProposalError, match="no longer held"):
        _assert_submit_still_valid(intent, [])

    adapter = FakeBrokerAdapter()
    gateway = OrderGateway(adapter)
    pending = gateway.request_order(
        valid_put_intent(),
        valid_context(),
        now=NOW,
    )
    gateway.approvals.approve(pending.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "put-1", "approved")
    try:
        _assert_submit_still_valid(intent, [])
        gateway.submit_approved_order(
            user_id="user-a",
            approval_id=pending.approval_id,
            intent=intent,
            context=valid_context(),
            now=NOW,
        )
    except ProposalError:
        pass
    assert adapter.close_calls == 0
    assert adapter.submit_calls == 0


def test_worker_allows_close_when_position_is_still_held():
    intent = valid_put_intent(
        intent_type="liquidate",
        side="close",
        symbol="AAPL250418P00200000",
    )
    positions = [
        SimpleNamespace(symbol="AAPL250418P00200000", qty="-1.0", asset_class="us_option")
    ]
    _assert_submit_still_valid(intent, positions)
