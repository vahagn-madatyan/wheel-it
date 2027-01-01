"""Conservative Phase 0 risk defaults for the paper-trading beta.

These values gate every order. Screener presets may be looser for research;
the risk engine still fail-closes anything outside this config.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class RiskConfig:
    """Deterministic risk limits. All monetary values are USD."""

    paper_only: bool = True
    default_budget: float = 10_000.0
    max_contracts_per_symbol: int = 1
    max_open_positions: int = 5
    put_delta_min: float = 0.15
    put_delta_max: float = 0.25
    call_delta_min: float = 0.15
    call_delta_max: float = 0.25
    earnings_exclusion_days: int = 7
    daily_loss_limit: float = 200.0
    max_position_notional: float = 10_000.0
    max_daily_notional: float = 10_000.0
    quote_max_age_seconds: int = 900
    require_human_approval: bool = True
    auto_approve: bool = False
    auto_approve_max_notional: float = 2_000.0
    approval_ttl_seconds: int = 15 * 60
    live_trading_opt_in_default: bool = False


DEFAULT_RISK_CONFIG = RiskConfig()
