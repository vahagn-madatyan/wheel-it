"""CLI wiring for the order gateway.

The strategy CLI no longer talks to broker order APIs. It builds intents,
asks the gateway to queue them, and only submits after human approval.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import asdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Optional

from config.risk import DEFAULT_RISK_CONFIG
from core.approval import ApprovalStore
from core.broker.fake import FakeBrokerAdapter
from core.kill_switch import KillSwitchRegistry
from core.ledger import OrderLedger
from core.order_gateway import GatewayResult, OrderGateway
from core.broker.base import BrokerPosition
from core.risk_engine import OrderIntent, RiskContext, RiskEngine
from core.utils import parse_option_symbol

STATE_PATH = Path("logs/gateway_state.json")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_client_order_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:16]}"


def build_cli_gateway(paper: bool = True) -> OrderGateway:
    """Build a gateway bound to a fake paper broker for the local CLI beta.

    The hosted app will inject a real Alpaca adapter later. Phase 0 keeps
    the CLI on a fake adapter so a local run cannot place a live order.
    """
    adapter = FakeBrokerAdapter(paper=paper)
    return OrderGateway(
        adapter,
        risk_engine=RiskEngine(DEFAULT_RISK_CONFIG),
        ledger=OrderLedger(),
        approvals=ApprovalStore(DEFAULT_RISK_CONFIG),
        kill_switches=KillSwitchRegistry(),
        config=DEFAULT_RISK_CONFIG,
    )


def broker_positions_from_client(positions) -> list[BrokerPosition]:
    """Normalize BrokerClient positions for the CLI gateway adapter."""
    converted: list[BrokerPosition] = []
    for pos in positions:
        converted.append(
            BrokerPosition(
                symbol=str(pos.symbol),
                qty=str(pos.qty),
                asset_class=str(getattr(pos, "asset_class", "")),
                avg_entry_price=float(getattr(pos, "avg_entry_price", 0) or 0),
            )
        )
    return converted


def sync_cli_positions(gateway: OrderGateway, positions) -> list[BrokerPosition]:
    """Copy live broker positions onto the CLI fake adapter before queueing."""
    converted = broker_positions_from_client(positions)
    setter = getattr(gateway.adapter, "set_positions", None)
    if setter is not None:
        setter(converted)
    return converted


def contracts_on_underlying(positions, underlying: str) -> int:
    """Count open option contracts for one underlying."""
    count = 0
    for pos in positions:
        symbol = str(pos.symbol)
        try:
            parsed_underlying, _right, _strike = parse_option_symbol(symbol)
        except ValueError:
            continue
        if parsed_underlying == underlying:
            count += abs(int(float(pos.qty)))
    return count


def default_risk_context(
    *,
    open_positions: int,
    contracts_on_symbol: int,
    daily_notional_used: float,
    budget_remaining: float,
    daily_pnl: Optional[float],
    paper_account: bool = True,
    live_opt_in: bool = False,
    now: Optional[datetime] = None,
) -> RiskContext:
    return RiskContext(
        open_positions=open_positions,
        contracts_on_symbol=contracts_on_symbol,
        daily_pnl=daily_pnl,
        daily_notional_used=daily_notional_used,
        budget_remaining=budget_remaining,
        now=now or utcnow(),
        paper_account=paper_account,
        live_opt_in=live_opt_in,
    )


def put_intent(
    *,
    user_id: str,
    account_id: str,
    symbol: str,
    underlying: str,
    strike: float,
    delta: Optional[float],
    earnings_date: Optional[date],
    quote_timestamp: Optional[datetime],
    paper: bool = True,
    live_opt_in: bool = False,
    idempotency_key: Optional[str] = None,
) -> OrderIntent:
    return OrderIntent(
        user_id=user_id,
        account_id=account_id,
        symbol=symbol,
        underlying=underlying,
        side="sell",
        qty=1,
        intent_type="sell_put",
        notional=100.0 * float(strike),
        idempotency_key=idempotency_key or new_client_order_id("put"),
        strike=strike,
        delta=delta,
        quote_timestamp=quote_timestamp,
        earnings_date=earnings_date,
        paper=paper,
        live_opt_in=live_opt_in,
        limit_price=1.25,
    )


def call_intent(
    *,
    user_id: str,
    account_id: str,
    symbol: str,
    underlying: str,
    strike: float,
    delta: Optional[float],
    earnings_date: Optional[date],
    quote_timestamp: Optional[datetime],
    paper: bool = True,
    live_opt_in: bool = False,
    idempotency_key: Optional[str] = None,
) -> OrderIntent:
    return OrderIntent(
        user_id=user_id,
        account_id=account_id,
        symbol=symbol,
        underlying=underlying,
        side="sell",
        qty=1,
        intent_type="sell_call",
        notional=100.0 * float(strike),
        idempotency_key=idempotency_key or new_client_order_id("call"),
        strike=strike,
        delta=delta,
        quote_timestamp=quote_timestamp,
        earnings_date=earnings_date,
        paper=paper,
        live_opt_in=live_opt_in,
        limit_price=1.25,
    )


def liquidation_intent(
    *,
    user_id: str,
    account_id: str,
    symbol: str,
    quote_timestamp: Optional[datetime],
    paper: bool = True,
    live_opt_in: bool = False,
    idempotency_key: Optional[str] = None,
) -> OrderIntent:
    return OrderIntent(
        user_id=user_id,
        account_id=account_id,
        symbol=symbol,
        underlying=symbol,
        side="buy",
        limit_price=1.25,
        qty=1,
        intent_type="liquidate",
        notional=0.0,
        idempotency_key=idempotency_key or new_client_order_id("liq"),
        quote_timestamp=quote_timestamp,
        paper=paper,
        live_opt_in=live_opt_in,
    )


def persist_pending(result: GatewayResult, intent: OrderIntent, path: Path = STATE_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    state: dict = {"pending": {}}
    if path.exists():
        try:
            state = json.loads(path.read_text())
        except json.JSONDecodeError:
            state = {"pending": {}}
    if result.approval_id:
        payload = asdict(intent)
        if intent.earnings_date is not None:
            payload["earnings_date"] = intent.earnings_date.isoformat()
        if intent.quote_timestamp is not None:
            payload["quote_timestamp"] = intent.quote_timestamp.isoformat()
        state.setdefault("pending", {})[result.approval_id] = payload
        path.write_text(json.dumps(state, indent=2))
