"""Order ledger with unique client order IDs.

Retries that reuse an idempotency key return the existing row and never
create a second submission record.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional


class DuplicateClientOrderId(RuntimeError):
    """Raised when a client order id is reused with a different payload."""


@dataclass
class LedgerEntry:
    client_order_id: str
    user_id: str
    account_id: str
    symbol: str
    intent_type: str
    qty: int
    notional: float
    status: str
    created_at: datetime
    submitted_at: Optional[datetime] = None
    broker_order_id: Optional[str] = None
    approval_id: Optional[str] = None
    reject_reasons: list[str] = field(default_factory=list)
    intent_payload: Optional[dict[str, Any]] = None


class OrderLedger:
    """In-memory ledger keyed by (user_id, client_order_id)."""

    def __init__(self) -> None:
        self._entries: dict[tuple[str, str], LedgerEntry] = {}

    def get(self, user_id: str, client_order_id: str) -> Optional[LedgerEntry]:
        return self._entries.get((user_id, client_order_id))

    def list_for_user(self, user_id: str) -> list[LedgerEntry]:
        return [e for (uid, _), e in self._entries.items() if uid == user_id]

    def list_by_status(
        self, status: str, *, user_id: Optional[str] = None
    ) -> list[LedgerEntry]:
        rows = [e for e in self._entries.values() if e.status == status]
        if user_id is not None:
            rows = [e for e in rows if e.user_id == user_id]
        return rows

    def reserve(self, entry: LedgerEntry) -> tuple[LedgerEntry, bool]:
        """Insert a new row or return the existing one.

        Returns:
            (entry, created) where created is False on an idempotent replay.
        """
        key = (entry.user_id, entry.client_order_id)
        existing = self._entries.get(key)
        if existing is not None:
            if (
                existing.symbol != entry.symbol
                or existing.qty != entry.qty
                or existing.intent_type != entry.intent_type
                or existing.account_id != entry.account_id
            ):
                raise DuplicateClientOrderId(
                    f"client_order_id {entry.client_order_id} already used "
                    "with a different order payload"
                )
            return existing, False
        self._entries[key] = entry
        return entry, True

    def mark_submitted(
        self,
        user_id: str,
        client_order_id: str,
        broker_order_id: str,
        submitted_at: Optional[datetime] = None,
    ) -> LedgerEntry:
        entry = self._require(user_id, client_order_id)
        if entry.status == "submitted":
            return entry
        entry.status = "submitted"
        entry.broker_order_id = broker_order_id
        entry.submitted_at = submitted_at or datetime.now(timezone.utc)
        return entry

    def mark_status(self, user_id: str, client_order_id: str, status: str) -> LedgerEntry:
        entry = self._require(user_id, client_order_id)
        entry.status = status
        return entry

    def _require(self, user_id: str, client_order_id: str) -> LedgerEntry:
        entry = self.get(user_id, client_order_id)
        if entry is None:
            raise KeyError(f"ledger entry not found: {user_id}/{client_order_id}")
        return entry
