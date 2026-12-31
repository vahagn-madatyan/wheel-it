"""Earnings-date lookup for hosted orders.

Missing dates stay missing so the risk engine can fail closed. Tests and
the verification harness may install a fake provider in-process. Product
config cannot invent a default date.
"""

from __future__ import annotations

from datetime import date
from typing import Optional, Protocol

from apps.api.services.encryption import decrypt_value
from screener.finnhub_client import FinnhubClient


class EarningsProvider(Protocol):
    async def earnings_date(self, user_id: str, symbol: str, db) -> Optional[date]:
        """Return the next earnings date, or None when unknown."""


class FinnhubEarningsProvider:
    """Look up earnings with the user's stored Finnhub key. Fail closed."""

    async def earnings_date(self, user_id: str, symbol: str, db) -> Optional[date]:
        row = await db.fetchrow(
            """
            SELECT encrypted_value, encrypted_dek, nonce, dek_nonce
            FROM api_keys
            WHERE user_id = $1 AND provider = 'finnhub' AND key_name = 'api_key'
            """,
            user_id,
        )
        if row is None:
            return None
        try:
            api_key = decrypt_value(
                bytes(row["encrypted_value"]),
                bytes(row["encrypted_dek"]),
                bytes(row["nonce"]),
                bytes(row["dek_nonce"]),
            )
            client = FinnhubClient(api_key=api_key)
            return client.earnings_for_symbol(symbol, lookahead_days=90)
        except Exception:
            return None


_PRODUCTION_PROVIDER = FinnhubEarningsProvider()
_provider: EarningsProvider = _PRODUCTION_PROVIDER


def get_earnings_provider() -> EarningsProvider:
    return _provider


def production_earnings_provider() -> FinnhubEarningsProvider:
    return _PRODUCTION_PROVIDER


def install_earnings_provider(provider: Optional[EarningsProvider]) -> None:
    """Install an earnings provider for tests or the verification harness only."""
    global _provider
    _provider = provider if provider is not None else _PRODUCTION_PROVIDER


async def lookup_earnings_date(user_id: str, symbol: str, db) -> Optional[date]:
    return await get_earnings_provider().earnings_date(user_id, symbol, db)
