"""Shared helpers for Phase 0 safety tests."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from core.broker.fake import FakeBrokerAdapter
from core.order_gateway import OrderGateway
from core.risk_engine import OrderIntent, RiskContext


NOW = datetime(2026, 6, 15, 14, 0, tzinfo=timezone.utc)  # Monday 10:00 ET


def make_gateway(paper: bool = True) -> tuple[OrderGateway, FakeBrokerAdapter]:
    adapter = FakeBrokerAdapter(paper=paper)
    return OrderGateway(adapter), adapter


def valid_put_intent(**overrides) -> OrderIntent:
    data = dict(
        user_id="user-a",
        account_id="acct-a",
        symbol="AAPL260717P00150000",
        underlying="AAPL",
        side="sell",
        qty=1,
        intent_type="sell_put",
        notional=5_000.0,
        idempotency_key="put-1",
        strike=50.0,
        delta=-0.20,
        quote_timestamp=NOW - timedelta(seconds=30),
        earnings_date=date(2026, 8, 1),
        paper=True,
        live_opt_in=False,
        limit_price=1.25,
    )
    data.update(overrides)
    if "notional" not in overrides:
        data["notional"] = 100.0 * float(data["strike"])
    return OrderIntent(**data)


def valid_context(**overrides) -> RiskContext:
    data = dict(
        open_positions=0,
        contracts_on_symbol=0,
        daily_pnl=0.0,
        daily_notional_used=0.0,
        budget_remaining=10_000.0,
        now=NOW,
        paper_account=True,
        live_opt_in=False,
    )
    data.update(overrides)
    return RiskContext(**data)
