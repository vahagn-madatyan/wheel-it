"""Per-request Alpaca client construction.

Builds SDK clients directly from provided API keys — no env vars for
credentials. Optional URL overrides exist only for the local paper fake.
Live Alpaca hosts are refused unless an explicit per-account opt-in is set.
"""

from alpaca.data.historical.option import OptionHistoricalDataClient
from alpaca.data.historical.stock import StockHistoricalDataClient
from alpaca.trading.client import TradingClient

from config.credentials import LIVE_TRADING_OPT_IN
from core.broker.endpoints import (
    LiveEndpointRefused,
    data_base_url,
    trading_base_url,
)

__all__ = ["LiveEndpointRefused", "create_alpaca_clients"]


def create_alpaca_clients(
    api_key: str,
    secret_key: str,
    is_paper: bool = True,
    live_opt_in: bool = False,
) -> tuple[TradingClient, OptionHistoricalDataClient, StockHistoricalDataClient]:
    """Construct the three Alpaca SDK clients from provided credentials.

    Args:
        api_key: Alpaca API key.
        secret_key: Alpaca secret key.
        is_paper: Whether to use the paper trading environment.
        live_opt_in: Required to construct a live trading client.

    Returns:
        Tuple of (TradingClient, OptionHistoricalDataClient, StockHistoricalDataClient).
    """
    if not is_paper and not (live_opt_in or LIVE_TRADING_OPT_IN):
        raise LiveEndpointRefused(
            "live Alpaca trading requires an explicit per-account opt-in"
        )

    trade_url = trading_base_url(paper=is_paper)
    data_url = data_base_url()

    trade_client = TradingClient(
        api_key=api_key,
        secret_key=secret_key,
        paper=is_paper,
        url_override=trade_url,
    )
    option_client = OptionHistoricalDataClient(
        api_key=api_key,
        secret_key=secret_key,
        url_override=data_url,
    )
    stock_client = StockHistoricalDataClient(
        api_key=api_key,
        secret_key=secret_key,
        url_override=data_url,
    )
    return trade_client, option_client, stock_client
