"""CLI and BrokerClient refuse live construction without explicit opt-in."""

import importlib

import pytest

from core.broker.alpaca import LiveTradingDisabled
from core.broker_client import BrokerClient


def test_broker_client_defaults_to_paper():
    client = BrokerClient("k", "s")
    assert client.paper is True
    assert client.live_opt_in is False


def test_broker_client_refuses_live_without_opt_in():
    with pytest.raises(LiveTradingDisabled, match="opt-in"):
        BrokerClient("k", "s", paper=False)


def test_broker_client_allows_live_with_explicit_opt_in():
    client = BrokerClient("k", "s", paper=False, live_opt_in=True)
    assert client.paper is False
    assert client.live_opt_in is True


def test_create_broker_client_refuses_live_without_opt_in(monkeypatch):
    import config.credentials as creds_mod
    import core.cli_common as cli_mod

    monkeypatch.setattr(creds_mod, "ALPACA_API_KEY", "test-key")
    monkeypatch.setattr(creds_mod, "ALPACA_SECRET_KEY", "test-secret")
    monkeypatch.setattr(creds_mod, "IS_PAPER", False)
    monkeypatch.setattr(creds_mod, "LIVE_TRADING_OPT_IN", False)
    importlib.reload(cli_mod)

    with pytest.raises(LiveTradingDisabled, match="opt-in"):
        cli_mod.create_broker_client()


def test_create_broker_client_allows_live_with_opt_in(monkeypatch):
    import config.credentials as creds_mod
    import core.cli_common as cli_mod
    import core.broker_client as bc_mod

    monkeypatch.setattr(creds_mod, "ALPACA_API_KEY", "test-key")
    monkeypatch.setattr(creds_mod, "ALPACA_SECRET_KEY", "test-secret")
    monkeypatch.setattr(creds_mod, "IS_PAPER", False)
    monkeypatch.setattr(creds_mod, "LIVE_TRADING_OPT_IN", True)

    constructed = {}

    class MockBrokerClient:
        def __init__(self, api_key, secret_key, paper=True, live_opt_in=False):
            constructed["paper"] = paper
            constructed["live_opt_in"] = live_opt_in
            self.paper = paper
            self.live_opt_in = live_opt_in

    monkeypatch.setattr(bc_mod, "BrokerClient", MockBrokerClient)
    importlib.reload(cli_mod)

    client = cli_mod.create_broker_client()
    assert constructed["paper"] is False
    assert constructed["live_opt_in"] is True
    assert client.paper is False
