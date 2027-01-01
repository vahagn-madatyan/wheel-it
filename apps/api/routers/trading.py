"""Hosted order, approval, kill-switch, and wheel endpoints."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from apps.api.services.auth import get_current_user
from apps.api.services.clients import create_alpaca_clients
from apps.api.services.database import get_db
from apps.api.services.earnings import lookup_earnings_date
from apps.api.services.key_retrieval import retrieve_alpaca_keys
from apps.api.services.proposals import (
    CLOSE_INTENTS,
    ProposalError,
    build_close_proposal,
    proposal_to_dict,
)
from apps.api.services.profiles import ensure_profile
from apps.api.services.trading import (
    MissingRiskInput,
    account_budget,
    broker_context,
    apply_reserved_exposure,
    fake_assignment_allowed,
    user_trading_lock,
    fetch_option_quote_details,
    fetch_stock_quote,
    intent_idempotency_key_from_payload,
    load_gateway,
    parse_contract,
    LedgerConflict,
    persist_gateway,
    simulate_assignment,
)
from core.approval import ApprovalError
from core.broker.endpoints import LiveEndpointRefused
from core.order_gateway import OrderGatewayError
from config.risk import DEFAULT_RISK_CONFIG
from core.risk_engine import OrderIntent

router = APIRouter(prefix="/api", tags=["trading"])


class OrderRequestBody(BaseModel):
    """Client may only name a server-built proposal."""

    model_config = ConfigDict(extra="forbid")

    proposal_id: str = Field(..., min_length=1)


class ClosePositionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str = Field(..., min_length=1)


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
        "limit_price": _payload_limit(row),
    }


def _payload_limit(row):
    payload = row["intent_payload"] if "intent_payload" in row.keys() else None
    if isinstance(payload, str):
        import json

        payload = json.loads(payload)
    if isinstance(payload, dict):
        return payload.get("limit_price")
    return None


def _proposal_store(request: Request):
    return request.app.state.proposal_store


async def _queue_proposal(request: Request, user_id: str, db, proposal) -> dict:
    try:
        api_key, secret_key, positions, context, account_id, option_client, stock_client = (
            await broker_context(db, user_id)
        )
    except LiveEndpointRefused as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except MissingRiskInput as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    intent_type = proposal.intent_type
    symbol = proposal.symbol
    underlying = proposal.underlying
    qty = proposal.qty
    side = proposal.side
    strike = proposal.strike
    expiry = proposal.expiry
    delta = None
    quote_timestamp = None
    limit_price = proposal.limit_price

    try:
        if intent_type in {"sell_put", "sell_call"}:
            parsed_underlying, _right, parsed_strike, parsed_expiry = parse_contract(
                symbol
            )
            if parsed_underlying != underlying:
                raise ProposalError("symbol underlying does not match proposal")
            strike = parsed_strike
            expiry = parsed_expiry
            delta, quote_timestamp, quoted_limit = fetch_option_quote_details(
                option_client, symbol
            )
            if quoted_limit is not None:
                limit_price = quoted_limit
        elif intent_type in CLOSE_INTENTS:
            try:
                parsed_underlying, _right, strike, expiry = parse_contract(symbol)
                underlying = parsed_underlying
                delta, quote_timestamp, quoted_limit = fetch_option_quote_details(
                    option_client, symbol
                )
                if quoted_limit is not None:
                    limit_price = quoted_limit
            except ValueError:
                quote_timestamp, stock_limit = fetch_stock_quote(stock_client, symbol)
                if stock_limit is not None:
                    limit_price = stock_limit
        else:
            raise ProposalError(f"unsupported intent_type: {intent_type}")
    except (ProposalError, MissingRiskInput, ValueError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if limit_price is None or float(limit_price) <= 0:
        raise HTTPException(status_code=409, detail="limit price is missing; fail closed")

    context.now = datetime.now(timezone.utc)
    if intent_type in CLOSE_INTENTS:
        notional = 0.0
        if strike is not None:
            notional = 100.0 * float(strike) * qty
        elif limit_price is not None:
            notional = float(limit_price) * qty
    else:
        notional = 100.0 * float(strike) * qty if strike is not None else 0.0
    earnings_date = await lookup_earnings_date(user_id, underlying, db)
    intent_payload = {
        "user_id": user_id,
        "account_id": account_id,
        "symbol": symbol,
        "underlying": underlying,
        "side": side,
        "qty": qty,
        "intent_type": intent_type,
        "strike": strike,
        "expiry": expiry,
        "limit_price": limit_price,
        "proposal_id": proposal.proposal_id,
    }
    intent = OrderIntent(
        user_id=user_id,
        account_id=account_id,
        symbol=symbol,
        underlying=underlying,
        side=side,
        qty=qty,
        intent_type=intent_type,
        notional=notional,
        idempotency_key=intent_idempotency_key_from_payload(intent_payload),
        strike=strike,
        delta=delta,
        quote_timestamp=quote_timestamp,
        earnings_date=earnings_date,
        paper=True,
        live_opt_in=False,
        limit_price=limit_price,
    )
    try:
        async with user_trading_lock(db, user_id):
            trade_client, _option, _stock = create_alpaca_clients(
                api_key, secret_key, is_paper=True
            )
            await apply_reserved_exposure(
                db,
                user_id,
                account_id,
                context,
                positions,
                underlying,
                trade_client=trade_client,
            )
            gateway = await load_gateway(db, user_id, api_key, secret_key)
            try:
                result = gateway.request_order(intent, context)
            except OrderGatewayError as exc:
                raise HTTPException(status_code=403, detail=str(exc)) from exc
            await persist_gateway(db, user_id, gateway, intent)
    except MissingRiskInput as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except LedgerConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if result.status == "rejected":
        raise HTTPException(
            status_code=409,
            detail="; ".join(result.reasons or ["order rejected"]),
        )
    return {
        "status": result.status,
        "client_order_id": result.client_order_id,
        "approval_id": result.approval_id,
        "reasons": result.reasons,
        "broker_order_id": None,
        "proposal_id": proposal.proposal_id,
    }


@router.get("/proposals")
async def list_proposals(
    request: Request,
    user_id: str = Depends(get_current_user),
):
    store = _proposal_store(request)
    return {"proposals": [proposal_to_dict(p) for p in store.list_for_user(user_id)]}


@router.post("/orders")
async def request_order(
    body: OrderRequestBody,
    request: Request,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    store = _proposal_store(request)
    proposal = store.get(body.proposal_id)
    if proposal is None or proposal.user_id != user_id:
        raise HTTPException(status_code=404, detail="proposal not found")
    return await _queue_proposal(request, user_id, db, proposal)


@router.post("/positions/close")
async def close_held_position(
    body: ClosePositionBody,
    request: Request,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    try:
        _api_key, _secret, positions, _context, _account_id, _option, _stock = (
            await broker_context(db, user_id)
        )
    except LiveEndpointRefused as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except MissingRiskInput as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    try:
        proposal = build_close_proposal(
            user_id=user_id, symbol=body.symbol, positions=positions
        )
    except ProposalError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    _proposal_store(request).add(proposal)
    return await _queue_proposal(request, user_id, db, proposal)


@router.post("/proposals/closes")
async def propose_closes_from_positions(
    request: Request,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    try:
        _api_key, _secret, positions, _context, _account_id, _option, _stock = (
            await broker_context(db, user_id)
        )
    except LiveEndpointRefused as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except MissingRiskInput as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    store = _proposal_store(request)
    created = []
    for pos in positions:
        try:
            proposal = build_close_proposal(
                user_id=user_id, symbol=str(pos.symbol), positions=positions
            )
        except ProposalError:
            continue
        store.add(proposal)
        created.append(proposal_to_dict(proposal))
    return {"proposals": created}


@router.get("/orders")
async def list_orders(
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    rows = await db.fetch(
        """
        SELECT client_order_id, symbol, intent_type, qty, notional, status,
               approval_id, broker_order_id, reject_reasons, intent_payload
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
    try:
        async with user_trading_lock(db, user_id):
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
    except LedgerConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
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
    try:
        async with user_trading_lock(db, user_id):
            gateway = await load_gateway(db, user_id, api_key, secret_key)
            try:
                approval = gateway.approvals.reject(approval_id, user_id=user_id)
            except ApprovalError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc
            gateway.ledger.mark_status(user_id, approval.client_order_id, "rejected")
            await persist_gateway(db, user_id, gateway)
    except LedgerConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"status": "rejected", "approval_id": approval_id}


