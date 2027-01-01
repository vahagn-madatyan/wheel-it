"""US equity/options session helpers used by approval expiry."""

from __future__ import annotations

from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

NY_TZ = ZoneInfo("America/New_York")
MARKET_OPEN = time(9, 30)
MARKET_CLOSE = time(16, 0)


def to_ny(moment: datetime) -> datetime:
    if moment.tzinfo is None:
        return moment.replace(tzinfo=NY_TZ)
    return moment.astimezone(NY_TZ)


def is_weekend(moment: datetime) -> bool:
    return to_ny(moment).weekday() >= 5


def session_close_on(moment: datetime) -> datetime:
    ny = to_ny(moment)
    return datetime.combine(ny.date(), MARKET_CLOSE, tzinfo=NY_TZ)


def is_market_open(moment: datetime) -> bool:
    ny = to_ny(moment)
    if is_weekend(ny):
        return False
    current = ny.time()
    return MARKET_OPEN <= current < MARKET_CLOSE


def approval_expires_at(created_at: datetime, ttl: timedelta) -> datetime:
    """Expire at created_at + ttl or at market close, whichever comes first.

    If the market is already closed, the approval is expired immediately.
    """
    created_ny = to_ny(created_at)
    close = session_close_on(created_ny)
    ttl_expiry = created_ny + ttl
    if not is_market_open(created_ny):
        return created_ny
    return min(ttl_expiry, close)
