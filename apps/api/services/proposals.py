"""Server-built order proposals.

The client may only reference a proposal id. Intent type, side, quantity,
and prices are authored here from screen results, wheel state, and held
positions.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Optional

from apps.api.services.trading import parse_contract
from core.utils import parse_option_symbol


class ProposalError(ValueError):
    """Raised when a proposal cannot be built or used."""


OPENING_RIGHT = {"sell_put": "P", "sell_call": "C"}
CLOSE_INTENTS = {"liquidate", "close_position"}


@dataclass
class OrderProposal:
    proposal_id: str
    user_id: str
    intent_type: str
    symbol: str
    underlying: str
    side: str
    qty: int
    strike: Optional[float]
    expiry: str
    limit_price: Optional[float] = None
    created_at: float = field(default_factory=time.time)


class ProposalStore:
    """In-memory proposals keyed by proposal_id and scoped to a user."""

    def __init__(self) -> None:
        self._proposals: dict[str, OrderProposal] = {}

    def add(self, proposal: OrderProposal) -> OrderProposal:
        self._proposals[proposal.proposal_id] = proposal
        return proposal

    def get(self, proposal_id: str) -> Optional[OrderProposal]:
        return self._proposals.get(proposal_id)

    def list_for_user(self, user_id: str) -> list[OrderProposal]:
        return [p for p in self._proposals.values() if p.user_id == user_id]


def _position_rows(positions) -> list:
    if positions is None:
        return []
    if isinstance(positions, (list, tuple)):
        return list(positions)
    try:
        return list(positions)
    except TypeError:
        return []


def position_qty(positions, symbol: str) -> int:
    for pos in _position_rows(positions):
        if str(getattr(pos, "symbol", "")) == symbol:
            return int(float(pos.qty))
    return 0


def held_position(positions, symbol: str) -> bool:
    return position_qty(positions, symbol) != 0


def long_shares(positions, underlying: str) -> int:
    qty = 0
    for pos in _position_rows(positions):
        if str(getattr(pos, "symbol", "")) != underlying:
            continue
        asset = str(getattr(pos, "asset_class", "")).lower()
        if "option" in asset:
            continue
        qty += int(float(pos.qty))
    return qty


def require_opening_right(intent_type: str, symbol: str) -> tuple[str, str, float, str]:
    if intent_type not in OPENING_RIGHT:
        raise ProposalError(f"unsupported opening intent: {intent_type}")
    try:
        underlying, right, strike, expiry = parse_contract(symbol)
    except ValueError as exc:
        raise ProposalError(str(exc)) from exc
    expected = OPENING_RIGHT[intent_type]
    if right != expected:
        raise ProposalError(
            f"{intent_type} requires a {expected} contract; {symbol} is {right}"
        )
    return underlying, right, strike, expiry


def build_opening_proposal(
    *,
    user_id: str,
    intent_type: str,
    symbol: str,
    underlying: str,
    positions,
    limit_price: Optional[float] = None,
) -> OrderProposal:
    parsed_underlying, _right, strike, expiry = require_opening_right(
        intent_type, symbol
    )
    if parsed_underlying != underlying:
        raise ProposalError("symbol underlying does not match proposal")
    if intent_type == "sell_call" and long_shares(positions, underlying) < 100:
        raise ProposalError("covered call requires 100 held shares")
    return OrderProposal(
        proposal_id=uuid.uuid4().hex,
        user_id=user_id,
        intent_type=intent_type,
        symbol=symbol,
        underlying=underlying,
        side="sell",
        qty=1,
        strike=strike,
        expiry=expiry,
        limit_price=limit_price,
    )


def build_close_proposal(
    *,
    user_id: str,
    symbol: str,
    positions,
    limit_price: Optional[float] = None,
) -> OrderProposal:
    signed = position_qty(positions, symbol)
    qty = abs(signed)
    if qty <= 0:
        raise ProposalError(f"position {symbol} is not held")
    side = "buy" if signed < 0 else "sell"
    underlying = symbol
    strike = None
    expiry = ""
    try:
        underlying, _right, strike = parse_option_symbol(symbol)
        expiry = symbol[len(underlying) : len(underlying) + 6]
    except ValueError:
        underlying = symbol
    return OrderProposal(
        proposal_id=uuid.uuid4().hex,
        user_id=user_id,
        intent_type="liquidate",
        symbol=symbol,
        underlying=underlying,
        side=side,
        qty=qty,
        strike=strike,
        expiry=expiry,
        limit_price=limit_price,
    )


def proposal_to_dict(proposal: OrderProposal) -> dict[str, Any]:
    return {
        "proposal_id": proposal.proposal_id,
        "intent_type": proposal.intent_type,
        "symbol": proposal.symbol,
        "underlying": proposal.underlying,
        "side": proposal.side,
        "qty": proposal.qty,
        "strike": proposal.strike,
        "limit_price": proposal.limit_price,
    }
