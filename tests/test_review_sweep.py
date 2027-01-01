"""Sweep tests for NY trade dates, explicit budgets, and guarded writes."""

from __future__ import annotations

import ast
from datetime import datetime, timezone
from pathlib import Path

import pytest

from apps.api.services.trading import ledger_daily_notional
from core.market_calendar import ny_trade_date

ROOT = Path(__file__).resolve().parents[1]
APP_ROOTS = [
    ROOT / "apps" / "api",
    ROOT / "apps" / "worker",
    ROOT / "apps" / "local",
    ROOT / "core",
]


def _app_python_files():
    for root in APP_ROOTS:
        for path in root.rglob("*.py"):
            if "tests" in path.parts:
                continue
            yield path


def test_ny_trade_date_at_0100_utc_is_prior_new_york_day():
    moment = datetime(2027, 1, 2, 1, 0, tzinfo=timezone.utc)
    assert ny_trade_date(moment).isoformat() == "2027-01-01"


def test_ny_trade_date_across_dst_boundary():
    # 2026-03-09 03:30 UTC is still 2026-03-08 23:30 in New York after spring forward.
    moment = datetime(2026, 3, 9, 3, 30, tzinfo=timezone.utc)
    assert ny_trade_date(moment).isoformat() == "2026-03-08"
    # 2026-11-02 04:30 UTC is 2026-11-01 23:30 EST after fall back.
    fall = datetime(2026, 11, 2, 4, 30, tzinfo=timezone.utc)
    assert ny_trade_date(fall).isoformat() == "2026-11-01"


@pytest.mark.asyncio
async def test_daily_notional_uses_ny_trade_date_at_0100_utc(monkeypatch):
    now = datetime(2027, 1, 2, 1, 0, tzinfo=timezone.utc)
    monkeypatch.setattr(
        "apps.api.services.trading.ny_trade_date",
        lambda moment=None: ny_trade_date(now if moment is None else moment),
    )

    class FakeDb:
        async def fetch(self, *_args, **_kwargs):
            return [
                {
                    "client_order_id": "same-ny-day",
                    "notional": 4500,
                    "status": "filled",
                    "created_at": datetime(2027, 1, 1, 22, 0, tzinfo=timezone.utc),
                    "filled_at": datetime(2027, 1, 1, 22, 0, tzinfo=timezone.utc),
                },
                {
                    "client_order_id": "next-utc-day-same-ny-day",
                    "notional": 1000,
                    "status": "filled",
                    "created_at": datetime(2027, 1, 2, 0, 30, tzinfo=timezone.utc),
                    "filled_at": datetime(2027, 1, 2, 0, 30, tzinfo=timezone.utc),
                },
            ]

    used = await ledger_daily_notional(FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    assert used == 5500


@pytest.mark.asyncio
async def test_daily_notional_across_dst_boundary(monkeypatch):
    now = datetime(2026, 3, 9, 3, 30, tzinfo=timezone.utc)
    monkeypatch.setattr(
        "apps.api.services.trading.ny_trade_date",
        lambda moment=None: ny_trade_date(now if moment is None else moment),
    )

    class FakeDb:
        async def fetch(self, *_args, **_kwargs):
            return [
                {
                    "client_order_id": "dst-prior",
                    "notional": 4500,
                    "status": "filled",
                    "created_at": datetime(2026, 3, 8, 22, 0, tzinfo=timezone.utc),
                    "filled_at": datetime(2026, 3, 8, 22, 0, tzinfo=timezone.utc),
                },
                {
                    "client_order_id": "dst-next",
                    "notional": 9000,
                    "status": "filled",
                    "created_at": datetime(2026, 3, 9, 4, 30, tzinfo=timezone.utc),
                    "filled_at": datetime(2026, 3, 9, 4, 30, tzinfo=timezone.utc),
                },
            ]

    used = await ledger_daily_notional(FakeDb(), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    assert used == 4500


def test_app_code_does_not_auto_create_account_budget():
    offenders = []
    for path in _app_python_files():
        source = path.read_text()
        if "INSERT INTO account_settings" not in source:
            continue
        if path.name == "trading.py" and "confirm_account_budget" in source:
            # The explicit setup endpoint is the only allowed insert.
            inserts = source.count("INSERT INTO account_settings")
            if inserts != 1:
                offenders.append(f"{path.relative_to(ROOT)} inserts account_settings {inserts} times")
            continue
        offenders.append(str(path.relative_to(ROOT)))
    assert offenders == []


def test_ledger_and_approval_status_writes_are_guarded():
    offenders = []
    for path in _app_python_files():
        source = path.read_text()
        if "status = EXCLUDED.status" in source:
            offenders.append(f"{path.relative_to(ROOT)}: blind status upsert")
        tree = ast.parse(source, filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Constant) or not isinstance(node.value, str):
                continue
            sql = " ".join(node.value.split())
            if "UPDATE" in sql and "SET status" in sql.replace("SET  status", "SET status"):
                if "AND status =" not in sql and "AND status=" not in sql:
                    offenders.append(f"{path.relative_to(ROOT)}:{node.lineno}: unguarded status update")
    assert offenders == []


def test_startup_reconcile_takes_user_trading_lock():
    source = (ROOT / "apps" / "worker" / "main.py").read_text()
    start = source.index("async def reconcile_on_startup")
    end = source.index("async def reconcile_open_ledger_orders")
    body = source[start:end]
    assert "user_trading_lock" in body
    assert "persist_gateway" in body


def test_day_buckets_use_ny_trade_date_helper():
    trading = (ROOT / "apps" / "api" / "services" / "trading.py").read_text()
    risk = (ROOT / "core" / "risk_engine.py").read_text()
    assert "ny_trade_date" in trading
    assert "datetime.now(timezone.utc).date()" not in trading
    assert "ny_trade_date" in risk
    assert "context.now.date()" not in risk
