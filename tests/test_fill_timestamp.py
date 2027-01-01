"""Broker fill timestamps and the filled_at migration."""

from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

from apps.api.services.trading import ledger_daily_notional, reconcile_submitted_orders
from core.broker.alpaca import broker_filled_at
from core.market_calendar import ny_trade_date

NY = ZoneInfo("America/New_York")
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "apps" / "api" / "migrations"


def test_broker_filled_at_is_timezone_aware_utc():
    filled = broker_filled_at(SimpleNamespace(filled_at="2027-01-02T04:50:00Z"))
    assert filled == datetime(2027, 1, 2, 4, 50, tzinfo=timezone.utc)
    assert broker_filled_at(SimpleNamespace(filled_at=None)) is None


@pytest.mark.asyncio
async def test_fill_at_2350_ny_reconciled_after_midnight_counts_on_fill_day(monkeypatch):
    fill_time = datetime(2027, 1, 1, 23, 50, tzinfo=NY)
    reconcile_time = datetime(2027, 1, 2, 0, 10, tzinfo=NY)
    stored = {}

    class FakeDb:
        async def fetch(self, sql, *_args):
            if "FROM order_ledger" in sql and "filled_at" not in sql:
                return [{"client_order_id": "put-a", "status": "submitted"}]
            return [
                {
                    "client_order_id": "put-a",
                    "notional": 4500,
                    "status": "filled",
                    "created_at": fill_time,
                    "filled_at": stored.get("filled_at"),
                }
            ]

        async def execute(self, sql, *args):
            if "filled_at" in sql:
                stored["filled_at"] = args[4]
            return "UPDATE 1"

        def transaction(self):
            raise RuntimeError("no transaction")

    class Order:
        status = "filled"
        filled_at = fill_time

    class Trade:
        def get_order_by_client_id(self, _client_order_id):
            return Order()

    async def keys(*_args, **_kwargs):
        return "k", "s", True

    monkeypatch.setattr("apps.api.services.trading.retrieve_alpaca_keys", keys)
    monkeypatch.setattr(
        "apps.api.services.trading.create_alpaca_clients",
        lambda *_a, **_k: (Trade(), None, None),
    )
    monkeypatch.setattr(
        "apps.api.services.trading.datetime",
        SimpleNamespace(now=lambda tz=None: reconcile_time.astimezone(timezone.utc)),
    )

    updated = await reconcile_submitted_orders(
        FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    )
    assert updated == 1
    assert stored["filled_at"] == fill_time

    monkeypatch.setattr(
        "apps.api.services.trading.ny_trade_date",
        lambda moment=None: ny_trade_date(
            datetime(2027, 1, 2, 0, 30, tzinfo=NY) if moment is None else moment
        ),
    )
    used_next_day = await ledger_daily_notional(
        FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    )
    assert used_next_day == 0

    monkeypatch.setattr(
        "apps.api.services.trading.ny_trade_date",
        lambda moment=None: ny_trade_date(
            datetime(2027, 1, 1, 23, 55, tzinfo=NY) if moment is None else moment
        ),
    )
    used_fill_day = await ledger_daily_notional(
        FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    )
    assert used_fill_day == 4500


@pytest.mark.asyncio
async def test_missing_broker_filled_at_falls_back_to_reconcile_time(monkeypatch):
    reconcile_time = datetime(2027, 1, 2, 0, 10, tzinfo=NY)
    stored = {}

    class FakeDb:
        async def fetch(self, *_args, **_kwargs):
            return [{"client_order_id": "put-a", "status": "submitted"}]

        async def execute(self, sql, *args):
            stored["filled_at"] = args[4]
            return "UPDATE 1"

        def transaction(self):
            raise RuntimeError("no transaction")

    class Order:
        status = "filled"
        filled_at = None

    class Trade:
        def get_order_by_client_id(self, _client_order_id):
            return Order()

    async def keys(*_args, **_kwargs):
        return "k", "s", True

    monkeypatch.setattr("apps.api.services.trading.retrieve_alpaca_keys", keys)
    monkeypatch.setattr(
        "apps.api.services.trading.create_alpaca_clients",
        lambda *_a, **_k: (Trade(), None, None),
    )
    monkeypatch.setattr(
        "apps.api.services.trading.datetime",
        SimpleNamespace(now=lambda tz=None: reconcile_time),
    )
    await reconcile_submitted_orders(FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    assert stored["filled_at"] == reconcile_time


@pytest.mark.asyncio
async def test_filled_at_migration_upgrades_previous_schema():
    asyncpg = pytest.importorskip("asyncpg")
    dsn = os.environ.get(
        "DATABASE_URL", "postgresql://wheelit:wheelit@127.0.0.1:5432/wheelit"
    )
    admin = await asyncpg.connect(dsn)
    db_name = "wheelit_migrate_filled_at"
    try:
        await admin.execute(f'DROP DATABASE IF EXISTS {db_name}')
        await admin.execute(f"CREATE DATABASE {db_name}")
    finally:
        await admin.close()

    target = dsn.rsplit("/", 1)[0] + f"/{db_name}"
    conn = await asyncpg.connect(target)
    try:
        await conn.execute((MIGRATIONS / "000_local_standin.sql").read_text())
        before = await conn.fetchval(
            """
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'order_ledger' AND column_name = 'filled_at'
            """
        )
        assert before is None
        await conn.execute((MIGRATIONS / "003_order_ledger_filled_at.sql").read_text())
        after = await conn.fetchval(
            """
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'order_ledger' AND column_name = 'filled_at'
            """
        )
        assert after == 1
        await conn.execute((MIGRATIONS / "003_order_ledger_filled_at.sql").read_text())
    finally:
        await conn.close()
        admin = await asyncpg.connect(dsn)
        await admin.execute(f"DROP DATABASE IF EXISTS {db_name}")
        await admin.close()
