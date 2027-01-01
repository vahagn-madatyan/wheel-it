"""Deterministic Alpaca paper fake.

Serves the trading and market-data routes the SDK uses. Accounts are isolated
by API key. Live hosts are never contacted. Admin routes exist only so the
verification skill can simulate assignment.
"""

from __future__ import annotations

import os
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from core.broker.endpoints import assert_not_live_url

assert_not_live_url(os.environ.get("ALPACA_TRADING_BASE_URL"))
assert_not_live_url(os.environ.get("ALPACA_BASE_URL"))

app = FastAPI(title="wheel-it Alpaca paper fake")

# symbol -> last trade price
PRICES = {"WHEEL": 50.0, "OTHER": 40.0, "AAPL": 50.0}
QUOTE_OVERRIDES: dict[str, dict[str, Any]] = {}
HOLD_FILLS = False


def _occ(underlying: str, exp: date, right: str, strike: float) -> str:
    return f"{underlying}{exp.strftime('%y%m%d')}{right}{int(strike * 1000):08d}"


def _expiry() -> date:
    return date.today() + timedelta(days=30)


def _contracts() -> list[dict[str, Any]]:
    exp = _expiry()
    rows = []
    specs = [
        ("WHEEL", "P", 45.0, -0.20),
        ("WHEEL", "C", 55.0, 0.20),
        ("OTHER", "P", 35.0, -0.20),
        ("OTHER", "C", 45.0, 0.20),
        ("AAPL", "P", 45.0, -0.20),
        ("AAPL", "C", 55.0, 0.20),
    ]
    for underlying, right, strike, _delta in specs:
        symbol = _occ(underlying, exp, right, strike)
        rows.append(
            {
                "id": str(uuid.uuid5(uuid.NAMESPACE_DNS, symbol)),
                "symbol": symbol,
                "name": symbol,
                "status": "active",
                "tradable": True,
                "expiration_date": exp.isoformat(),
                "root_symbol": underlying,
                "underlying_symbol": underlying,
                "underlying_asset_id": str(uuid.uuid5(uuid.NAMESPACE_DNS, underlying)),
                "type": "put" if right == "P" else "call",
                "style": "american",
                "strike_price": str(strike),
                "size": "100",
                "open_interest": "1500",
                "multiplier": "100",
            }
        )
    return rows


CONTRACTS = _contracts()
CONTRACT_BY_SYMBOL = {c["symbol"]: c for c in CONTRACTS}


class AccountState:
    def __init__(self, key_id: str) -> None:
        self.key_id = key_id
        self.account_id = str(uuid.uuid5(uuid.NAMESPACE_DNS, key_id))
        self.cash = 100_000.0
        self.positions: dict[str, dict[str, Any]] = {}
        self.orders: dict[str, dict[str, Any]] = {}
        self.orders_by_client: dict[str, str] = {}


ACCOUNTS: dict[str, AccountState] = {}


def _creds(
    apca_api_key_id: Optional[str],
    apca_api_secret_key: Optional[str],
) -> AccountState:
    if not apca_api_key_id or not apca_api_secret_key:
        raise HTTPException(status_code=401, detail="missing alpaca credentials")
    state = ACCOUNTS.get(apca_api_key_id)
    if state is None:
        state = AccountState(apca_api_key_id)
        ACCOUNTS[apca_api_key_id] = state
    return state


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _order_payload(
    *,
    order_id: str,
    client_order_id: str,
    symbol: str,
    qty: float,
    side: str,
    status: str = "filled",
    limit_price: Optional[float] = None,
) -> dict[str, Any]:
    now = _now()
    return {
        "id": order_id,
        "client_order_id": client_order_id,
        "created_at": now,
        "updated_at": now,
        "submitted_at": now,
        "filled_at": now,
        "symbol": symbol,
        "qty": str(qty),
        "filled_qty": str(qty),
        "side": side,
        "type": "limit",
        "order_type": "limit",
        "order_class": "simple",
        "time_in_force": "day",
        "status": status,
        "limit_price": None if limit_price is None else str(limit_price),
        "extended_hours": False,
        "asset_class": "us_option" if len(symbol) > 10 else "us_equity",
    }


def _position_payload(pos: dict[str, Any]) -> dict[str, Any]:
    return {
        "asset_id": pos["asset_id"],
        "symbol": pos["symbol"],
        "exchange": "NASDAQ",
        "asset_class": pos["asset_class"],
        "avg_entry_price": str(pos["avg_entry_price"]),
        "qty": f"{float(pos['qty']):.1f}",
        "side": pos["side"],
        "cost_basis": str(pos["cost_basis"]),
        "market_value": str(pos["market_value"]),
        "current_price": str(pos["avg_entry_price"]),
    }


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "mode": "paper-fake"}


