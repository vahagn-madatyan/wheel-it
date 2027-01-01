"""Overnight daily-notional coverage and the concurrent-exposure cap design."""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from apps.api.services.trading import ledger_daily_notional
from core.broker.fake import FakeBrokerAdapter
from core.order_gateway import OrderGateway
from tests.phase0_helpers import NOW, valid_context, valid_put_intent

NY = ZoneInfo("America/New_York")
CREATED = datetime(2027, 1, 1, 23, 30, tzinfo=NY)
NEXT_MORNING = datetime(2027, 1, 2, 0, 30, tzinfo=NY)
FILLED_AFTER_MIDNIGHT = datetime(2027, 1, 2, 0, 15, tzinfo=NY)
PRIOR_FILL = datetime(2027, 1, 1, 15, 0, tzinfo=NY)


def _pin_now(monkeypatch, moment):
    from core.market_calendar import ny_trade_date

    monkeypatch.setattr(
        "apps.api.services.trading.ny_trade_date",
        lambda value=None: ny_trade_date(moment if value is None else value),
    )


async def _used(monkeypatch, row) -> float:
    _pin_now(monkeypatch, NEXT_MORNING)

    class FakeDb:
        async def fetch(self, *_args, **_kwargs):
            return [row]

    return await ledger_daily_notional(FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")


@pytest.mark.asyncio
async def test_overnight_pending_approval_counts_next_ny_day(monkeypatch):
    used = await _used(
        monkeypatch,
        {
            "client_order_id": "pending",
            "notional": 4500,
            "status": "pending_approval",
            "created_at": CREATED,
            "filled_at": None,
        },
    )
    assert used == 4500


@pytest.mark.asyncio
async def test_overnight_approved_counts_next_ny_day(monkeypatch):
    used = await _used(
        monkeypatch,
        {
            "client_order_id": "approved",
            "notional": 4500,
            "status": "approved",
            "created_at": CREATED,
            "filled_at": None,
        },
    )
    assert used == 4500


@pytest.mark.asyncio
async def test_overnight_submitted_counts_next_ny_day(monkeypatch):
    used = await _used(
        monkeypatch,
        {
            "client_order_id": "submitted",
            "notional": 4500,
            "status": "submitted",
            "created_at": CREATED,
            "filled_at": None,
        },
    )
    assert used == 4500


@pytest.mark.asyncio
async def test_fill_after_ny_midnight_counts_on_fill_day(monkeypatch):
    used = await _used(
        monkeypatch,
        {
            "client_order_id": "filled-late",
            "notional": 4500,
            "status": "filled",
            "created_at": CREATED,
            "filled_at": FILLED_AFTER_MIDNIGHT,
        },
    )
    assert used == 4500


@pytest.mark.asyncio
async def test_prior_day_fill_does_not_count_today(monkeypatch):
    used = await _used(
        monkeypatch,
        {
            "client_order_id": "filled-yesterday",
            "notional": 4500,
            "status": "filled",
            "created_at": PRIOR_FILL,
            "filled_at": PRIOR_FILL,
        },
    )
    assert used == 0


def test_same_day_fill_frees_contract_cap_after_position_closes():
    """Contract and open-position caps limit concurrent exposure only.

    Daily notional is what limits fills across the trade day. After a
    same-day fill is closed, the per-symbol contract cap is free again
    even though that fill still counts toward daily notional.
    """
    adapter = FakeBrokerAdapter()
    gateway = OrderGateway(adapter)
    first = valid_put_intent(idempotency_key="fill-1", symbol="AAPL250418P00200000", strike=45.0)
    pending = gateway.request_order(first, valid_context(), now=NOW)
    gateway.approvals.approve(pending.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "fill-1", "approved")
    submitted = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending.approval_id,
        intent=first,
        context=valid_context(),
        now=NOW,
    )
    assert submitted.status == "submitted"
    adapter.set_positions([])
    second = valid_put_intent(
        idempotency_key="fill-2",
        symbol="AAPL250418P00190000",
        strike=40.0,
    )
    queued = gateway.request_order(
        second,
        valid_context(contracts_on_symbol=0, open_positions=0, daily_notional_used=4500),
        now=NOW,
    )
    assert queued.status == "pending_approval"
    blocked = gateway.request_order(
        valid_put_intent(
            idempotency_key="fill-3",
            symbol="MSFT250418P00190000",
            underlying="MSFT",
            strike=40.0,
        ),
        valid_context(daily_notional_used=7000),
        now=NOW,
    )
    assert blocked.status == "rejected"
    assert any("daily notional" in reason for reason in blocked.reasons or [])
