"""US equity/options session helpers used by approval expiry.

These wrappers always consult the active calendar. Production wiring
installs ``RealMarketCalendar`` and never reads an override from the
environment.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from core.market_calendar import (
    MARKET_CLOSE,
    MARKET_OPEN,
    NY_TZ,
    approval_expires_at,
    get_market_calendar,
    to_ny,
)

__all__ = [
    "MARKET_CLOSE",
    "MARKET_OPEN",
    "NY_TZ",
    "approval_expires_at",
    "is_market_open",
    "is_weekend",
    "session_close_on",
    "to_ny",
]


def is_weekend(moment: datetime) -> bool:
    return to_ny(moment).weekday() >= 5


def session_close_on(moment: datetime) -> datetime:
    return get_market_calendar().session_close_on(moment)


def is_market_open(moment: datetime) -> bool:
    return get_market_calendar().is_market_open(moment)


def expires_at(created_at: datetime, ttl: timedelta) -> datetime:
    return approval_expires_at(created_at, ttl)
