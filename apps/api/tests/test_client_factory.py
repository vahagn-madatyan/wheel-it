"""Tests for create_alpaca_clients factory function."""

import pytest

from apps.api.services.clients import LiveEndpointRefused, create_alpaca_clients
from alpaca.trading.client import TradingClient
from alpaca.data.historical.option import OptionHistoricalDataClient
from alpaca.data.historical.stock import StockHistoricalDataClient


def test_create_alpaca_clients_returns_tuple():
    """Factory returns a 3-tuple of the correct SDK client types."""
    trade, option, stock = create_alpaca_clients(
        api_key="test-key",
        secret_key="test-secret",
        is_paper=True,
    )
    assert isinstance(trade, TradingClient)
    assert isinstance(option, OptionHistoricalDataClient)
    assert isinstance(stock, StockHistoricalDataClient)


def test_create_alpaca_clients_refuses_live_without_opt_in():
    """Live clients cannot be constructed without explicit opt-in."""
    trade_paper, _, _ = create_alpaca_clients("k", "s", is_paper=True)
    assert trade_paper._use_raw_data is not None
    with pytest.raises(LiveEndpointRefused, match="opt-in"):
        create_alpaca_clients("k", "s", is_paper=False)


def test_create_alpaca_clients_refuses_live_url(monkeypatch):
    monkeypatch.setenv("ALPACA_TRADING_BASE_URL", "https://api.alpaca.markets")
    with pytest.raises(LiveEndpointRefused, match="live Alpaca endpoint"):
        create_alpaca_clients("k", "s", is_paper=True)


def test_create_alpaca_clients_no_env_vars(monkeypatch):
    """Factory constructs clients from arguments, not env vars."""
    monkeypatch.delenv("ALPACA_API_KEY", raising=False)
    monkeypatch.delenv("ALPACA_SECRET_KEY", raising=False)
    trade, option, stock = create_alpaca_clients("explicit-key", "explicit-secret")
    assert isinstance(trade, TradingClient)
