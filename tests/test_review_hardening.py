"""Regression tests for limit orders, fills, locks, and signed closes."""

from __future__ import annotations

import asyncio
import os
from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest

from apps.api.services.trading import (
    LedgerConflict,
    ledger_daily_notional,
    persist_gateway,
    reconcile_submitted_orders,
)
from core.broker.alpaca import AlpacaBrokerAdapter, UnknownOrderType
from core.broker.base import BrokerPosition, SubmitOrderRequest
from tests.phase0_helpers import NOW, make_gateway, valid_context, valid_put_intent


def test_calls_screener_ui_does_not_send_cost_basis():
    from pathlib import Path

    source = Path("apps/web/src/app/(app)/screener/calls/page.tsx").read_text()
    assert "cost_basis: cb" not in source
    assert "costBasis" not in source
    request = source.split("JSON.stringify({", 1)[1].split("})", 1)[0]
    assert "cost_basis" not in request


def test_missing_account_budget_fails_closed():
    from apps.api.services.trading import MissingRiskInput, account_budget

    class FakeDb:
        async def fetchrow(self, *_args, **_kwargs):
            return None

    with pytest.raises(MissingRiskInput, match="budget"):
        import asyncio

        asyncio.run(account_budget(FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "acct"))


def test_adapter_refuses_non_limit_orders():
    trade_client = MagicMock()
    adapter = AlpacaBrokerAdapter("k", "s", paper=True, trade_client=trade_client)
    with pytest.raises(UnknownOrderType):
        adapter.submit_order(
            SubmitOrderRequest(
                symbol="AAPL260717P00150000",
                qty=1,
                side="sell",
                client_order_id="mkt-1",
                order_type="market",  # type: ignore[arg-type]
                limit_price=1.25,
            )
        )
    trade_client.submit_order.assert_not_called()


def test_gateway_refuses_missing_limit_price():
    gateway, adapter = make_gateway()
    intent = valid_put_intent(limit_price=None)
    result = gateway.request_order(intent, valid_context(), now=NOW)
    assert result.status == "rejected"
    assert any("limit price" in reason for reason in result.reasons or [])
    assert adapter.submit_calls == 0


def test_close_requires_short_for_buy_and_long_for_sell():
    gateway, adapter = make_gateway()
    adapter.set_positions(
        [BrokerPosition(symbol="AAPL260717P00150000", qty="1.0", asset_class="us_option")]
    )
    buy_close = valid_put_intent(
        intent_type="liquidate",
        side="buy",
        idempotency_key="close-long",
    )
    refused = gateway.request_order(buy_close, valid_context(), now=NOW)
    assert refused.status == "rejected"

    adapter.set_positions(
        [BrokerPosition(symbol="AAPL260717P00150000", qty="-1.0", asset_class="us_option")]
    )
    sell_close = valid_put_intent(
        intent_type="liquidate",
        side="sell",
        idempotency_key="close-short",
    )
    refused_sell = gateway.request_order(sell_close, valid_context(), now=NOW)
    assert refused_sell.status == "rejected"


def test_limit_close_uses_gateway_client_order_id():
    gateway, adapter = make_gateway()
    intent = valid_put_intent(
        intent_type="liquidate",
        side="buy",
        idempotency_key="close-1",
    )
    adapter.set_positions(
        [BrokerPosition(symbol=intent.symbol, qty="-1.0", asset_class="us_option")]
    )
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    gateway.approvals.approve(pending.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "close-1", "approved")
    result = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending.approval_id,
        intent=intent,
        context=valid_context(),
        now=NOW,
    )
    assert result.status == "submitted"
    assert adapter.submitted[0].client_order_id == "close-1"
    assert adapter.submitted[0].order_type == "limit"
    assert adapter.submitted[0].limit_price == 1.25
    assert adapter.submitted[0].position_effect == "close"


