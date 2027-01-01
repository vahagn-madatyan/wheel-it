"""In-memory broker used by tests and local paper simulation.

Never talks to a real brokerage. Records every submit so tests can prove
retries do not double-submit.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from core.broker.base import BrokerOrder, BrokerPosition, SubmitOrderRequest


class FakeBrokerAdapter:
    def __init__(self, paper: bool = True) -> None:
        self._paper = paper
        self.submitted: list[SubmitOrderRequest] = []
        self.closed: list[tuple[str, str]] = []
        self._orders: dict[str, BrokerOrder] = {}
        self._positions: list[BrokerPosition] = []
        self.submit_calls = 0
        self.close_calls = 0

    @property
    def paper(self) -> bool:
        return self._paper

    def set_positions(self, positions: list[BrokerPosition]) -> None:
        self._positions = [
            BrokerPosition(
                symbol=pos.symbol,
                qty=f"{float(pos.qty):.1f}",
                asset_class=pos.asset_class,
                avg_entry_price=pos.avg_entry_price,
            )
            for pos in positions
        ]

    def submit_order(self, request: SubmitOrderRequest) -> BrokerOrder:
        existing = self._orders.get(request.client_order_id)
        if existing is not None:
            return existing
        self.submit_calls += 1
        self.submitted.append(request)
        order = BrokerOrder(
            client_order_id=request.client_order_id,
            broker_order_id=f"fake-{self.submit_calls}",
            symbol=request.symbol,
            qty=request.qty,
            side=request.side,
            status="accepted",
            submitted_at=datetime.now(timezone.utc),
        )
        self._orders[request.client_order_id] = order
        return order

    def close_position(self, symbol: str, client_order_id: str) -> BrokerOrder:
        existing = self._orders.get(client_order_id)
        if existing is not None:
            return existing
        self.close_calls += 1
        self.closed.append((symbol, client_order_id))
        order = BrokerOrder(
            client_order_id=client_order_id,
            broker_order_id=f"fake-close-{self.close_calls}",
            symbol=symbol,
            qty=0,
            side="close",
            status="accepted",
            submitted_at=datetime.now(timezone.utc),
        )
        self._orders[client_order_id] = order
        self._positions = [p for p in self._positions if p.symbol != symbol]
        return order

    def get_positions(self) -> list[BrokerPosition]:
        return list(self._positions)

    def get_order_by_client_id(self, client_order_id: str) -> Optional[BrokerOrder]:
        return self._orders.get(client_order_id)

    def get_open_orders(self) -> list[BrokerOrder]:
        terminal = {"filled", "canceled", "cancelled", "rejected", "expired", "failed"}
        return [
            order
            for order in self._orders.values()
            if str(order.status).lower() not in terminal
        ]

    def seed_open_order(self, order: BrokerOrder) -> None:
        """Insert a working broker order that is missing from the ledger."""
        self._orders[order.client_order_id] = order
