"""Hosted trading helpers: persist gateway state and talk to the paper broker."""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from datetime import date, datetime, timezone
from typing import Any, Optional

import httpx

from apps.api.services.clients import create_alpaca_clients
from apps.api.services.key_retrieval import retrieve_alpaca_keys
from apps.api.services.profiles import ensure_profile
from core.approval import Approval, ApprovalStore
from core.broker.alpaca import AlpacaBrokerAdapter
from core.broker.endpoints import LiveEndpointRefused, assert_not_live_url, host_of
from core.kill_switch import KillSwitchRegistry
from core.ledger import LedgerEntry, OrderLedger
from core.order_gateway import OrderGateway
from config.risk import DEFAULT_RISK_CONFIG
from core.risk_engine import OrderIntent, RiskContext
from core.utils import parse_option_symbol


class MissingRiskInput(RuntimeError):
    """Raised when a required broker or provider value is missing."""


def fake_assignment_allowed() -> bool:
    url = os.environ.get("ALPACA_TRADING_BASE_URL") or os.environ.get("ALPACA_BASE_URL")
    if not url:
        return False
    assert_not_live_url(url)
    return host_of(url) in {"127.0.0.1", "localhost"}


async def load_gateway(db, user_id: str, api_key: str, secret_key: str) -> OrderGateway:
    adapter = AlpacaBrokerAdapter(api_key, secret_key, paper=True)
    ledger = OrderLedger()
    approvals = ApprovalStore()
    kills = KillSwitchRegistry()

    rows = await db.fetch(
        "SELECT * FROM order_ledger WHERE user_id = $1", uuid.UUID(user_id)
    )
    for row in rows:
        ledger.reserve(
            LedgerEntry(
                client_order_id=row["client_order_id"],
                user_id=user_id,
                account_id=row["account_id"],
                symbol=row["symbol"],
                intent_type=row["intent_type"],
                qty=int(row["qty"]),
                notional=float(row["notional"]),
                status=row["status"],
                created_at=row["created_at"],
                submitted_at=row["submitted_at"],
                broker_order_id=row["broker_order_id"],
                approval_id=str(row["approval_id"]) if row["approval_id"] else None,
                reject_reasons=_as_reasons(row["reject_reasons"]),
                intent_payload=_as_payload(row["intent_payload"]),
            )
        )

    approval_rows = await db.fetch(
        "SELECT * FROM order_approvals WHERE user_id = $1", uuid.UUID(user_id)
    )
    for row in approval_rows:
        approvals._approvals[str(row["approval_id"])] = Approval(
            approval_id=str(row["approval_id"]),
            user_id=user_id,
            account_id=row["account_id"],
            client_order_id=row["client_order_id"],
            created_at=row["created_at"],
            expires_at=row["expires_at"],
            status=row["status"],
            decided_at=row["decided_at"],
        )

    settings_rows = await db.fetch(
        """
        SELECT account_id, kill_switch FROM account_settings
        WHERE user_id = $1
        ORDER BY account_id
        """,
        uuid.UUID(user_id),
    )
    for settings in settings_rows:
        if settings["kill_switch"]:
            kills.trip_account(settings["account_id"], "account kill switch")

    global_row = await db.fetchrow("SELECT tripped, reason FROM global_kill_switch WHERE id = true")
    if global_row and global_row["tripped"]:
        kills.trip_global(global_row["reason"] or "global kill switch")

    return OrderGateway(
        adapter, ledger=ledger, approvals=approvals, kill_switches=kills
    )


async def persist_gateway(db, user_id: str, gateway: OrderGateway, intent: Optional[OrderIntent] = None) -> None:
    await ensure_profile(db, user_id)
    for entry in gateway.ledger.list_for_user(user_id):
        payload = entry.intent_payload
        if intent and intent.idempotency_key == entry.client_order_id:
            payload = _intent_to_payload(intent)
            entry.intent_payload = payload
        await db.execute(
            """
            INSERT INTO order_ledger (
                user_id, account_id, client_order_id, symbol, intent_type, qty,
                notional, status, broker_order_id, approval_id, reject_reasons,
                intent_payload, created_at, submitted_at
            ) VALUES (
                $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14
            )
            ON CONFLICT (user_id, client_order_id) DO UPDATE SET
                status = EXCLUDED.status,
                broker_order_id = EXCLUDED.broker_order_id,
                approval_id = EXCLUDED.approval_id,
                reject_reasons = EXCLUDED.reject_reasons,
                intent_payload = COALESCE(EXCLUDED.intent_payload, order_ledger.intent_payload),
                submitted_at = EXCLUDED.submitted_at
            """,
            uuid.UUID(user_id),
            entry.account_id,
            entry.client_order_id,
            entry.symbol,
            entry.intent_type,
            entry.qty,
            entry.notional,
            entry.status,
            entry.broker_order_id,
            uuid.UUID(entry.approval_id) if entry.approval_id else None,
            json.dumps(entry.reject_reasons),
            json.dumps(payload) if payload else None,
            entry.created_at,
            entry.submitted_at,
        )

    for approval in gateway.approvals.list_for_user(user_id):
        await db.execute(
            """
            INSERT INTO order_approvals (
                approval_id, user_id, account_id, client_order_id, status,
                created_at, expires_at, decided_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
            ON CONFLICT (approval_id) DO UPDATE SET
                status = EXCLUDED.status,
                decided_at = EXCLUDED.decided_at
            """,
            uuid.UUID(approval.approval_id),
            uuid.UUID(user_id),
            approval.account_id,
            approval.client_order_id,
            approval.status,
            approval.created_at,
            approval.expires_at,
            approval.decided_at,
        )


