"""Ledger idempotency: retries never create a second submission."""

from datetime import datetime, timezone

import pytest

from core.ledger import DuplicateClientOrderId, LedgerEntry, OrderLedger


def _entry(**overrides) -> LedgerEntry:
    data = dict(
        client_order_id="cid-1",
        user_id="user-a",
        account_id="acct-a",
        symbol="AAPL",
        intent_type="sell_put",
        qty=1,
        notional=5000.0,
        status="pending_approval",
        created_at=datetime.now(timezone.utc),
    )
    data.update(overrides)
    return LedgerEntry(**data)


def test_reserve_is_idempotent_for_same_payload():
    ledger = OrderLedger()
    first, created = ledger.reserve(_entry())
    second, created_again = ledger.reserve(_entry())
    assert created is True
    assert created_again is False
    assert first is second


def test_same_client_id_different_payload_rejected():
    ledger = OrderLedger()
    ledger.reserve(_entry())
    with pytest.raises(DuplicateClientOrderId):
        ledger.reserve(_entry(symbol="MSFT"))


def test_mark_submitted_is_idempotent():
    ledger = OrderLedger()
    ledger.reserve(_entry())
    ledger.mark_submitted("user-a", "cid-1", "broker-1")
    again = ledger.mark_submitted("user-a", "cid-1", "broker-2")
    assert again.broker_order_id == "broker-1"
    assert again.status == "submitted"


def test_users_cannot_see_each_others_ledger_rows():
    ledger = OrderLedger()
    ledger.reserve(_entry(user_id="user-a", client_order_id="shared"))
    ledger.reserve(_entry(user_id="user-b", client_order_id="shared", account_id="acct-b"))
    assert ledger.get("user-a", "shared").account_id == "acct-a"
    assert ledger.get("user-b", "shared").account_id == "acct-b"
    assert len(ledger.list_for_user("user-a")) == 1
