"""Verification-only API entrypoint.

Installs the test market calendar and earnings fake, then serves the real
FastAPI app. Production starts ``apps.api.main:app`` and never loads this
module.
"""

from apps.api.main import app
from apps.api.services.earnings import install_earnings_provider
from apps.local.fakes import AlwaysOpenMarketCalendar, FakeEarningsProvider
from core.market_calendar import install_market_calendar

install_market_calendar(AlwaysOpenMarketCalendar())
install_earnings_provider(FakeEarningsProvider())

__all__ = ["app"]
