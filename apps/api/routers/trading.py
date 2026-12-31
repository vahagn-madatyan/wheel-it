"""Hosted order, approval, kill-switch, and wheel endpoints."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from apps.api.services.auth import get_current_user
from apps.api.services.database import get_db
from apps.api.services.key_retrieval import retrieve_alpaca_keys
from apps.api.services.earnings import lookup_earnings_date
from apps.api.services.trading import (
    MissingRiskInput,
    broker_context,
    contracts_on_symbol,
    fake_assignment_allowed,
    fetch_option_quote,
    intent_idempotency_key_from_payload,
    load_gateway,
    parse_contract,
    persist_gateway,
    simulate_assignment,
)
from core.approval import ApprovalError
from core.broker.endpoints import LiveEndpointRefused
from core.order_gateway import OrderGatewayError
from core.risk_engine import OrderIntent

router = APIRouter(prefix="/api", tags=["trading"])


class OrderRequestBody(BaseModel):
    symbol: str
    underlying: str
    intent_type: str = Field(..., description="sell_put, sell_call, or liquidate")
    qty: int = 1
    strike: Optional[float] = None
    delta: Optional[float] = None
    paper: bool = True
    live_opt_in: bool = False
    idempotency_key: Optional[str] = None


class KillSwitchBody(BaseModel):
    tripped: bool = True
    reason: str = "account kill switch"


class AssignmentBody(BaseModel):
    underlying: str


def _serialize_entry(row) -> dict:
    return {
        "client_order_id": row["client_order_id"],
        "symbol": row["symbol"],
        "intent_type": row["intent_type"],
        "qty": row["qty"],
        "notional": float(row["notional"]),
        "status": row["status"],
        "approval_id": str(row["approval_id"]) if row["approval_id"] else None,
        "broker_order_id": row["broker_order_id"],
        "reject_reasons": row["reject_reasons"],
    }


@router.post("/orders")
async def request_order(
    body: OrderRequestBody,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    if not body.paper or body.live_opt_in:
        if not body.paper and not body.live_opt_in:
            raise HTTPException(
                status_code=403,
                detail="live-mode order refused without explicit opt-in",
            )
        if not body.paper:
            raise HTTPException(
                status_code=403,
                detail="live trading is disabled for the paper beta",
            )

    try:
        api_key, secret_key, positions, context, account_id, option_client, stock_client = await broker_context(
            db, user_id
        )
    except LiveEndpointRefused as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except MissingRiskInput as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    context.contracts_on_symbol = contracts_on_symbol(positions, body.underlying)
    side = "sell" if body.intent_type != "liquidate" else "close"
    strike = None
    expiry = ""
    delta = None
    quote_timestamp = None
    try:
        if body.intent_type != "liquidate":
            underlying, _right, strike, expiry = parse_contract(body.symbol)
            if underlying != body.underlying:
                raise MissingRiskInput("symbol underlying does not match request")
            delta, quote_timestamp = fetch_option_quote(option_client, body.symbol)
        else:
            try:
                _underlying, _right, strike, expiry = parse_contract(body.symbol)
                delta, quote_timestamp = fetch_option_quote(option_client, body.symbol)
            except ValueError:
                from alpaca.data.requests import StockLatestTradeRequest

                trades = stock_client.get_stock_latest_trade(
                    StockLatestTradeRequest(symbol_or_symbols=[body.symbol])
                )
                trade = trades.get(body.symbol) if trades else None
                quote_timestamp = getattr(trade, "timestamp", None) if trade else None
                if quote_timestamp is None:
                    raise MissingRiskInput("quote timestamp is missing; fail closed")
                if quote_timestamp.tzinfo is None:
                    quote_timestamp = quote_timestamp.replace(tzinfo=timezone.utc)
    except (MissingRiskInput, ValueError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    context.now = datetime.now(timezone.utc)
    notional = 100.0 * float(strike) * body.qty if strike is not None else 0.0
    earnings_date = await lookup_earnings_date(user_id, body.underlying, db)
    intent_payload = {
        "user_id": user_id,
        "account_id": account_id,
        "symbol": body.symbol,
        "underlying": body.underlying,
        "side": side,
        "qty": body.qty,
        "intent_type": body.intent_type,
        "strike": strike,
        "expiry": expiry,
    }
    intent = OrderIntent(
        user_id=user_id,
        account_id=account_id,
        symbol=body.symbol,
        underlying=body.underlying,
        side=side,
        qty=body.qty,
        intent_type=body.intent_type,
        notional=notional,
        idempotency_key=intent_idempotency_key_from_payload(intent_payload),
        strike=strike,
        delta=delta,
        quote_timestamp=quote_timestamp,
        earnings_date=earnings_date,
        paper=True,
        live_opt_in=False,
    )
    gateway = await load_gateway(db, user_id, api_key, secret_key)
    try:
        result = gateway.request_order(intent, context)
    except OrderGatewayError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    await persist_gateway(db, user_id, gateway, intent)
    return {
        "status": result.status,
        "client_order_id": result.client_order_id,
        "approval_id": result.approval_id,
        "reasons": result.reasons,
        "broker_order_id": None,
    }


@router.get("/orders")
async def list_orders(
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    rows = await db.fetch(
        """
        SELECT client_order_id, symbol, intent_type, qty, notional, status,
               approval_id, broker_order_id, reject_reasons
        FROM order_ledger WHERE user_id = $1
        ORDER BY created_at DESC
        """,
        uuid.UUID(user_id),
    )
    return {"orders": [_serialize_entry(r) for r in rows]}


@router.get("/approvals")
async def list_approvals(
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    rows = await db.fetch(
        """
        SELECT a.approval_id, a.account_id, a.client_order_id, a.status,
               a.created_at, a.expires_at, l.symbol, l.intent_type
        FROM order_approvals a
        LEFT JOIN order_ledger l
          ON l.user_id = a.user_id AND l.client_order_id = a.client_order_id
        WHERE a.user_id = $1
        ORDER BY a.created_at DESC
        """,
        uuid.UUID(user_id),
    )
    return {
        "approvals": [
            {
                "approval_id": str(r["approval_id"]),
                "client_order_id": r["client_order_id"],
                "status": r["status"],
                "symbol": r["symbol"],
                "intent_type": r["intent_type"],
                "expires_at": r["expires_at"].isoformat(),
            }
            for r in rows
        ]
    }


@router.post("/approvals/{approval_id}/approve")
async def approve_order(
    approval_id: str,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    api_key, secret_key, _ = await retrieve_alpaca_keys(user_id, db)
    gateway = await load_gateway(db, user_id, api_key, secret_key)
    try:
        approval = gateway.approvals.approve(approval_id, user_id=user_id)
    except ApprovalError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    entry = gateway.ledger.get(user_id, approval.client_order_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="ledger entry missing")
    gateway.ledger.mark_status(user_id, approval.client_order_id, "approved")
    await persist_gateway(db, user_id, gateway)
    return {
        "status": "approved",
        "approval_id": approval_id,
        "client_order_id": approval.client_order_id,
        "submitted": False,
    }


@router.post("/approvals/{approval_id}/reject")
async def reject_order(
    approval_id: str,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    api_key, secret_key, _ = await retrieve_alpaca_keys(user_id, db)
    gateway = await load_gateway(db, user_id, api_key, secret_key)
    try:
        approval = gateway.approvals.reject(approval_id, user_id=user_id)
    except ApprovalError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    gateway.ledger.mark_status(user_id, approval.client_order_id, "rejected")
    await persist_gateway(db, user_id, gateway)
    return {"status": "rejected", "approval_id": approval_id}


@router.get("/kill-switch")
async def get_kill_switch(
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    rows = await db.fetch(
        """
        SELECT account_id, kill_switch
        FROM account_settings
        WHERE user_id = $1
        ORDER BY account_id
        """,
        uuid.UUID(user_id),
    )
    tripped = any(bool(row["kill_switch"]) for row in rows)
    return {
        "tripped": tripped,
        "accounts": [
            {"account_id": row["account_id"], "tripped": bool(row["kill_switch"])}
            for row in rows
        ],
    }


@router.post("/kill-switch")
async def set_kill_switch(
    body: KillSwitchBody,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    _, _, _, _, account_id, _, _ = await broker_context(db, user_id)
    await db.execute(
        """
        INSERT INTO account_settings (user_id, account_id, kill_switch)
        VALUES ($1, $2, $3)
        ON CONFLICT (user_id, account_id) DO UPDATE SET
            kill_switch = EXCLUDED.kill_switch,
            updated_at = now()
        """,
        uuid.UUID(user_id),
        account_id,
        body.tripped,
    )
    return {"tripped": body.tripped, "reason": body.reason}


@router.post("/wheel/simulate-assignment")
async def assignment(
    body: AssignmentBody,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    if not fake_assignment_allowed():
        raise HTTPException(
            status_code=400,
            detail="assignment simulation is only available against the local paper fake",
        )
    api_key, secret_key, _ = await retrieve_alpaca_keys(user_id, db)
    try:
        result = await simulate_assignment(api_key, secret_key, body.underlying)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return result


@router.get("/trading/capabilities")
async def capabilities():
    return {
        "paper_default": True,
        "fake_assignment": fake_assignment_allowed(),
        "live_opt_in_required": True,
    }
