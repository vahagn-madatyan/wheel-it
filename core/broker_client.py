"""Read-only Alpaca facade for market data, positions, and screening.

Order placement and liquidation are intentionally absent. Those paths must
go through ``core.order_gateway.OrderGateway``.
"""

from alpaca.data.historical.option import OptionHistoricalDataClient
from alpaca.data.historical.stock import StockHistoricalDataClient
from alpaca.trading.client import TradingClient

from core.user_agent_mixin import UserAgentMixin


class TradingClientSigned(UserAgentMixin, TradingClient):
    pass


class StockHistoricalDataClientSigned(UserAgentMixin, StockHistoricalDataClient):
    pass


class OptionHistoricalDataClientSigned(UserAgentMixin, OptionHistoricalDataClient):
    pass


class BrokerClient:
    """Read-only broker facade. Paper mode is the default."""

    def __init__(self, api_key, secret_key, paper=True):
        self.paper = paper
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
