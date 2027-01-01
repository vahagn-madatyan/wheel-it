"""Feature flags for the hosted beta.

Market data from the free feed is not licensed for redistribution, so sharing
quotes or chains with other users stays off unless explicitly enabled.
"""

from __future__ import annotations

import os


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


# Default off: free market data must not be shown to other users.
SHARE_MARKET_DATA_WITH_OTHER_USERS = _env_flag(
    "SHARE_MARKET_DATA_WITH_OTHER_USERS", default=False
)

# Paper beta: auto-approve stays off unless an operator turns it on.
AUTO_APPROVE_WITHIN_LIMITS = _env_flag("AUTO_APPROVE_WITHIN_LIMITS", default=False)


def market_data_share_allowed() -> bool:
    """Return True only when redistribution of market data is explicitly enabled."""
    return SHARE_MARKET_DATA_WITH_OTHER_USERS


def assert_market_data_share_allowed() -> None:
    """Fail closed if a caller tries to share market data while the flag is off."""
    if not market_data_share_allowed():
        raise PermissionError(
            "Sharing market data with other users is disabled. "
            "The free feed is not licensed for redistribution."
        )
