"""Approval expiry: 15 minutes or market close, whichever comes first."""

from datetime import datetime, timedelta, timezone

from core.approval import ApprovalStore
from core.market_hours import NY_TZ, approval_expires_at


def test_expiry_is_fifteen_minutes_during_session():
    created = datetime(2026, 6, 15, 14, 0, tzinfo=timezone.utc)  # 10:00 ET
    expires = approval_expires_at(created, timedelta(minutes=15))
    assert expires == created + timedelta(minutes=15)


def test_expiry_is_market_close_when_sooner_than_ttl():
    created = datetime(2026, 6, 15, 19, 50, tzinfo=timezone.utc)  # 15:50 ET
    expires = approval_expires_at(created, timedelta(minutes=15))
    close = datetime(2026, 6, 15, 16, 0, tzinfo=NY_TZ)
    assert expires == close


def test_approval_after_close_expires_immediately():
    store = ApprovalStore()
    created = datetime(2026, 6, 15, 20, 30, tzinfo=timezone.utc)  # 16:30 ET
    approval = store.create(
        user_id="u",
        account_id="a",
        client_order_id="c1",
        now=created,
    )
    assert approval.status == "expired"


def test_approve_before_expiry():
    store = ApprovalStore()
    created = datetime(2026, 6, 15, 14, 0, tzinfo=timezone.utc)
    approval = store.create(
        user_id="u", account_id="a", client_order_id="c1", now=created
    )
    decided = store.approve(
        approval.approval_id, user_id="u", now=created + timedelta(minutes=5)
    )
    assert decided.status == "approved"
