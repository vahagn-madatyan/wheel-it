"""Test-only fakes for the verification harness.

These objects are installed only by ``apps.local.verify_api``. Production
entrypoints never import this module.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Optional

from core.market_calendar import NY_TZ, to_ny


class AlwaysOpenMarketCalendar:
    """Treat every instant as inside a long verification session."""

    def is_market_open(self, moment: datetime) -> bool:
        return True

    def session_close_on(self, moment: datetime) -> datetime:
        ny = to_ny(moment)
        return datetime.combine(ny.date() + timedelta(days=1), datetime.min.time(), tzinfo=NY_TZ)


class FakeEarningsProvider:
    """Supply a far-future earnings date so verification can open paper orders."""

    def __init__(self, days_ahead: int = 60) -> None:
        self.days_ahead = days_ahead
        self.overrides: dict[str, Optional[date]] = {}

    def set_earnings_date(self, symbol: str, earnings: Optional[date]) -> None:
        self.overrides[symbol] = earnings

    async def earnings_date(self, user_id: str, symbol: str, db) -> Optional[date]:
        if symbol in self.overrides:
            return self.overrides[symbol]
        return date.today() + timedelta(days=self.days_ahead)
