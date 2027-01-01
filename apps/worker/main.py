"""Submit human-approved paper orders through the order gateway.

The worker never talks to a live brokerage endpoint. Approved rows are
submitted only through ``OrderGateway.submit_approved_order``, which
re-checks kill switches, approval status and expiry, risk, paper mode,
and live opt-in, and marks the ledger row ``submitting`` before the
broker call. On startup, ``reconcile_submitting_orders`` looks up
in-flight rows by client_order_id and never resubmits them.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import datetime, timezone

import asyncpg

from apps.api.services.key_retrieval import retrieve_alpaca_keys
from apps.api.services.clients import create_alpaca_clients
from apps.api.services.trading import (
    MissingRiskInput,
    apply_reserved_exposure,
    broker_context,
    intent_from_payload,
    load_gateway,
    persist_gateway,
    reconcile_submitted_orders,
    refresh_intent_for_submit,
    user_trading_lock,
)
from core.broker.endpoints import assert_not_live_url
from core.order_gateway import OrderGatewayError
from core.secrets import install_redacting_filter

logger = logging.getLogger("wheel_it.worker")
install_redacting_filter(logging.getLogger())


def _payload(raw):
    if isinstance(raw, str):
        return json.loads(raw)
    return raw


async def reconcile_on_startup(pool: asyncpg.Pool) -> int:
    reconciled = 0
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT DISTINCT user_id
            FROM order_ledger
            WHERE status = 'submitting'
            """
        )
        for row in rows:
            user_id = str(row["user_id"])
            api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, conn)
            if not is_paper:
                logger.warning("refusing live reconcile for user")
                continue
            async with user_trading_lock(conn, user_id):
                gateway = await load_gateway(conn, user_id, api_key, secret_key)
                results = gateway.reconcile_submitting_orders(
                    user_id=user_id, now=datetime.now(timezone.utc)
                )
                await persist_gateway(conn, user_id, gateway)
            reconciled += len(results)
            reconciled += await reconcile_submitted_orders(conn, user_id)
            logger.info(
                "reconciled submitting orders",
                extra={"user_id": user_id, "count": len(results)},
            )
    return reconciled


async def reconcile_open_ledger_orders(pool: asyncpg.Pool) -> int:
    reconciled = 0
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT DISTINCT user_id
            FROM order_ledger
            WHERE status IN ('submitted', 'partially_filled', 'submitting')
            """
        )
        for row in rows:
            try:
                reconciled += await reconcile_submitted_orders(conn, str(row["user_id"]))
            except Exception as exc:
                logger.warning("broker status reconcile failed: %s", exc)
    return reconciled


async def submit_approved(pool: asyncpg.Pool) -> int:
    submitted = 0
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT user_id, client_order_id, approval_id, intent_payload
            FROM order_ledger
            WHERE status = 'approved'
            ORDER BY created_at
            """
        )
        for row in rows:
            user_id = str(row["user_id"])
            payload = _payload(row["intent_payload"])
            if not payload:
                logger.warning("approved order missing intent payload")
                continue
            intent = intent_from_payload(payload)
            approval_id = str(row["approval_id"]) if row["approval_id"] else None
            if not approval_id:
                logger.warning("approved order missing approval id")
                continue
            try:
                api_key, secret_key, positions, context, account_id, option_client, stock_client = (
                    await broker_context(
                        conn,
                        user_id,
                        exclude_client_order_id=intent.idempotency_key,
                    )
                )
                intent, fresh_limit = await refresh_intent_for_submit(
                    intent,
                    payload,
                    option_client,
                    stock_client,
                    user_id,
                    conn,
                )
                payload["limit_price"] = fresh_limit
                payload["delta"] = intent.delta
                payload["quote_timestamp"] = (
                    intent.quote_timestamp.isoformat()
                    if intent.quote_timestamp
                    else None
                )
                payload["earnings_date"] = (
                    intent.earnings_date.isoformat() if intent.earnings_date else None
                )
            except (MissingRiskInput, Exception) as exc:
                logger.warning("worker refused submit: %s", exc)
                continue
            async with user_trading_lock(conn, user_id):
                context.now = datetime.now(timezone.utc)
                trade_client, _option, _stock = create_alpaca_clients(
                    api_key, secret_key, is_paper=True
                )
                await apply_reserved_exposure(
                    conn,
                    user_id,
                    account_id,
                    context,
                    positions,
                    intent.underlying,
                    exclude_client_order_id=intent.idempotency_key,
                    trade_client=trade_client,
                )
                gateway = await load_gateway(conn, user_id, api_key, secret_key)
                try:
                    result = gateway.submit_approved_order(
                        user_id=user_id,
                        approval_id=approval_id,
                        intent=intent,
                        context=context,
                        now=datetime.now(timezone.utc),
                    )
                except OrderGatewayError as exc:
                    logger.warning("worker submit refused: %s", exc)
                    continue
                if result.status == "rejected":
                    gateway.ledger.mark_status(
                        user_id, intent.idempotency_key, "rejected"
                    )
                    entry = gateway.ledger.get(user_id, intent.idempotency_key)
                    if entry is not None and result.reasons:
                        entry.reject_reasons = list(result.reasons)
                await persist_gateway(conn, user_id, gateway, intent)
            if result.status == "submitted":
                submitted += 1
                logger.info(
                    "submitted approved order",
                    extra={"user_id": user_id, "client_order_id": intent.idempotency_key},
                )
            elif result.status == "rejected":
                logger.warning("approved order rejected at submit: %s", result.reasons)
    return submitted


async def run_forever() -> None:
    assert_not_live_url(os.environ.get("ALPACA_TRADING_BASE_URL"))
    assert_not_live_url(os.environ.get("ALPACA_BASE_URL"))
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        raise SystemExit("DATABASE_URL is required")
    pool = await asyncpg.create_pool(dsn, min_size=1, max_size=4)
    logger.info("worker started in paper mode")
    try:
        await reconcile_on_startup(pool)
        while True:
            try:
                await submit_approved(pool)
                await reconcile_open_ledger_orders(pool)
            except Exception:
                logger.exception("worker loop error")
            await asyncio.sleep(float(os.environ.get("WORKER_POLL_SECONDS", "1")))
    finally:
        await pool.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    asyncio.run(run_forever())


if __name__ == "__main__":
    main()
