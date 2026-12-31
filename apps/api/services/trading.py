"""Hosted trading helpers: persist gateway state and talk to the paper broker."""

from __future__ import annotations

import json
import os
import uuid
from datetime import date, datetime, timedelta, timezone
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
from core.utils import parse_option_symbol


def default_earnings_date() -> date:
    raw = os.environ.get("WHEELIT_DEFAULT_EARNINGS_DATE")
    if raw:
        return date.fromisoformat(raw)
    return date.today() + timedelta(days=60)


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
                reject_reasons=list(row["reject_reasons"] or []),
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

    settings = await db.fetchrow(
        """
        SELECT account_id, kill_switch FROM account_settings
        WHERE user_id = $1
        ORDER BY updated_at DESC LIMIT 1
        """,
        uuid.UUID(user_id),
    )
    if settings and settings["kill_switch"]:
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
        payload = None
        if intent and intent.idempotency_key == entry.client_order_id:
            payload = _intent_to_payload(intent)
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


def _intent_to_payload(intent: OrderIntent) -> dict[str, Any]:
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
        "delta": intent.delta,
        "quote_timestamp": intent.quote_timestamp.isoformat() if intent.quote_timestamp else None,
        "earnings_date": intent.earnings_date.isoformat() if intent.earnings_date else None,
        "paper": intent.paper,
        "live_opt_in": intent.live_opt_in,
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


async def broker_context(db, user_id: str) -> tuple[str, str, Any, RiskContext, str]:
    api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, db)
    if not is_paper:
        raise LiveEndpointRefused("live trading requires explicit per-account opt-in")
    trade, _, _ = create_alpaca_clients(api_key, secret_key, is_paper=True)
    account = trade.get_account()
    positions = trade.get_all_positions()
    account_id = str(account.id)
    await ensure_profile(db, user_id)
    await db.execute(
        """
        INSERT INTO account_settings (user_id, account_id, paper, live_trading_opt_in)
        VALUES ($1, $2, true, false)
        ON CONFLICT (user_id, account_id) DO NOTHING
        """,
        uuid.UUID(user_id),
        account_id,
    )
    context = RiskContext(
        open_positions=len(positions),
        contracts_on_symbol=0,
        daily_pnl=0.0,
        daily_notional_used=0.0,
        budget_remaining=10_000.0,
        now=datetime.now(timezone.utc),
        paper_account=True,
        live_opt_in=False,
    )
    return api_key, secret_key, positions, context, account_id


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
