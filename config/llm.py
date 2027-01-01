"""Provider-agnostic LLM settings.

No LLM runtime is wired yet. These defaults exist so later agent work has a
spending cap and a single configuration surface.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class LLMConfig:
    provider: str = "stub"
    model: str = "stub-model"
    per_user_spending_cap_usd: float = 1.00
    enabled: bool = False


DEFAULT_LLM_CONFIG = LLMConfig()