class BudgetConfirmBody(BaseModel):
    budget: float = Field(..., gt=0)
    confirmed: bool


async def _paper_account_id(user_id: str, db) -> str:
    api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, db)
    if not is_paper:
        raise HTTPException(status_code=403, detail="live trading requires explicit per-account opt-in")
    trade, _option, _stock = create_alpaca_clients(api_key, secret_key, is_paper=True)
    account_id = str(getattr(trade.get_account(), "id", "") or "")
    if not account_id:
        raise HTTPException(status_code=409, detail="account id is missing; fail closed")
    return account_id


@router.get("/account/budget")
async def get_account_budget(
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    account_id = await _paper_account_id(user_id, db)
    try:
        budget = await account_budget(db, user_id, account_id)
        configured = True
    except MissingRiskInput:
        budget = DEFAULT_RISK_CONFIG.default_budget
        configured = False
    return {
        "account_id": account_id,
        "budget": budget,
        "configured": configured,
        "default_budget": DEFAULT_RISK_CONFIG.default_budget,
    }


@router.post("/account/budget")
async def confirm_account_budget(
    body: BudgetConfirmBody,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
):
    if not body.confirmed:
        raise HTTPException(status_code=400, detail="budget confirmation is required")
    account_id = await _paper_account_id(user_id, db)
    await ensure_profile(db, user_id)
    async with user_trading_lock(db, user_id):
        await db.execute(
            """
            INSERT INTO account_settings (user_id, account_id, paper, live_trading_opt_in, budget)
            VALUES ($1, $2, true, false, $3)
            ON CONFLICT (user_id, account_id) DO UPDATE SET
                budget = EXCLUDED.budget,
                updated_at = now()
            """,
            uuid.UUID(user_id),
            account_id,
            body.budget,
        )
    return {"account_id": account_id, "budget": body.budget, "configured": True}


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
    async with user_trading_lock(db, user_id):
        result = await db.execute(
            """
            UPDATE account_settings
            SET kill_switch = $3, updated_at = now()
            WHERE user_id = $1 AND account_id = $2
            """,
            uuid.UUID(user_id),
            account_id,
            body.tripped,
        )
    if result == "UPDATE 0":
        raise HTTPException(
            status_code=409,
            detail="account budget is not set; confirm the budget before trading",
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
