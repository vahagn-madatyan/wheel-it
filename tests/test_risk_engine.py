"""Deterministic risk engine conservative defaults and fail-closed behavior."""

from datetime import date, timedelta

from core.risk_engine import RiskEngine
from tests.phase0_helpers import NOW, valid_context, valid_put_intent


def test_valid_put_is_allowed():
    decision = RiskEngine().evaluate(valid_put_intent(), valid_context())
    assert decision.allowed, decision.reasons


def test_delta_outside_range_rejected():
    decision = RiskEngine().evaluate(valid_put_intent(delta=-0.40), valid_context())
    assert not decision.allowed
    assert any("delta" in r for r in decision.reasons)


def test_missing_delta_fail_closed():
    decision = RiskEngine().evaluate(valid_put_intent(delta=None), valid_context())
    assert not decision.allowed
    assert any("missing" in r for r in decision.reasons)


def test_missing_earnings_fail_closed():
    decision = RiskEngine().evaluate(
        valid_put_intent(earnings_date=None), valid_context()
    )
    assert not decision.allowed


def test_earnings_within_seven_days_rejected():
    decision = RiskEngine().evaluate(
        valid_put_intent(earnings_date=date(2026, 6, 18)), valid_context()
    )
    assert not decision.allowed
    assert any("earnings" in r for r in decision.reasons)


def test_stale_quote_fail_closed():
    decision = RiskEngine().evaluate(
        valid_put_intent(quote_timestamp=NOW - timedelta(hours=2)),
        valid_context(),
    )
    assert not decision.allowed
    assert any("stale" in r for r in decision.reasons)


def test_missing_quote_fail_closed():
    decision = RiskEngine().evaluate(
        valid_put_intent(quote_timestamp=None), valid_context()
    )
    assert not decision.allowed


def test_missing_daily_pnl_fail_closed():
    decision = RiskEngine().evaluate(valid_put_intent(), valid_context(daily_pnl=None))
    assert not decision.allowed


def test_daily_loss_kill_switch():
    decision = RiskEngine().evaluate(
        valid_put_intent(), valid_context(daily_pnl=-250.0)
    )
    assert not decision.allowed
    assert any("daily-loss" in r for r in decision.reasons)


def test_max_open_positions():
    decision = RiskEngine().evaluate(
        valid_put_intent(), valid_context(open_positions=5)
    )
    assert not decision.allowed


def test_max_contracts_per_symbol():
    decision = RiskEngine().evaluate(
        valid_put_intent(qty=2), valid_context()
    )
    assert not decision.allowed


def test_max_position_notional():
    decision = RiskEngine().evaluate(
        valid_put_intent(strike=150.0, notional=15_000.0), valid_context()
    )
    assert not decision.allowed


def test_max_daily_notional():
    decision = RiskEngine().evaluate(
        valid_put_intent(), valid_context(daily_notional_used=9_000.0)
    )
    assert not decision.allowed


def test_budget_default_cap():
    decision = RiskEngine().evaluate(
        valid_put_intent(),
        valid_context(budget_remaining=1_000.0),
    )
    assert not decision.allowed


def test_live_intent_rejected_when_paper_only():
    decision = RiskEngine().evaluate(
        valid_put_intent(paper=False, live_opt_in=True),
        valid_context(paper_account=False, live_opt_in=True),
    )
    assert not decision.allowed
    assert any("paper_only" in r or "live" in r for r in decision.reasons)
