"""LLM stub spending cap and market-data redistribution flag."""

import pytest

from config.features import assert_market_data_share_allowed, market_data_share_allowed
from config.llm import LLMConfig
from core.llm import LLMClient, LLMError, StubLLMProvider, research_only_mcp_guard


class CostlyStub(StubLLMProvider):
    def estimate_cost_usd(self, prompt: str) -> float:
        return 0.75


def test_llm_disabled_by_default():
    client = LLMClient()
    with pytest.raises(LLMError, match="disabled"):
        client.complete("hello", user_id="u1")


def test_per_user_spending_cap():
    cfg = LLMConfig(enabled=True, per_user_spending_cap_usd=1.00)
    client = LLMClient(provider=CostlyStub(), config=cfg)
    client.complete("one", user_id="u1")
    with pytest.raises(LLMError, match="spending cap"):
        client.complete("two", user_id="u1")
    # A different user has a separate cap.
    client.complete("one", user_id="u2")


def test_market_data_sharing_default_off():
    assert market_data_share_allowed() is False
    with pytest.raises(PermissionError, match="not licensed"):
        assert_market_data_share_allowed()


def test_mcp_cannot_place_orders():
    research_only_mcp_guard("get_quote")
    with pytest.raises(PermissionError, match="never place orders"):
        research_only_mcp_guard("submit_order")
