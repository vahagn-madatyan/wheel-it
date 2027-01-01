"""Broker adapter package.

Order placement must go through ``core.order_gateway.OrderGateway``.
Adapters implement the broker interface; they are not a public order API.
"""

from core.broker.base import BrokerAdapter, BrokerOrder, BrokerPosition
from core.broker.fake import FakeBrokerAdapter

__all__ = [
    "BrokerAdapter",
    "BrokerOrder",
    "BrokerPosition",
    "FakeBrokerAdapter",
]
