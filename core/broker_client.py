"""Read-only Alpaca facade for market data, positions, and screening.

Order placement and liquidation are intentionally absent. Those paths must
go through ``core.order_gateway.OrderGateway``.
Live clients require the same explicit opt-in as the order adapter.
"""

from alpaca.data.historical.option import OptionHistoricalDataClient
from alpaca.data.historical.stock import StockHistoricalDataClient
from alpaca.trading.client import TradingClient

from core.broker.alpaca import LiveTradingDisabled
from core.user_agent_mixin import UserAgentMixin


class TradingClientSigned(UserAgentMixin, TradingClient):
    pass


class StockHistoricalDataClientSigned(UserAgentMixin, StockHistoricalDataClient):
    pass


class OptionHistoricalDataClientSigned(UserAgentMixin, OptionHistoricalDataClient):
    pass


class BrokerClient:
    """Read-only broker facade. Paper mode is the default."""

    def __init__(self, api_key, secret_key, paper=True, live_opt_in=False):
        if not paper and not live_opt_in:
            raise LiveTradingDisabled(
                "Live Alpaca trading requires an explicit per-account opt-in."
            )
        self.paper = paper
        self.live_opt_in = live_opt_in
        self.trade_client = TradingClientSigned(
            api_key=api_key, secret_key=secret_key, paper=paper
        )
        self.stock_client = StockHistoricalDataClientSigned(
            api_key=api_key, secret_key=secret_key
        )
        self.option_client = OptionHistoricalDataClientSigned(
            api_key=api_key, secret_key=secret_key
        )

    def get_positions(self):
        return self.trade_client.get_all_positions()
