"""Screening endpoints: submit put/call screening runs and poll for results.

Uses submit→poll pattern to avoid HTTP timeouts on 30-60s screener runs.
Background work runs via asyncio.to_thread() to keep the event loop free.
"""

import asyncio
import logging

from dataclasses import asdict
from fastapi import APIRouter, Depends, HTTPException, Request

from apps.api.schemas import (
    CallScreenRequest,
    PutScreenRequest,
    RunSubmitResponse,
    RunStatusResponse,
    PutResultSchema,
    CallResultSchema,
)
from apps.api.services.auth import get_current_user
from apps.api.services.clients import LiveEndpointRefused, create_alpaca_clients
from apps.api.services.database import get_db
from apps.api.services.key_retrieval import retrieve_alpaca_keys
from apps.api.services.rate_limiter import RateLimiter, get_rate_limiter
from apps.api.services.proposals import ProposalError, build_opening_proposal
from apps.api.services.task_store import TaskStatus
from apps.api.services.trading import MissingRiskInput, account_budget

from screener.config_loader import ScreenerConfig, load_preset
from screener.put_screener import screen_puts
from screener.call_screener import screen_calls

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/screen", tags=["screening"])


def _get_task_store(request: Request):
    """Retrieve the shared TaskStore from app state."""
    return request.app.state.task_store


async def _capped_buying_power(trade_client, db, user_id: str, requested: float) -> float:
    account = trade_client.get_account()
    buying_power = getattr(account, "buying_power", None)
    if buying_power in (None, ""):
        raise MissingRiskInput("account buying power is missing; fail closed")
    real_budget = float(buying_power)
    account_id = str(getattr(account, "id", "") or "")
    if not account_id:
        raise MissingRiskInput("account id is missing; fail closed")
    from apps.api.services.profiles import ensure_profile
    from config.risk import DEFAULT_RISK_CONFIG
    import uuid

    await ensure_profile(db, user_id)
    await db.execute(
        """
        INSERT INTO account_settings (user_id, account_id, paper, live_trading_opt_in, budget)
        VALUES ($1, $2, true, false, $3)
        ON CONFLICT (user_id, account_id) DO NOTHING
        """,
        uuid.UUID(user_id),
        account_id,
        DEFAULT_RISK_CONFIG.default_budget,
    )
    real_budget = min(real_budget, await account_budget(db, user_id, account_id))
    return min(float(requested), real_budget)


def _held_share_cost_basis(trade_client, symbol: str) -> float:
    positions = trade_client.get_all_positions()
    for pos in positions:
        if str(getattr(pos, "symbol", "")) != symbol:
            continue
        asset = str(getattr(pos, "asset_class", "")).lower()
        if "option" in asset:
            continue
        qty = float(getattr(pos, "qty", 0) or 0)
        if qty < 100:
            continue
        price = getattr(pos, "avg_entry_price", None)
        if price in (None, ""):
            raise MissingRiskInput("held share cost basis is missing; fail closed")
        return float(price)
    raise MissingRiskInput("covered-call screen requires 100 held shares")


def _attach_opening_proposals(store, user_id: str, intent_type: str, results, positions):
    attached = []
    for row in results:
        item = dict(row)
        try:
            proposal = build_opening_proposal(
                user_id=user_id,
                intent_type=intent_type,
                symbol=item["symbol"],
                underlying=item["underlying"],
                positions=positions,
                limit_price=item.get("premium"),
            )
            store.add(proposal)
            item["proposal_id"] = proposal.proposal_id
        except (ProposalError, KeyError, TypeError, ValueError):
            item["proposal_id"] = None
        attached.append(item)
    return attached


# ---------------------------------------------------------------------------
# PUT screening
# ---------------------------------------------------------------------------


@router.post("/puts", response_model=RunSubmitResponse, status_code=202)
async def submit_put_screen(
    body: PutScreenRequest,
    request: Request,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
    rate_limiter: RateLimiter = Depends(get_rate_limiter),
):
    """Submit a put screening run.

    Returns 202 immediately with a run_id. Poll GET /api/screen/runs/{run_id}
    for status and results.
    """
    # Rate limit check — BEFORE key retrieval or task submission
    await rate_limiter.check_rate_limit(user_id)

    store = _get_task_store(request)

    # Validate preset and build config server-side
    try:
        preset_data = load_preset(body.preset)
        config = ScreenerConfig(**preset_data)
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    # Retrieve keys from DB
    api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, db)

    # Create per-request Alpaca clients
    try:
        trade_client, option_client, stock_client = create_alpaca_clients(
            api_key=api_key,
            secret_key=secret_key,
            is_paper=is_paper,
        )
    except LiveEndpointRefused as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc

    try:
        buying_power = await _capped_buying_power(
            trade_client, db, user_id, body.buying_power
        )
    except MissingRiskInput as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    run_id = store.submit("put_screen", user_id=user_id)

    # Launch background screening coroutine
    asyncio.ensure_future(
        _run_put_screen(
            store, run_id, trade_client, option_client,
            body.symbols, buying_power, config, stock_client,
            request.app.state.proposal_store, user_id,
        )
    )

    return RunSubmitResponse(run_id=run_id, status=TaskStatus.PENDING.value)


