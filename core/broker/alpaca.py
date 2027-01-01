"""Alpaca broker adapter.

This is the only production module allowed to call Alpaca order APIs
(``submit_order``).
Live trading requires an explicit per-account opt-in; paper is the default.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from alpaca.trading.client import TradingClient
from alpaca.trading.enums import OrderSide, TimeInForce
from alpaca.trading.requests import LimitOrderRequest

from core.broker.base import BrokerOrder, BrokerPosition, SubmitOrderRequest
from core.broker.endpoints import assert_not_live_url, trading_base_url
from core.user_agent_mixin import UserAgentMixin


class LiveTradingDisabled(RuntimeError):
    """Raised when a live Alpaca client is requested without opt-in."""


class UnknownOrderSide(ValueError):
    """Raised when an order side is not exactly buy or sell."""


class UnknownOrderType(ValueError):
    """Raised when an order is not a limit order."""


class UnknownPositionEffect(ValueError):
    """Raised when a position effect is not open or close."""


ALLOWED_SIDES = frozenset({"buy", "sell"})
ALLOWED_POSITION_EFFECTS = frozenset({"open", "close"})


def broker_filled_at(order) -> Optional[datetime]:
    raw = getattr(order, "filled_at", None)
    if raw in (None, ""):
        return None
    if isinstance(raw, datetime):
        if raw.tzinfo is None:
            return raw.replace(tzinfo=timezone.utc)
        return raw.astimezone(timezone.utc)
    parsed = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _alpaca_side(side: str) -> OrderSide:
    normalized = side.lower()
    if normalized == "sell":
        return OrderSide.SELL
    if normalized == "buy":
        return OrderSide.BUY
    raise UnknownOrderSide(f"unknown order side: {side}")


class TradingClientSigned(UserAgentMixin, TradingClient):
    pass


class AlpacaBrokerAdapter:
    """Order-capable Alpaca adapter. Paper by default."""

    def __init__(
        self,
        api_key: str,
        secret_key: str,
        *,
        paper: bool = True,
        live_opt_in: bool = False,
        trade_client: Optional[TradingClient] = None,
        url_override: Optional[str] = None,
    ) -> None:
        if not paper and not live_opt_in:
            raise LiveTradingDisabled(
                "Live Alpaca trading requires an explicit per-account opt-in."
            )
        self._paper = paper
        self._live_opt_in = live_opt_in
        if trade_client is not None:
            self._trade_client = trade_client
        else:
            override = url_override or trading_base_url(paper=paper)
            if override:
                assert_not_live_url(override)
            self._trade_client = TradingClientSigned(
                api_key=api_key,
                secret_key=secret_key,
                paper=paper,
                url_override=override,
            )

    @property
    def paper(self) -> bool:
        return self._paper

    def submit_order(self, request: SubmitOrderRequest) -> BrokerOrder:
        if str(request.order_type).lower() != "limit":
            raise UnknownOrderType(f"only limit orders are allowed, got {request.order_type!r}")
        if request.limit_price is None or float(request.limit_price) <= 0:
            raise UnknownOrderType("limit price is missing; fail closed")
        if str(request.side).lower() not in ALLOWED_SIDES:
            raise UnknownOrderSide(f"unknown order side: {request.side}")
        if str(request.position_effect).lower() not in ALLOWED_POSITION_EFFECTS:
            raise UnknownPositionEffect(
                f"unknown position effect: {request.position_effect}"
            )
        side = _alpaca_side(request.side)
        req = LimitOrderRequest(
            symbol=request.symbol,
            qty=request.qty,
            side=side,
            time_in_force=TimeInForce.DAY,
            client_order_id=request.client_order_id,
            limit_price=float(request.limit_price),
        )
        submitted = self._trade_client.submit_order(req)
        return BrokerOrder(
            client_order_id=request.client_order_id,
            broker_order_id=str(getattr(submitted, "id", "")),
            symbol=request.symbol,
            qty=float(request.qty),
            side=request.side,
            status=str(getattr(submitted, "status", "submitted")),
            submitted_at=datetime.now(timezone.utc),
            filled_at=broker_filled_at(submitted),
        )

    def get_positions(self) -> list[BrokerPosition]:
        positions = []
        for pos in self._trade_client.get_all_positions():
            positions.append(
                BrokerPosition(
                    symbol=str(getattr(pos, "symbol", "")),
                    qty=str(getattr(pos, "qty", "0") or "0"),
                    asset_class=str(getattr(pos, "asset_class", "")),
                    avg_entry_price=float(getattr(pos, "avg_entry_price", 0) or 0),
                )
            )
        return positions

    def get_open_orders(self) -> list[BrokerOrder]:
        from alpaca.trading.enums import QueryOrderStatus
        from alpaca.trading.requests import GetOrdersRequest

        orders = self._trade_client.get_orders(
            filter=GetOrdersRequest(status=QueryOrderStatus.OPEN)
        )
        result = []
        for order in orders or []:
            result.append(
                BrokerOrder(
                    client_order_id=str(getattr(order, "client_order_id", "") or ""),
                    broker_order_id=str(getattr(order, "id", "")),
                    symbol=str(getattr(order, "symbol", "")),
                    qty=float(getattr(order, "qty", 0) or 0),
                    side=str(getattr(order, "side", "")),
                    status=str(getattr(order, "status", "")),
                    submitted_at=datetime.now(timezone.utc),
                    filled_at=broker_filled_at(order),
                )
            )
        return result

    def get_order_by_client_id(self, client_order_id: str) -> Optional[BrokerOrder]:
        try:
            order = self._trade_client.get_order_by_client_id(client_order_id)
        except Exception:
            return None
        if order is None:
            return None
        return BrokerOrder(
            client_order_id=client_order_id,
            broker_order_id=str(getattr(order, "id", "")),
            symbol=str(getattr(order, "symbol", "")),
            qty=float(getattr(order, "qty", 0) or 0),
            side=str(getattr(order, "side", "")),
            status=str(getattr(order, "status", "")),
            submitted_at=datetime.now(timezone.utc),
            filled_at=broker_filled_at(order),
        )