def _as_reasons(raw: Any) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        raw = json.loads(raw)
    if isinstance(raw, list):
        return [str(item) for item in raw]
    return []


def _as_payload(raw: Any) -> Optional[dict[str, Any]]:
    if raw is None:
        return None
    if isinstance(raw, str):
        raw = json.loads(raw)
    return raw if isinstance(raw, dict) else None


def _intent_to_payload(intent: OrderIntent, *, expiry: str = "") -> dict[str, Any]:
    if not expiry and intent.symbol.startswith(intent.underlying):
        expiry = intent.symbol[len(intent.underlying) : len(intent.underlying) + 6]
    return {
        "user_id": intent.user_id,
        "account_id": intent.account_id,
        "symbol": intent.symbol,
        "underlying": intent.underlying,
        "side": intent.side,
        "qty": intent.qty,
        "intent_type": intent.intent_type,
        "notional": intent.notional,
        "idempotency_key": intent.idempotency_key,
        "strike": intent.strike,
        "expiry": expiry,
        "delta": intent.delta,
        "quote_timestamp": intent.quote_timestamp.isoformat() if intent.quote_timestamp else None,
        "earnings_date": intent.earnings_date.isoformat() if intent.earnings_date else None,
        "paper": intent.paper,
        "live_opt_in": intent.live_opt_in,
        "limit_price": getattr(intent, "limit_price", None),
    }


def intent_from_payload(payload: dict[str, Any]) -> OrderIntent:
    quote = payload.get("quote_timestamp")
    earnings = payload.get("earnings_date")
    return OrderIntent(
        user_id=payload["user_id"],
        account_id=payload["account_id"],
        symbol=payload["symbol"],
        underlying=payload["underlying"],
        side=payload["side"],
        qty=int(payload["qty"]),
        intent_type=payload["intent_type"],
        notional=float(payload["notional"]),
        idempotency_key=payload["idempotency_key"],
        strike=payload.get("strike"),
        delta=payload.get("delta"),
        quote_timestamp=datetime.fromisoformat(quote) if quote else None,
        earnings_date=date.fromisoformat(earnings) if earnings else None,
        paper=bool(payload.get("paper", True)),
        live_opt_in=bool(payload.get("live_opt_in", False)),
    )


def parse_contract(symbol: str) -> tuple[str, str, float, str]:
    underlying, option_type, strike = parse_option_symbol(symbol)
    expiry = symbol[len(underlying) : len(underlying) + 6]
    return underlying, option_type, strike, expiry


