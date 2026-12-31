"""US equity/options session helpers used by approval expiry."""

from __future__ import annotations

import os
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


def force_market_open() -> bool:
    """Local verification may freeze the session open so approvals stay usable."""
    return os.getenv("WHEELIT_FORCE_MARKET_OPEN", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def is_market_open(moment: datetime) -> bool:
    if force_market_open():
        return True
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
    ttl_expiry = created_ny + ttl
    if force_market_open():
        return ttl_expiry
    close = session_close_on(created_ny)
    if not is_market_open(created_ny):
        return created_ny
    return min(ttl_expiry, close)
