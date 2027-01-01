"""Production wiring must keep the real calendar and fail-closed earnings."""

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from apps.api.services.earnings import (
    FinnhubEarningsProvider,
    get_earnings_provider,
    install_earnings_provider,
    production_earnings_provider,
)
from apps.api.main import app
from core.market_calendar import (
    RealMarketCalendar,
    get_market_calendar,
    install_market_calendar,
    production_market_calendar,
)
from core.market_hours import approval_expires_at, is_market_open

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(autouse=True)
def _restore_production_wiring():
    install_market_calendar(None)
    install_earnings_provider(None)
    yield
    install_market_calendar(None)
    install_earnings_provider(None)


def test_production_api_uses_real_market_calendar():
    assert app.title
    assert isinstance(get_market_calendar(), RealMarketCalendar)
    assert get_market_calendar() is production_market_calendar()


def test_production_api_uses_finnhub_earnings_provider():
    assert isinstance(get_earnings_provider(), FinnhubEarningsProvider)
    assert get_earnings_provider() is production_earnings_provider()


def test_production_main_does_not_install_verification_fakes():
    source = (ROOT / "apps" / "api" / "main.py").read_text(encoding="utf-8")
    assert "install_market_calendar" not in source
    assert "install_earnings_provider" not in source
    assert "AlwaysOpenMarketCalendar" not in source
    assert "FakeEarningsProvider" not in source
    assert "verify_api" not in source


def test_no_env_or_config_can_force_market_open(monkeypatch):
    monkeypatch.setenv("WHEELIT_FORCE_MARKET_OPEN", "1")
    after_close = datetime(2026, 6, 15, 20, 30, tzinfo=timezone.utc)  # 16:30 ET
    assert is_market_open(after_close) is False
    expires = approval_expires_at(after_close, timedelta(minutes=15))
    assert expires == after_close


def test_worker_uses_public_submit_and_reconcile():
    source = (ROOT / "apps" / "worker" / "main.py").read_text(encoding="utf-8")
    assert "submit_approved_order" in source
    assert "reconcile_submitting_orders" in source
    assert "gateway.submit_approved(" not in source


def test_product_code_has_no_default_earnings_date():
    trading = (ROOT / "apps" / "api" / "services" / "trading.py").read_text(encoding="utf-8")
    router = (ROOT / "apps" / "api" / "routers" / "trading.py").read_text(encoding="utf-8")
    assert "default_earnings_date" not in trading
    assert "WHEELIT_DEFAULT_EARNINGS_DATE" not in trading
    assert "default_earnings_date" not in router
    assert "today() + timedelta(days=60)" not in trading
    assert "today() + timedelta(days=60)" not in router