def canonical_intent_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Stable subset of intent_payload used to derive the idempotency key."""
    strike = payload.get("strike")
    return {
        "user_id": payload["user_id"],
        "account_id": payload["account_id"],
        "symbol": payload["symbol"],
        "underlying": payload["underlying"],
        "side": payload["side"],
        "qty": int(payload["qty"]),
        "intent_type": payload["intent_type"],
        "strike": None if strike is None else round(float(strike), 4),
        "expiry": payload.get("expiry") or "",
    }


def intent_idempotency_key_from_payload(payload: dict[str, Any]) -> str:
    raw = json.dumps(
        canonical_intent_payload(payload),
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def intent_idempotency_key(
    *,
    user_id: str,
    account_id: str,
    symbol: str,
    side: str,
    qty: int,
    strike: Optional[float],
    expiry: str,
    intent_type: str,
    underlying: str = "",
) -> str:
    return intent_idempotency_key_from_payload(
        {
            "user_id": user_id,
            "account_id": account_id,
            "symbol": symbol,
            "underlying": underlying or symbol,
            "side": side,
            "qty": qty,
            "intent_type": intent_type,
            "strike": strike,
            "expiry": expiry,
        }
    )


def _require_number(value: Any, label: str) -> float:
    if value is None or value == "":
        raise MissingRiskInput(f"{label} is missing; fail closed")
    try:
        return float(value)
    except (TypeError, ValueError) as exc:
        raise MissingRiskInput(f"{label} is invalid; fail closed") from exc


async def ledger_daily_notional(
    db, user_id: str, exclude_client_order_id: Optional[str] = None
) -> float:
    value = await db.fetchval(
        """
        SELECT COALESCE(SUM(notional), 0)
        FROM order_ledger
        WHERE user_id = $1
          AND created_at::date = CURRENT_DATE
          AND status IN ('pending_approval', 'approved', 'submitting', 'submitted')
          AND ($2::text IS NULL OR client_order_id <> $2)
        """,
        uuid.UUID(user_id),
        exclude_client_order_id,
    )
    return float(value or 0)


async def account_budget(db, user_id: str, account_id: str) -> float:
    row = await db.fetchrow(
        """
        SELECT budget FROM account_settings
        WHERE user_id = $1 AND account_id = $2
        """,
        uuid.UUID(user_id),
        account_id,
    )
    if row is None or row["budget"] is None:
        raise MissingRiskInput("account budget is missing; fail closed")
    return float(row["budget"])


def fetch_option_quote(option_client, symbol: str) -> tuple[float, datetime]:
    delta, timestamp, _limit = fetch_option_quote_details(option_client, symbol)
    return delta, timestamp


def fetch_option_quote_details(
    option_client, symbol: str
) -> tuple[float, datetime, Optional[float]]:
    from alpaca.data.requests import OptionSnapshotRequest

    snapshots = option_client.get_option_snapshot(
        OptionSnapshotRequest(symbol_or_symbols=[symbol])
    )
    snap = snapshots.get(symbol) if snapshots else None
    if snap is None or snap.greeks is None or snap.greeks.delta is None:
        raise MissingRiskInput("option delta is missing; fail closed")
    quote = getattr(snap, "latest_quote", None)
    timestamp = getattr(quote, "timestamp", None) if quote is not None else None
    if timestamp is None:
        raise MissingRiskInput("quote timestamp is missing; fail closed")
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)
    bid = getattr(quote, "bid_price", None) if quote is not None else None
    ask = getattr(quote, "ask_price", None) if quote is not None else None
    limit_price = None
    if bid not in (None, "") and ask not in (None, ""):
        limit_price = (float(bid) + float(ask)) / 2.0
    return float(snap.greeks.delta), timestamp, limit_price


def fetch_stock_quote(stock_client, symbol: str) -> tuple[datetime, Optional[float]]:
    from alpaca.data.requests import StockLatestTradeRequest

    trades = stock_client.get_stock_latest_trade(
        StockLatestTradeRequest(symbol_or_symbols=[symbol])
    )
    trade = trades.get(symbol) if trades else None
    timestamp = getattr(trade, "timestamp", None) if trade else None
    if timestamp is None:
        raise MissingRiskInput("quote timestamp is missing; fail closed")
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)
    price = getattr(trade, "price", None) if trade is not None else None
    return timestamp, None if price in (None, "") else float(price)


async def broker_context(
    db, user_id: str, exclude_client_order_id: Optional[str] = None
) -> tuple[str, str, Any, RiskContext, str, Any, Any]:
    api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, db)
    if not is_paper:
        raise LiveEndpointRefused("live trading requires explicit per-account opt-in")
    trade, option_client, stock_client = create_alpaca_clients(
        api_key, secret_key, is_paper=True
    )
    account = trade.get_account()
    positions = trade.get_all_positions()
    account_id = str(account.id)
    equity = getattr(account, "equity", None)
    last_equity = getattr(account, "last_equity", None)
    daily_pnl = _require_number(equity, "equity") - _require_number(last_equity, "last_equity")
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
    budget = await account_budget(db, user_id, account_id)
    used = await ledger_daily_notional(
        db, user_id, exclude_client_order_id=exclude_client_order_id
    )
    context = RiskContext(
        open_positions=len(positions),
        contracts_on_symbol=0,
        daily_pnl=daily_pnl,
        daily_notional_used=used,
        budget_remaining=budget - used,
        now=datetime.now(timezone.utc),
        paper_account=True,
        live_opt_in=False,
    )
    return api_key, secret_key, positions, context, account_id, option_client, stock_client


def contracts_on_symbol(positions, underlying: str) -> int:
    count = 0
    for pos in positions:
        symbol = str(pos.symbol)
        try:
            und, _, _ = parse_option_symbol(symbol)
        except ValueError:
            und = symbol
        if und == underlying and str(getattr(pos, "asset_class", "")).endswith("option"):
            count += abs(int(float(pos.qty)))
        elif und == underlying and "option" in str(getattr(pos, "asset_class", "")).lower():
            count += abs(int(float(pos.qty)))
    return count


async def simulate_assignment(api_key: str, secret_key: str, underlying: str) -> dict[str, Any]:
    base = os.environ.get("ALPACA_TRADING_BASE_URL") or os.environ.get("ALPACA_BASE_URL")
    if not base or not fake_assignment_allowed():
        raise RuntimeError("assignment simulation is only available against the local paper fake")
    assert_not_live_url(base)
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.post(
            f"{base.rstrip('/')}/admin/assign",
            json={"underlying": underlying},
            headers={
                "APCA-API-KEY-ID": api_key,
                "APCA-API-SECRET-KEY": secret_key,
            },
        )
        resp.raise_for_status()
        return resp.json()
