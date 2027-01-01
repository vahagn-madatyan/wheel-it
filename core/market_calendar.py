"""Market calendar used by approval expiry.

Production always uses the real US equity session. Tests and the
verification harness may install a fake calendar in-process. There is
no environment variable or config flag that can replace the real calendar.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Optional, Protocol
from zoneinfo import ZoneInfo

NY_TZ = ZoneInfo("America/New_York")
MARKET_OPEN = time(9, 30)
MARKET_CLOSE = time(16, 0)


def to_ny(moment: datetime) -> datetime:
    if moment.tzinfo is None:
        return moment.replace(tzinfo=NY_TZ)
    return moment.astimezone(NY_TZ)


def ny_trade_date(moment: Optional[datetime] = None) -> date:
    """Return the America/New_York calendar date for a trade-day bucket."""
    if moment is None:
        moment = datetime.now(tz=NY_TZ)
    return to_ny(moment).date()


class MarketCalendar(Protocol):
    def is_market_open(self, moment: datetime) -> bool:
        """Return True when the US equity/options session is open."""

    def session_close_on(self, moment: datetime) -> datetime:
        """Return the session close for the New York date of *moment*."""


class RealMarketCalendar:
    """Weekday 09:30–16:00 America/New_York session. Holidays are not modeled."""

    def is_market_open(self, moment: datetime) -> bool:
        ny = to_ny(moment)
        if ny.weekday() >= 5:
            return False
        current = ny.time()
        return MARKET_OPEN <= current < MARKET_CLOSE

    def session_close_on(self, moment: datetime) -> datetime:
        ny = to_ny(moment)
        return datetime.combine(ny.date(), MARKET_CLOSE, tzinfo=NY_TZ)


_PRODUCTION_CALENDAR = RealMarketCalendar()
_calendar: MarketCalendar = _PRODUCTION_CALENDAR


def get_market_calendar() -> MarketCalendar:
    return _calendar


def production_market_calendar() -> RealMarketCalendar:
    return _PRODUCTION_CALENDAR


def install_market_calendar(calendar: Optional[MarketCalendar]) -> None:
    """Install a calendar for tests or the verification harness only.

    Passing ``None`` restores the production calendar. Product config and
    environment variables cannot call this.
    """
    global _calendar
    _calendar = calendar if calendar is not None else _PRODUCTION_CALENDAR


def approval_expires_at(created_at: datetime, ttl: timedelta) -> datetime:
    """Expire at created_at + ttl or at market close, whichever comes first.

    If the market is already closed, the approval is expired immediately.
    """
    calendar = get_market_calendar()
    created_ny = to_ny(created_at)
    ttl_expiry = created_ny + ttl
    close = calendar.session_close_on(created_ny)
    if not calendar.is_market_open(created_ny):
        return created_ny
    return min(ttl_expiry, close)
