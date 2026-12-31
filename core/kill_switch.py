"""Global and per-account kill switches. Fail closed when tripped."""

from __future__ import annotations

from dataclasses import dataclass, field


class KillSwitchTripped(RuntimeError):
    """Raised when a global or per-account kill switch blocks trading."""


@dataclass
class KillSwitchRegistry:
    """In-memory kill switches. Hosted deployments will persist these later."""

    global_tripped: bool = False
    global_reason: str = ""
    _accounts: dict[str, str] = field(default_factory=dict)

    def trip_global(self, reason: str = "global kill switch") -> None:
        self.global_tripped = True
        self.global_reason = reason

    def clear_global(self) -> None:
        self.global_tripped = False
        self.global_reason = ""

    def trip_account(self, account_id: str, reason: str = "account kill switch") -> None:
        self._accounts[account_id] = reason

    def clear_account(self, account_id: str) -> None:
        self._accounts.pop(account_id, None)

    def account_tripped(self, account_id: str) -> bool:
        return account_id in self._accounts

    def assert_clear(self, account_id: str) -> None:
        if self.global_tripped:
            raise KillSwitchTripped(
                f"Global kill switch is tripped: {self.global_reason or 'no reason given'}"
            )
        if account_id in self._accounts:
            raise KillSwitchTripped(
                f"Account kill switch is tripped for {account_id}: {self._accounts[account_id]}"
            )
