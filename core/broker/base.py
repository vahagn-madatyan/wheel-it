"""Broker adapter interface.

Alpaca is the first implementation. Additional brokers should implement
``BrokerAdapter`` without changing the order gateway.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional, Protocol, runtime_checkable


@dataclass(frozen=True)
class BrokerOrder:
    client_order_id: str
    broker_order_id: str
    symbol: str
    qty: float
    side: str
    status: str
    submitted_at: datetime


@dataclass(frozen=True)
class BrokerPosition:
    symbol: str
    qty: str
    asset_class: str
    avg_entry_price: float = 0.0


@dataclass
class SubmitOrderRequest:
    symbol: str
    qty: float
    side: str
    client_order_id: str
    order_type: str = "market"
    time_in_force: str = "day"
    extra: dict = field(default_factory=dict)


@runtime_checkable
class BrokerAdapter(Protocol):
    """Minimal broker surface used by the order gateway."""

    @property
    def paper(self) -> bool:
        """True when this adapter is bound to a paper account."""

    def submit_order(self, request: SubmitOrderRequest) -> BrokerOrder:
        """Submit a new order. Must honor ``client_order_id`` idempotency."""

    def close_position(self, symbol: str, client_order_id: str) -> BrokerOrder:
        """Close an existing position."""

    def get_positions(self) -> list[BrokerPosition]:
        """Return current positions."""

    def get_order_by_client_id(self, client_order_id: str) -> Optional[BrokerOrder]:
        """Look up a previously submitted order by client id, if the broker supports it."""

    def get_open_orders(self) -> list[BrokerOrder]:
        """Return broker orders that are still working or otherwise non-terminal."""
