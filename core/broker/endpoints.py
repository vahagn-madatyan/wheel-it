"""Allow only paper or local-fake Alpaca endpoints."""

from __future__ import annotations

import os
from urllib.parse import urlparse

LIVE_HOSTS = frozenset({"api.alpaca.markets", "broker-api.alpaca.markets"})


class LiveEndpointRefused(RuntimeError):
    """Raised when a client would talk to a live brokerage endpoint."""


def host_of(url: str | None) -> str:
    if not url:
        return ""
    parsed = urlparse(url if "://" in url else f"https://{url}")
    return (parsed.hostname or "").lower()


def assert_not_live_url(url: str | None) -> None:
    """Refuse live brokerage hosts. Paper and local fakes are allowed."""
    host = host_of(url)
    if host in LIVE_HOSTS:
        raise LiveEndpointRefused(
            f"live Alpaca endpoint refused: {host}. Use paper trading or the local fake."
        )


def trading_base_url(*, paper: bool) -> str | None:
    override = os.environ.get("ALPACA_TRADING_BASE_URL") or os.environ.get(
        "ALPACA_BASE_URL"
    )
    if override:
        assert_not_live_url(override)
        return override.rstrip("/")
    if not paper:
        raise LiveEndpointRefused(
            "live Alpaca trading is refused without an explicit paper override"
        )
    return None


def data_base_url() -> str | None:
    override = os.environ.get("ALPACA_DATA_BASE_URL") or os.environ.get("ALPACA_BASE_URL")
    if override:
        assert_not_live_url(override)
        return override.rstrip("/")
    return None
