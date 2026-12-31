"""Tenant isolation helpers for the multi-user beta.

Every stored object is keyed by user_id. Lookups that present the wrong
user_id return nothing, even if the resource id is known.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Generic, Optional, TypeVar

T = TypeVar("T")


class TenantIsolationError(PermissionError):
    """Raised when a caller tries to read or write another tenant's data."""


@dataclass
class TenantStore(Generic[T]):
    _rows: dict[tuple[str, str], T] = field(default_factory=dict)

    def put(self, user_id: str, resource_id: str, value: T) -> None:
        if not user_id:
            raise TenantIsolationError("user_id is required")
        self._rows[(user_id, resource_id)] = value

    def get(self, user_id: str, resource_id: str) -> Optional[T]:
        return self._rows.get((user_id, resource_id))

    def require(self, user_id: str, resource_id: str) -> T:
        value = self.get(user_id, resource_id)
        if value is None:
            raise TenantIsolationError("resource not found for this user")
        return value

    def list_for_user(self, user_id: str) -> list[T]:
        return [v for (uid, _), v in self._rows.items() if uid == user_id]

    def delete(self, user_id: str, resource_id: str) -> None:
        self._rows.pop((user_id, resource_id), None)


@dataclass(frozen=True)
class AccountSettings:
    user_id: str
    account_id: str
    paper: bool = True
    live_trading_opt_in: bool = False
    budget: float = 10_000.0
    kill_switch: bool = False