@app.get("/v2/account")
async def get_account(
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> dict[str, Any]:
    state = _creds(apca_api_key_id, apca_api_secret_key)
    return {
        "id": state.account_id,
        "account_number": state.key_id[-8:],
        "status": "ACTIVE",
        "buying_power": str(state.cash),
        "cash": str(state.cash),
        "portfolio_value": str(state.cash),
        "equity": str(state.cash),
        "last_equity": str(state.cash),
        "currency": "USD",
    }


@app.get("/v2/positions")
async def list_positions(
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> list[dict[str, Any]]:
    state = _creds(apca_api_key_id, apca_api_secret_key)
    return [_position_payload(p) for p in state.positions.values()]


@app.get("/v2/options/contracts")
async def option_contracts(
    request: Request,
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> dict[str, Any]:
    _creds(apca_api_key_id, apca_api_secret_key)
    underlyings = request.query_params.get("underlying_symbols", "")
    wanted = {s.strip().upper() for s in underlyings.split(",") if s.strip()}
    right = request.query_params.get("type")
    rows = []
    for contract in CONTRACTS:
        if wanted and contract["underlying_symbol"] not in wanted:
            continue
        if right and contract["type"] != right:
            continue
        rows.append(contract)
    return {"option_contracts": rows, "next_page_token": None}


@app.post("/v2/orders")
async def submit_order(
    body: dict[str, Any],
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> dict[str, Any]:
    state = _creds(apca_api_key_id, apca_api_secret_key)
    client_order_id = str(body.get("client_order_id") or uuid.uuid4())
    existing_id = state.orders_by_client.get(client_order_id)
    if existing_id:
        return state.orders[existing_id]
    symbol = str(body["symbol"])
    qty = float(body.get("qty") or 1)
    side = str(body.get("side") or "sell")
    order_type = str(body.get("type") or body.get("order_type") or "")
    if order_type.lower() != "limit":
        raise HTTPException(status_code=422, detail="only limit orders are allowed")
    if body.get("limit_price") in (None, ""):
        raise HTTPException(status_code=422, detail="limit price is missing")
    if side.lower() not in {"buy", "sell"}:
        raise HTTPException(status_code=422, detail="side must be buy or sell")
    order_id = str(uuid.uuid4())
    payload = _order_payload(
        order_id=order_id,
        client_order_id=client_order_id,
        symbol=symbol,
        qty=qty,
        side=side,
        status="accepted" if HOLD_FILLS else "filled",
        limit_price=float(body["limit_price"]),
    )
    if HOLD_FILLS:
        payload["filled_qty"] = "0"
        payload["filled_at"] = None
    state.orders[order_id] = payload
    state.orders_by_client[client_order_id] = order_id
    if HOLD_FILLS:
        return payload

    held = state.positions.get(symbol)
    held_qty = float(held["qty"]) if held else 0.0
    closing = (side == "buy" and held_qty < 0) or (side == "sell" and held_qty > 0)
    if closing:
        remaining = held_qty + (qty if side == "buy" else -qty)
        if abs(remaining) < 1e-9:
            state.positions.pop(symbol, None)
        else:
            held["qty"] = remaining
            held["side"] = "short" if remaining < 0 else "long"
        return payload

    contract = CONTRACT_BY_SYMBOL.get(symbol)
    if contract:
        signed_qty = -abs(qty) if side == "sell" else abs(qty)
        state.positions[symbol] = {
            "asset_id": contract["id"],
            "symbol": symbol,
            "asset_class": "us_option",
            "avg_entry_price": 1.25,
            "qty": signed_qty,
            "side": "short" if signed_qty < 0 else "long",
            "cost_basis": 125.0,
            "market_value": -125.0 if signed_qty < 0 else 125.0,
        }
    else:
        signed_qty = abs(qty) if side == "buy" else -abs(qty)
        price = PRICES.get(symbol, 50.0)
        state.positions[symbol] = {
            "asset_id": str(uuid.uuid5(uuid.NAMESPACE_DNS, symbol)),
            "symbol": symbol,
            "asset_class": "us_equity",
            "avg_entry_price": price,
            "qty": signed_qty,
            "side": "long" if signed_qty > 0 else "short",
            "cost_basis": abs(signed_qty) * price,
            "market_value": signed_qty * price,
        }
    return payload


@app.get("/v2/orders:by_client_order_id")
async def order_by_client_id(
    client_order_id: str = Query(...),
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> dict[str, Any]:
    state = _creds(apca_api_key_id, apca_api_secret_key)
    order_id = state.orders_by_client.get(client_order_id)
    if not order_id:
        raise HTTPException(status_code=404, detail="order not found")
    return state.orders[order_id]


@app.get("/v2/orders")
async def list_orders(
    status: Optional[str] = Query(default=None),
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> list[dict[str, Any]]:
    state = _creds(apca_api_key_id, apca_api_secret_key)
    orders = list(state.orders.values())
    if status == "open":
        terminal = {"filled", "canceled", "cancelled", "rejected", "expired", "failed"}
        orders = [order for order in orders if str(order.get("status", "")).lower() not in terminal]
    return orders


@app.get("/v2/stocks/trades/latest")
async def latest_trades(symbols: str = Query(...)) -> dict[str, Any]:
    trades = {}
    for symbol in [s.strip().upper() for s in symbols.split(",") if s.strip()]:
        price = PRICES.get(symbol)
        if price is None:
            continue
        trades[symbol] = {
            "t": _now(),
            "p": price,
            "s": 100,
            "x": "V",
            "i": 1,
            "c": ["@"],
            "z": "C",
        }
    return {"trades": trades}


@app.get("/v1beta1/options/snapshots")
async def option_snapshots(symbols: str = Query(...)) -> dict[str, Any]:
    snapshots = {}
    for symbol in [s.strip() for s in symbols.split(",") if s.strip()]:
        contract = CONTRACT_BY_SYMBOL.get(symbol)
        if contract is None:
            continue
        override = QUOTE_OVERRIDES.get(symbol, {})
        delta = override.get(
            "delta", -0.20 if contract["type"] == "put" else 0.20
        )
        snapshots[symbol] = {
            "latestQuote": {
                "t": override.get("timestamp") or _now(),
                "bp": override.get("bid", 1.20),
                "bs": 10,
                "ap": override.get("ask", 1.30),
                "as": 10,
            },
            "latestTrade": {
                "t": override.get("timestamp") or _now(),
                "p": override.get("last", 1.25),
                "s": 1,
            },
            "greeks": {
                "delta": delta,
                "gamma": 0.01,
                "rho": 0.01,
                "theta": -0.02,
                "vega": 0.10,
            },
        }
    return {"snapshots": snapshots, "next_page_token": None}


@app.post("/admin/hold-fills")
async def admin_hold_fills(body: dict[str, Any]) -> dict[str, Any]:
    """Leave new orders working and unfilled until explicitly filled."""
    global HOLD_FILLS
    HOLD_FILLS = bool(body.get("hold", True))
    return {"status": "ok", "hold_fills": HOLD_FILLS}


@app.post("/admin/quote")
async def admin_quote(body: dict[str, Any]) -> dict[str, Any]:
    """Override quote, greeks, or timestamp for one option symbol."""
    symbol = str(body.get("symbol") or "")
    if not symbol:
        raise HTTPException(status_code=400, detail="symbol is required")
    QUOTE_OVERRIDES[symbol] = {
        key: body[key]
        for key in ("delta", "bid", "ask", "last", "timestamp")
        if key in body
    }
    return {"status": "ok", "symbol": symbol, "quote": QUOTE_OVERRIDES[symbol]}


@app.post("/admin/assign")
async def admin_assign(
    body: dict[str, Any],
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> dict[str, Any]:
    """Turn a short put into 100 long shares at the strike."""
    state = _creds(apca_api_key_id, apca_api_secret_key)
    underlying = str(body.get("underlying", "WHEEL")).upper()
    short_puts = [
        p
        for p in state.positions.values()
        if p["asset_class"] == "us_option"
        and p["symbol"].startswith(underlying)
        and "P" in p["symbol"][-9:]
        and float(p["qty"]) < 0
    ]
    if not short_puts:
        raise HTTPException(status_code=400, detail="no short put to assign")
    put = short_puts[0]
    contract = CONTRACT_BY_SYMBOL[put["symbol"]]
    strike = float(contract["strike_price"])
    state.positions.pop(put["symbol"], None)
    state.positions[underlying] = {
        "asset_id": str(uuid.uuid5(uuid.NAMESPACE_DNS, underlying)),
        "symbol": underlying,
        "asset_class": "us_equity",
        "avg_entry_price": strike,
        "qty": 100,
        "side": "long",
        "cost_basis": 100 * strike,
        "market_value": 100 * strike,
    }
    return {"status": "assigned", "underlying": underlying, "qty": 100, "price": strike}


@app.get("/admin/orders")
async def admin_orders(
    apca_api_key_id: Optional[str] = Header(default=None, alias="APCA-API-KEY-ID"),
    apca_api_secret_key: Optional[str] = Header(default=None, alias="APCA-API-SECRET-KEY"),
) -> dict[str, Any]:
    state = _creds(apca_api_key_id, apca_api_secret_key)
    return {"orders": list(state.orders.values()), "positions": list(state.positions.values())}


@app.exception_handler(Exception)
async def _unhandled(_, exc: Exception) -> JSONResponse:
    return JSONResponse({"message": str(exc)}, status_code=500)
