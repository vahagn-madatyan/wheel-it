"""Verification-only worker entrypoint.

Installs the same test calendar and earnings fake as the verification API so
submit-time refreshes see the harness providers. Production starts
``apps.worker.main`` and never loads this module.
"""

from apps.api.services.earnings import install_earnings_provider
from apps.local.fakes import AlwaysOpenMarketCalendar, FakeEarningsProvider
from apps.worker.main import main
from core.market_calendar import install_market_calendar

install_market_calendar(AlwaysOpenMarketCalendar())
install_earnings_provider(FakeEarningsProvider())

if __name__ == "__main__":
    main()