async def _run_put_screen(
    store, run_id, trade_client, option_client,
    symbols, buying_power, config, stock_client,
    proposal_store, user_id,
):
    """Background wrapper: runs screen_puts in a thread and captures results/errors."""
    store.update(run_id, TaskStatus.RUNNING)
    try:
        results = await asyncio.to_thread(
            screen_puts,
            trade_client, option_client, symbols,
            buying_power, config, stock_client,
        )
        positions = await asyncio.to_thread(trade_client.get_all_positions)
        serialized = _attach_opening_proposals(
            proposal_store,
            user_id,
            "sell_put",
            [asdict(r) for r in results],
            positions,
        )
        store.update(run_id, TaskStatus.COMPLETED, results=serialized)
        logger.info("Put screen run %s completed: %d results", run_id, len(results))
    except Exception as exc:
        store.update(run_id, TaskStatus.FAILED, error=str(exc))
        logger.error("Put screen run %s failed: %s", run_id, exc)


# ---------------------------------------------------------------------------
# CALL screening
# ---------------------------------------------------------------------------


@router.post("/calls", response_model=RunSubmitResponse, status_code=202)
async def submit_call_screen(
    body: CallScreenRequest,
    request: Request,
    user_id: str = Depends(get_current_user),
    db=Depends(get_db),
    rate_limiter: RateLimiter = Depends(get_rate_limiter),
):
    """Submit a call screening run.

    Returns 202 immediately with a run_id. Poll GET /api/screen/runs/{run_id}
    for status and results.
    """
    # Rate limit check — BEFORE key retrieval or task submission
    await rate_limiter.check_rate_limit(user_id)

    store = _get_task_store(request)

    try:
        preset_data = load_preset(body.preset)
        config = ScreenerConfig(**preset_data)
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, db)

    try:
        trade_client, option_client, _ = create_alpaca_clients(
            api_key=api_key,
            secret_key=secret_key,
            is_paper=is_paper,
        )
    except LiveEndpointRefused as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc

    try:
        cost_basis = _held_share_cost_basis(trade_client, body.symbol)
    except MissingRiskInput as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    run_id = store.submit("call_screen", user_id=user_id)

    asyncio.ensure_future(
        _run_call_screen(
            store, run_id, trade_client, option_client,
            body.symbol, cost_basis, config,
            request.app.state.proposal_store, user_id,
        )
    )

    return RunSubmitResponse(run_id=run_id, status=TaskStatus.PENDING.value)


async def _run_call_screen(
    store, run_id, trade_client, option_client,
    symbol, cost_basis, config,
    proposal_store, user_id,
):
    """Background wrapper: runs screen_calls in a thread and captures results/errors."""
    store.update(run_id, TaskStatus.RUNNING)
    try:
        results = await asyncio.to_thread(
            screen_calls,
            trade_client, option_client, symbol, cost_basis, config,
        )
        positions = await asyncio.to_thread(trade_client.get_all_positions)
        serialized = _attach_opening_proposals(
            proposal_store,
            user_id,
            "sell_call",
            [asdict(r) for r in results],
            positions,
        )
        store.update(run_id, TaskStatus.COMPLETED, results=serialized)
        logger.info("Call screen run %s completed: %d results", run_id, len(results))
    except Exception as exc:
        store.update(run_id, TaskStatus.FAILED, error=str(exc))
        logger.error("Call screen run %s failed: %s", run_id, exc)


# ---------------------------------------------------------------------------
# Poll endpoint
# ---------------------------------------------------------------------------


@router.get("/runs/{run_id}", response_model=RunStatusResponse)
async def get_run_status(
    run_id: str,
    request: Request,
    user_id: str = Depends(get_current_user),
):
    """Poll status and results of a screening run.

    Returns 404 if run_id is unknown.
    """
    store = _get_task_store(request)
    entry = store.get(run_id)

    if entry is None or entry.user_id != user_id:
        raise HTTPException(status_code=404, detail=f"Run {run_id} not found")

    # Build typed result list based on run_type
    results = None
    if entry.results is not None:
        if entry.run_type == "put_screen":
            results = [PutResultSchema(**r) for r in entry.results]
        elif entry.run_type == "call_screen":
            results = [CallResultSchema(**r) for r in entry.results]

    return RunStatusResponse(
        run_id=entry.run_id,
        status=entry.status.value,
        run_type=entry.run_type,
        results=results,
        error=entry.error,
    )
