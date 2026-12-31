"""Submit human-approved paper orders through the order gateway.

The worker never talks to a live brokerage endpoint. It polls the ledger for
approved rows and submits them with the same gateway the API uses.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import datetime, timezone

import asyncpg

from apps.api.services.trading import intent_from_payload, load_gateway, persist_gateway
from core.broker.endpoints import assert_not_live_url
from core.order_gateway import OrderGatewayError
from core.secrets import install_redacting_filter

logger = logging.getLogger("wheel_it.worker")
install_redacting_filter(logging.getLogger())


async def submit_approved(pool: asyncpg.Pool) -> int:
    submitted = 0
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT user_id, client_order_id, intent_payload
            FROM order_ledger
            WHERE status = 'approved'
            ORDER BY created_at
            """
        )
        for row in rows:
            user_id = str(row["user_id"])
            payload = row["intent_payload"]
            if isinstance(payload, str):
                payload = json.loads(payload)
            if not payload:
                logger.warning("approved order missing intent payload")
                continue
            intent = intent_from_payload(payload)
            from apps.api.services.key_retrieval import retrieve_alpaca_keys

            api_key, secret_key, is_paper = await retrieve_alpaca_keys(user_id, conn)
            if not is_paper:
                logger.warning("refusing live order for user")
                continue
            gateway = await load_gateway(conn, user_id, api_key, secret_key)
            approval_id = None
            entry = gateway.ledger.get(user_id, intent.idempotency_key)
            if entry is not None:
                approval_id = entry.approval_id
            if not approval_id:
                continue
            try:
                # Approval is already granted; submit through the gateway.
                result = gateway._submit(
                    intent,
                    entry,
                    datetime.now(timezone.utc),
                )
            except OrderGatewayError as exc:
                logger.warning("worker submit refused: %s", exc)
                continue
            await persist_gateway(conn, user_id, gateway, intent)
            if result.status == "submitted":
                submitted += 1
                logger.info(
                    "submitted approved order",
                    extra={"user_id": user_id, "client_order_id": intent.idempotency_key},
                )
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
        while True:
            try:
                await submit_approved(pool)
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
