"""Provider-agnostic LLM layer.

Phase 0 ships a stub provider. Real providers can be added later without
changing call sites. Every call is checked against a per-user spending cap.
MCP servers, if added later, may only be used for research and must never
place orders.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol

from config.llm import DEFAULT_LLM_CONFIG, LLMConfig


class LLMError(RuntimeError):
    """Raised when an LLM call is refused."""


class LLMProvider(Protocol):
    name: str

    def complete(self, prompt: str, *, user_id: str) -> str:
        ...

    def estimate_cost_usd(self, prompt: str) -> float:
        ...


@dataclass
class SpendLedger:
    cap_usd: float
    _spent: dict[str, float] = field(default_factory=dict)

    def spent(self, user_id: str) -> float:
        return self._spent.get(user_id, 0.0)

    def charge(self, user_id: str, amount: float) -> None:
        if amount < 0:
            raise LLMError("spend amount must be non-negative")
        new_total = self.spent(user_id) + amount
        if new_total > self.cap_usd:
            raise LLMError(
                f"per-user LLM spending cap exceeded "
                f"({new_total:.4f} > {self.cap_usd:.4f})"
            )
        self._spent[user_id] = new_total


class StubLLMProvider:
    name = "stub"

    def complete(self, prompt: str, *, user_id: str) -> str:
        return f"[stub:{user_id}] {prompt[:80]}"

    def estimate_cost_usd(self, prompt: str) -> float:
        return 0.0


class LLMClient:
    def __init__(
        self,
        provider: LLMProvider | None = None,
        config: LLMConfig | None = None,
        spend: SpendLedger | None = None,
    ) -> None:
        self.config = config or DEFAULT_LLM_CONFIG
        self.provider = provider or StubLLMProvider()
        self.spend = spend or SpendLedger(self.config.per_user_spending_cap_usd)

    def complete(self, prompt: str, *, user_id: str) -> str:
        if not self.config.enabled:
            raise LLMError("LLM layer is disabled")
        cost = self.provider.estimate_cost_usd(prompt)
        self.spend.charge(user_id, cost)
        return self.provider.complete(prompt, user_id=user_id)


def research_only_mcp_guard(action: str) -> None:
    """MCP tools may research; they must never place or cancel orders."""
    forbidden = {
        "place_order",
        "submit_order",
        "cancel_order",
        "liquidate",
        "close_position",
        "market_sell",
    }
    if action in forbidden:
        raise PermissionError(
            "MCP servers may only be used for research and must never place orders"
        )
