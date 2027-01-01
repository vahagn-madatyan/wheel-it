"""Hosted trading helpers: persist gateway state and talk to the paper broker."""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from contextlib import asynccontextmanager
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
from core.risk_engine import OrderIntent, RiskContext
from core.market_calendar import ny_trade_date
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


ALLOWED_LEDGER_TRANSITIONS = {
    "pending_approval": {"approved", "rejected", "expired"},
    "approved": {"submitting", "submitted", "rejected", "expired"},
    "submitting": {"submitted", "filled", "rejected", "canceled", "cancelled"},
    "submitted": {"filled", "canceled", "cancelled", "rejected", "expired", "partially_filled"},
    "partially_filled": {"filled", "canceled", "cancelled", "expired"},
}


class LedgerConflict(RuntimeError):
    """Raised when a guarded ledger transition matches no row."""


async def persist_gateway(db, user_id: str, gateway: OrderGateway, intent: Optional[OrderIntent] = None) -> None:
    await ensure_profile(db, user_id)
    for entry in gateway.ledger.list_for_user(user_id):
        payload = entry.intent_payload
        if intent and intent.idempotency_key == entry.client_order_id:
            payload = _intent_to_payload(intent)
            if payload.get("limit_price") is None:
                raise MissingRiskInput("limit price is missing; fail closed")
            entry.intent_payload = payload
        current = await db.fetchval(
            """
            SELECT status FROM order_ledger
            WHERE user_id = $1 AND client_order_id = $2
            """,
            uuid.UUID(user_id),
            entry.client_order_id,
        )
        if current is None:
            await db.execute(
                """
                INSERT INTO order_ledger (
                    user_id, account_id, client_order_id, symbol, intent_type, qty,
                    notional, status, broker_order_id, approval_id, reject_reasons,
                    intent_payload, created_at, submitted_at
                ) VALUES (
                    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14
                )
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
            continue
        if current == entry.status:
            await db.execute(
                """
                UPDATE order_ledger SET
                    broker_order_id = COALESCE($3, broker_order_id),
                    approval_id = COALESCE($4, approval_id),
                    reject_reasons = $5::jsonb,
                    intent_payload = COALESCE($6::jsonb, intent_payload),
                    submitted_at = COALESCE($7, submitted_at)
                WHERE user_id = $1 AND client_order_id = $2 AND status = $8
                """,
                uuid.UUID(user_id),
                entry.client_order_id,
                entry.broker_order_id,
                uuid.UUID(entry.approval_id) if entry.approval_id else None,
                json.dumps(entry.reject_reasons),
                json.dumps(payload) if payload else None,
                entry.submitted_at,
                current,
            )
            continue
        allowed = ALLOWED_LEDGER_TRANSITIONS.get(str(current), set())
        if entry.status not in allowed:
            raise LedgerConflict(
                f"refusing ledger transition {current} -> {entry.status}"
            )
        result = await db.execute(
            """
            UPDATE order_ledger SET
                status = $3,
                broker_order_id = COALESCE($4, broker_order_id),
                approval_id = COALESCE($5, approval_id),
                reject_reasons = $6::jsonb,
                intent_payload = COALESCE($7::jsonb, intent_payload),
                submitted_at = COALESCE($8, submitted_at)
            WHERE user_id = $1 AND client_order_id = $2 AND status = $9
            """,
            uuid.UUID(user_id),
            entry.client_order_id,
            entry.status,
            entry.broker_order_id,
            uuid.UUID(entry.approval_id) if entry.approval_id else None,
            json.dumps(entry.reject_reasons),
            json.dumps(payload) if payload else None,
            entry.submitted_at,
            current,
        )
        if result == "UPDATE 0":
            raise LedgerConflict("ledger status changed; refusing stale write")

    allowed_approval = {
        "pending": {"approved", "rejected", "expired"},
    }
    for approval in gateway.approvals.list_for_user(user_id):
        current = await db.fetchval(
            "SELECT status FROM order_approvals WHERE approval_id = $1 AND user_id = $2",
            uuid.UUID(approval.approval_id),
            uuid.UUID(user_id),
        )
        if current is None:
            await db.execute(
                """
                INSERT INTO order_approvals (
                    approval_id, user_id, account_id, client_order_id, status,
                    created_at, expires_at, decided_at
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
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
            continue
        if current == approval.status:
            continue
        if approval.status not in allowed_approval.get(str(current), set()):
            raise LedgerConflict(
                f"refusing approval transition {current} -> {approval.status}"
            )
        result = await db.execute(
            """
            UPDATE order_approvals
            SET status = $3, decided_at = $4
            WHERE approval_id = $1 AND user_id = $2 AND status = $5
            """,
            uuid.UUID(approval.approval_id),
            uuid.UUID(user_id),
            approval.status,
            approval.decided_at,
            current,
        )
        if result == "UPDATE 0":
            raise LedgerConflict("approval status changed; refusing stale write")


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
        "limit_price": intent.limit_price,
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
        limit_price=(
            None
            if payload.get("limit_price") in (None, "")
            else float(payload["limit_price"])
        ),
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


TERMINAL_LEDGER_STATES = frozenset(
    {"filled", "canceled", "cancelled", "rejected", "expired", "failed"}
)
TERMINAL_BROKER_STATES = frozenset(
    {"filled", "canceled", "cancelled", "rejected", "expired", "failed", "done_for_day"}
)


def normalize_order_status(status: Optional[str]) -> str:
    if status is None:
        return ""
    text = str(status).strip().lower()
    if "." in text:
        text = text.rsplit(".", 1)[-1]
    return text


def ledger_state_counts(status: Optional[str]) -> bool:
    """Unknown or non-terminal ledger states count toward exposure caps."""
    normalized = normalize_order_status(status)
    if not normalized:
        return True
    return normalized not in TERMINAL_LEDGER_STATES


def broker_state_counts(status: Optional[str]) -> bool:
    """Unknown or non-terminal broker states count toward exposure caps."""
    normalized = normalize_order_status(status)
    if not normalized:
        return True
    return normalized not in TERMINAL_BROKER_STATES


def fetch_broker_open_orders(trade_client) -> list:
    if trade_client is None:
        raise MissingRiskInput("broker open orders are unavailable; fail closed")
    getter = getattr(trade_client, "get_orders", None)
    if not callable(getter):
        raise MissingRiskInput("broker open orders are unavailable; fail closed")
    try:
        from alpaca.trading.enums import QueryOrderStatus
        from alpaca.trading.requests import GetOrdersRequest

        orders = getter(filter=GetOrdersRequest(status=QueryOrderStatus.OPEN))
    except MissingRiskInput:
        raise
    except Exception as exc:
        raise MissingRiskInput("broker open orders are unavailable; fail closed") from exc
    if orders is None:
        raise MissingRiskInput("broker open orders are unavailable; fail closed")
    return list(orders)


def broker_order_exposure_row(order) -> dict[str, Any]:
    symbol = str(getattr(order, "symbol", "") or "")
    qty = abs(float(getattr(order, "qty", 0) or 0))
    try:
        _underlying, _right, strike = parse_option_symbol(symbol)
        notional = 100.0 * float(strike) * qty
        intent_type = "sell_put" if "P" in symbol[-9:] else "sell_call"
    except ValueError:
        notional = 0.0
        intent_type = "sell_put"
    return {
        "client_order_id": str(getattr(order, "client_order_id", "") or ""),
        "symbol": symbol,
        "intent_type": intent_type,
        "qty": int(qty) if qty else 1,
        "notional": notional,
        "status": str(getattr(order, "status", "") or ""),
        "created_at": None,
    }


DAILY_NOTIONAL_EXCLUDED = frozenset(
    {"rejected", "canceled", "cancelled", "expired", "failed"}
)
NON_TERMINAL_NOTIONAL_STATES = frozenset(
    {
        "pending_approval",
        "approved",
        "submitting",
        "submitted",
        "working",
        "partially_filled",
    }
)


def opening_order_counts_toward_daily_notional(row, today) -> bool:
    """Count an opening order once if it is live, created today, or filled today."""
    status = normalize_order_status(_row_get(row, "status"))
    if status in DAILY_NOTIONAL_EXCLUDED:
        return False
    if status in NON_TERMINAL_NOTIONAL_STATES or status not in {"filled"}:
        if status != "filled":
            return True
    created = _row_get(row, "created_at")
    if created is not None and ny_trade_date(created) == today:
        return True
    filled_at = _row_get(row, "filled_at")
    if filled_at is None:
        raise MissingRiskInput("fill timestamp is missing; fail closed")
    return ny_trade_date(filled_at) == today


async def ledger_daily_notional(
    db, user_id: str, exclude_client_order_id: Optional[str] = None
) -> float:
    fetch = getattr(db, "fetch", None)
    if not callable(fetch):
        raise MissingRiskInput("order ledger is unavailable; fail closed")
    try:
        rows = await db.fetch(
            """
            SELECT client_order_id, notional, status, created_at, filled_at
            FROM order_ledger
            WHERE user_id = $1
              AND ($2::text IS NULL OR client_order_id <> $2)
            """,
            uuid.UUID(user_id),
            exclude_client_order_id,
        )
    except Exception as exc:
        raise MissingRiskInput("order ledger is unavailable; fail closed") from exc
    total = 0.0
    today = ny_trade_date()
    seen = set()
    for row in rows or []:
        client_order_id = str(_row_get(row, "client_order_id") or "")
        if client_order_id and client_order_id in seen:
            continue
        if not opening_order_counts_toward_daily_notional(row, today):
            continue
        if client_order_id:
            seen.add(client_order_id)
        total += float(_row_get(row, "notional") or 0)
    return total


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
        raise MissingRiskInput(
            "account budget is not set; confirm the budget before trading"
        )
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
    account_id = str(getattr(account, "id", "") or "")
    if not account_id:
        raise MissingRiskInput("account id is missing; fail closed")
    equity = getattr(account, "equity", None)
    last_equity = getattr(account, "last_equity", None)
    daily_pnl = _require_number(equity, "equity") - _require_number(last_equity, "last_equity")
    await ensure_profile(db, user_id)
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


LIMIT_TOLERANCE = 0.10


@asynccontextmanager
async def user_trading_lock(db, user_id: str):
    """Serialize cap checks and ledger reservation for one user."""
    transaction = getattr(db, "transaction", None)
    if callable(transaction) and db.__class__.__module__.startswith("asyncpg"):
        async with db.transaction():
            await _advisory_lock(db, user_id)
            yield
        return
    await _advisory_lock(db, user_id)
    yield


async def _advisory_lock(db, user_id: str) -> None:
    execute = getattr(db, "execute", None)
    if not callable(execute):
        return
    if not db.__class__.__module__.startswith("asyncpg"):
        return
    await db.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", str(user_id)
    )


async def ledger_exposure_rows(
    db, user_id: str, exclude_client_order_id: Optional[str] = None
) -> list:
    fetch = getattr(db, "fetch", None)
    if not callable(fetch):
        raise MissingRiskInput("order ledger is unavailable; fail closed")
    try:
        rows = await db.fetch(
            """
            SELECT client_order_id, symbol, intent_type, qty, notional, status, created_at
            FROM order_ledger
            WHERE user_id = $1
              AND ($2::text IS NULL OR client_order_id <> $2)
            """,
            uuid.UUID(user_id),
            exclude_client_order_id,
        )
    except MissingRiskInput:
        raise
    except Exception as exc:
        raise MissingRiskInput("order ledger is unavailable; fail closed") from exc
    return [row for row in (rows or []) if ledger_state_counts(_row_get(row, "status"))]


async def ledger_reserved_rows(
    db, user_id: str, exclude_client_order_id: Optional[str] = None
) -> list:
    return await ledger_exposure_rows(db, user_id, exclude_client_order_id)


def reconcile_ledger_rows_with_broker(trade_client, ledger_rows) -> list:
    """Drop ledger rows the broker has already filled, canceled, or otherwise closed."""
    lookup = getattr(trade_client, "get_order_by_client_id", None)
    reconciled = []
    for row in ledger_rows:
        status = str(_row_get(row, "status") or "")
        client_order_id = str(_row_get(row, "client_order_id") or "")
        if status in {"submitted", "submitting", "partially_filled"} and client_order_id:
            if not callable(lookup):
                reconciled.append(row)
                continue
            try:
                order = lookup(client_order_id)
            except Exception:
                reconciled.append(row)
                continue
            broker_status = (
                normalize_order_status(getattr(order, "status", "")) if order else ""
            )
            if order is not None and not broker_state_counts(broker_status):
                if isinstance(row, dict):
                    row = dict(row)
                    row["status"] = broker_status or "filled"
                continue
        reconciled.append(row)
    return reconciled


def union_exposure_rows(ledger_rows, open_orders) -> list:
    seen = {
        str(_row_get(row, "client_order_id") or "")
        for row in ledger_rows
        if _row_get(row, "client_order_id")
    }
    merged = list(ledger_rows)
    for order in open_orders or []:
        status = getattr(order, "status", None)
        if isinstance(order, dict):
            status = order.get("status")
        if not broker_state_counts(status):
            continue
        row = order if isinstance(order, dict) else broker_order_exposure_row(order)
        client_order_id = str(_row_get(row, "client_order_id") or "")
        if client_order_id and client_order_id in seen:
            continue
        if client_order_id:
            seen.add(client_order_id)
        merged.append(row)
    return merged


def _row_get(row, key, default=None):
    if isinstance(row, dict):
        return row.get(key, default)
    try:
        return row[key]
    except Exception:
        return getattr(row, key, default)


def reserved_contracts_on_symbol(positions, rows, underlying: str) -> int:
    count = contracts_on_symbol(positions, underlying)
    held = {str(getattr(pos, "symbol", "")) for pos in positions}
    for row in rows:
        if _row_get(row, "intent_type") not in {"sell_put", "sell_call"}:
            continue
        symbol = str(_row_get(row, "symbol") or "")
        if symbol in held:
            continue
        try:
            und, _, _ = parse_option_symbol(symbol)
        except ValueError:
            und = symbol
        if und == underlying:
            count += abs(int(_row_get(row, "qty") or 0))
    return count


def reserved_open_positions(positions, rows) -> int:
    held = {str(getattr(pos, "symbol", "")) for pos in positions}
    extra = 0
    for row in rows:
        if _row_get(row, "intent_type") not in {"sell_put", "sell_call"}:
            continue
        symbol = str(_row_get(row, "symbol") or "")
        if symbol and symbol not in held:
            extra += 1
    return len(list(positions)) + extra


async def apply_reserved_exposure(
    db,
    user_id: str,
    account_id: str,
    context: RiskContext,
    positions,
    underlying: str,
    exclude_client_order_id: Optional[str] = None,
    trade_client=None,
) -> RiskContext:
    ledger_rows = await ledger_reserved_rows(
        db, user_id, exclude_client_order_id=exclude_client_order_id
    )
    ledger_rows = reconcile_ledger_rows_with_broker(trade_client, ledger_rows)
    open_orders = fetch_broker_open_orders(trade_client)
    rows = union_exposure_rows(ledger_rows, open_orders)
    used = await ledger_daily_notional(
        db, user_id, exclude_client_order_id=exclude_client_order_id
    )
    ledger_ids = {
        str(_row_get(row, "client_order_id") or "")
        for row in ledger_rows
        if _row_get(row, "client_order_id")
    }
    for order in open_orders:
        row = broker_order_exposure_row(order)
        client_order_id = str(row.get("client_order_id") or "")
        if client_order_id and client_order_id in ledger_ids:
            continue
        used += float(row.get("notional") or 0)
    budget = await account_budget(db, user_id, account_id)
    context.contracts_on_symbol = reserved_contracts_on_symbol(
        positions, rows, underlying
    )
    context.open_positions = reserved_open_positions(positions, rows)
    context.daily_notional_used = used
    context.budget_remaining = budget - used
    return context


def rebind_limit(
    approved_limit: Optional[float],
    fresh_mid: Optional[float],
    side: str = "sell",
) -> float:
    if fresh_mid is None:
        raise MissingRiskInput("fresh mid price is missing; fail closed")
    if approved_limit is None:
        raise MissingRiskInput("approved limit price is missing; fail closed")
    approved = float(approved_limit)
    fresh = float(fresh_mid)
    if side == "buy":
        if fresh > approved * (1.0 + LIMIT_TOLERANCE):
            raise MissingRiskInput("fresh mid moved beyond limit tolerance; fail closed")
        if fresh > approved:
            raise MissingRiskInput("rebound limit would be worse than the approved limit")
        return fresh
    if fresh < approved * (1.0 - LIMIT_TOLERANCE) or fresh < approved:
        raise MissingRiskInput("rebound limit would be worse than the approved limit")
    return fresh


def rebind_sell_limit(
    approved_limit: Optional[float], fresh_mid: Optional[float]
) -> float:
    return rebind_limit(approved_limit, fresh_mid, side="sell")


async def refresh_intent_for_submit(
    intent: OrderIntent,
    payload: dict[str, Any],
    option_client,
    stock_client,
    user_id: str,
    db,
) -> tuple[OrderIntent, Optional[float]]:
    approved_limit = payload.get("limit_price")
    if intent.intent_type in {"sell_put", "sell_call"} or (
        intent.intent_type in {"liquidate", "close_position"}
        and intent.strike is not None
    ):
        delta, quote_timestamp, fresh_mid = fetch_option_quote_details(
            option_client, intent.symbol
        )
    else:
        quote_timestamp, fresh_mid = fetch_stock_quote(stock_client, intent.symbol)
        delta = intent.delta
    earnings = await lookup_earnings_date_safe(user_id, intent.underlying, db)
    limit_price = rebind_limit(
        None if approved_limit in (None, "") else float(approved_limit),
        fresh_mid,
        side=intent.side,
    )
    refreshed = OrderIntent(
        user_id=intent.user_id,
        account_id=intent.account_id,
        symbol=intent.symbol,
        underlying=intent.underlying,
        side=intent.side,
        qty=intent.qty,
        intent_type=intent.intent_type,
        notional=intent.notional,
        idempotency_key=intent.idempotency_key,
        strike=intent.strike,
        delta=delta,
        quote_timestamp=quote_timestamp,
        earnings_date=earnings,
        paper=intent.paper,
        live_opt_in=intent.live_opt_in,
        limit_price=limit_price,
    )
    return refreshed, limit_price


BROKER_TO_LEDGER = {
    "filled": "filled",
    "canceled": "canceled",
    "cancelled": "canceled",
    "rejected": "rejected",
    "expired": "expired",
    "partially_filled": "partially_filled",
}


async def reconcile_submitted_orders(db, user_id: str) -> int:
    api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, db)
    if not is_paper:
        raise MissingRiskInput("live reconcile refused")
    trade, _option, _stock = create_alpaca_clients(api_key, secret_key, is_paper=True)
    rows = await db.fetch(
        """
        SELECT client_order_id, status
        FROM order_ledger
        WHERE user_id = $1
          AND status IN ('submitted', 'partially_filled', 'submitting')
        """,
        uuid.UUID(user_id),
    )
    updated = 0
    async with user_trading_lock(db, user_id):
        for row in rows or []:
            try:
                order = trade.get_order_by_client_id(row["client_order_id"])
            except Exception:
                continue
            if order is None:
                continue
            mapped = BROKER_TO_LEDGER.get(
                normalize_order_status(getattr(order, "status", ""))
            )
            if not mapped or mapped == row["status"]:
                continue
            fill_time = getattr(order, "filled_at", None)
            if mapped == "filled" and fill_time is None:
                fill_time = datetime.now(timezone.utc)
            result = await db.execute(
                """
                UPDATE order_ledger
                SET status = $3,
                    filled_at = CASE
                        WHEN $3 = 'filled' THEN COALESCE(filled_at, $5)
                        ELSE filled_at
                    END
                WHERE user_id = $1 AND client_order_id = $2 AND status = $4
                """,
                uuid.UUID(user_id),
                row["client_order_id"],
                mapped,
                row["status"],
                fill_time,
            )
            if result != "UPDATE 0":
                updated += 1
    return updated


async def lookup_earnings_date_safe(user_id: str, symbol: str, db):
    from apps.api.services.earnings import lookup_earnings_date

    return await lookup_earnings_date(user_id, symbol, db)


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