@pytest.mark.asyncio
async def test_daily_notional_counts_todays_fill():
    class FakeDb:
        async def fetch(self, *_args, **_kwargs):
            return [
                {
                    "client_order_id": "put-a",
                    "notional": 4500,
                    "status": "filled",
                    "created_at": datetime.now(timezone.utc),
                    "filled_at": datetime.now(timezone.utc),
                }
            ]

    used = await ledger_daily_notional(FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    assert used == 4500


@pytest.mark.asyncio
async def test_stale_pending_write_cannot_overwrite_approved(monkeypatch):
    async def _noop(*_args, **_kwargs):
        return None

    monkeypatch.setattr("apps.api.services.trading.ensure_profile", _noop)
    class FakeDb:
        def __init__(self) -> None:
            self.status = "approved"

        async def fetchval(self, *_args, **_kwargs):
            return self.status

        async def execute(self, sql, *args):
            if "UPDATE order_ledger SET" in sql and "status = $3" in sql:
                expected = args[-1]
                if self.status != expected:
                    return "UPDATE 0"
                self.status = args[2]
                return "UPDATE 1"
            return "UPDATE 1"

    gateway, _adapter = make_gateway()
    user_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    intent = valid_put_intent(user_id=user_id)
    pending = gateway.request_order(intent, valid_context(), now=NOW)
    assert pending.status == "pending_approval"
    db = FakeDb()
    with pytest.raises(LedgerConflict):
        await persist_gateway(db, user_id, gateway, intent)
    assert db.status == "approved"


@pytest.mark.asyncio
async def test_submitted_row_reconciles_to_filled_or_canceled(monkeypatch):
    updates = []

    class FakeDb:
        async def fetch(self, sql, *_args):
            if "FROM order_ledger" in sql:
                return [{"client_order_id": "put-a", "status": "submitted"}]
            return []

        async def execute(self, sql, *args):
            updates.append(args)
            return "UPDATE 1"

        def transaction(self):
            raise RuntimeError("no transaction")

    class Order:
        status = "filled"

    class Trade:
        def get_order_by_client_id(self, _client_order_id):
            return Order()

    async def keys(*_args, **_kwargs):
        return "k", "s", True

    monkeypatch.setattr("apps.api.services.trading.retrieve_alpaca_keys", keys)
    monkeypatch.setattr(
        "apps.api.services.trading.create_alpaca_clients",
        lambda *_args, **_kwargs: (Trade(), None, None),
    )
    updated = await reconcile_submitted_orders(
        FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    )
    assert updated == 1
    assert updates[0][2] == "filled"

    updates.clear()

    class Canceled(Order):
        status = "canceled"

    class TradeCanceled(Trade):
        def get_order_by_client_id(self, _client_order_id):
            return Canceled()

    monkeypatch.setattr(
        "apps.api.services.trading.create_alpaca_clients",
        lambda *_args, **_kwargs: (TradeCanceled(), None, None),
    )
    updated = await reconcile_submitted_orders(
        FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    )
    assert updated == 1
    assert updates[0][2] == "canceled"


@pytest.mark.asyncio
async def test_two_sessions_advisory_lock_blocks_then_cap_refuses():
    asyncpg = pytest.importorskip("asyncpg")
    dsn = os.environ.get(
        "DATABASE_URL", "postgresql://wheelit:wheelit@127.0.0.1:5432/wheelit"
    )
    try:
        first = await asyncpg.connect(dsn)
        second = await asyncpg.connect(dsn)
    except Exception as exc:
        pytest.fail(f"postgres is required for the advisory lock test: {exc}")

    user_id = "lock-user"
    await first.execute("DROP TABLE IF EXISTS lock_reservations")
    await first.execute(
        "CREATE TABLE lock_reservations (user_id text, contracts int)"
    )
    held = asyncio.Event()
    release = asyncio.Event()
    blocked = asyncio.Event()

    async def session_one():
        async with first.transaction():
            await first.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", user_id
            )
            await first.execute(
                "INSERT INTO lock_reservations (user_id, contracts) VALUES ($1, 1)",
                user_id,
            )
            held.set()
            await release.wait()

    async def session_two():
        await held.wait()
        started = asyncio.get_event_loop().time()
        async with second.transaction():
            waiter = asyncio.create_task(
                second.execute(
                    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", user_id
                )
            )
            await asyncio.sleep(0.2)
            assert not waiter.done()
            blocked.set()
            release.set()
            await waiter
            count = await second.fetchval(
                "SELECT COALESCE(SUM(contracts), 0) FROM lock_reservations WHERE user_id = $1",
                user_id,
            )
            assert count >= 1
            refused = count + 1 > 1
            assert refused
        assert asyncio.get_event_loop().time() - started >= 0.2

    try:
        await asyncio.gather(session_one(), session_two())
        assert blocked.is_set()
    finally:
        await first.execute("DROP TABLE IF EXISTS lock_reservations")
        await first.close()
        await second.close()
