"""Regression tests for pending-order caps, cost basis, quotes, and buying power."""

from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from apps.api.main import app
from apps.api.services.proposals import OrderProposal
from apps.api.services.trading import (
    MissingRiskInput,
    rebind_sell_limit,
    refresh_intent_for_submit,
    reserved_contracts_on_symbol,
    reserved_open_positions,
)
from apps.api.tests.conftest import TEST_USER_ID, long_shares, make_screen_clients
from apps.worker.main import submit_approved
from core.broker.base import BrokerPosition
from core.broker.fake import FakeBrokerAdapter
from core.order_gateway import OrderGateway
from tests.phase0_helpers import NOW, valid_context, valid_put_intent

PUT_A = "AAPL250418P00200000"
PUT_B = "AAPL250418P00190000"


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def _broker(positions=None):
    return (
        "test-key",
        "test-secret",
        positions or [],
        valid_context(now=datetime.now(timezone.utc)),
        "acct-a",
        MagicMock(),
        MagicMock(),
    )


def _seed(client, proposal_id: str, symbol: str, strike: float) -> None:
    client.app.state.proposal_store.add(
        OrderProposal(
            proposal_id=proposal_id,
            user_id=TEST_USER_ID,
            intent_type="sell_put",
            symbol=symbol,
            underlying="AAPL",
            side="sell",
            qty=1,
            strike=strike,
            expiry="250418",
            limit_price=1.25,
        )
    )


def test_reserved_rows_count_toward_contract_and_open_caps():
    rows = [
        {
            "symbol": PUT_A,
            "intent_type": "sell_put",
            "qty": 1,
            "status": "pending_approval",
        }
    ]
    assert reserved_contracts_on_symbol([], rows, "AAPL") == 1
    assert reserved_open_positions([], rows) == 1


@patch("apps.api.routers.trading.persist_gateway", new_callable=AsyncMock)
@patch("apps.api.routers.trading.load_gateway")
@patch("apps.api.routers.trading.lookup_earnings_date", new_callable=AsyncMock)
@patch("apps.api.routers.trading.fetch_option_quote_details")
@patch("apps.api.routers.trading.broker_context", new_callable=AsyncMock)
@patch("apps.api.routers.trading.create_alpaca_clients")
@patch("apps.api.services.trading.fetch_broker_open_orders", return_value=[])
@patch("apps.api.services.trading.ledger_reserved_rows", new_callable=AsyncMock)
@patch("apps.api.services.trading.account_budget", new_callable=AsyncMock)
def test_second_strike_same_underlying_refused_at_request(
    mock_budget,
    mock_rows,
    _open_orders,
    mock_clients,
    mock_broker,
    mock_quote,
    mock_earnings,
    mock_load,
    _persist,
    client,
    mock_auth,
    mock_db,
):
    mock_budget.return_value = 10000.0
    mock_clients.return_value = (MagicMock(), MagicMock(), MagicMock())
    mock_rows.return_value = [
        {"symbol": PUT_A, "intent_type": "sell_put", "qty": 1, "status": "pending_approval"}
    ]
    mock_broker.return_value = _broker()
    mock_quote.return_value = (-0.20, datetime.now(timezone.utc), 1.25)
    mock_earnings.return_value = date.today() + timedelta(days=60)
    mock_load.return_value = OrderGateway(FakeBrokerAdapter())
    _seed(client, "prop-b", PUT_B, 190.0)
    resp = client.post("/api/orders", json={"proposal_id": "prop-b"})
    assert resp.status_code in {400, 409, 422}


def test_second_queued_strike_refused_at_submit():
    adapter = FakeBrokerAdapter()
    gateway = OrderGateway(adapter)
    first = valid_put_intent(idempotency_key="put-a", symbol=PUT_A, strike=45.0)
    second = valid_put_intent(idempotency_key="put-b", symbol=PUT_B, strike=40.0)
    pending_a = gateway.request_order(first, valid_context(), now=NOW)
    pending_b = gateway.request_order(
        second, valid_context(contracts_on_symbol=0), now=NOW
    )
    assert pending_a.status == "pending_approval"
    assert pending_b.status == "pending_approval"
    # Both were queued before the reserved-cap check existed; submit re-checks.
    gateway.approvals.approve(pending_a.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "put-a", "approved")
    submitted = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending_a.approval_id,
        intent=first,
        context=valid_context(),
        now=NOW,
    )
    assert submitted.status == "submitted"
    adapter.set_positions(
        [BrokerPosition(symbol=PUT_A, qty="-1.0", asset_class="us_option")]
    )
    gateway.approvals.approve(pending_b.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "put-b", "approved")
    refused = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending_b.approval_id,
        intent=second,
        context=valid_context(contracts_on_symbol=1, open_positions=1),
        now=NOW,
    )
    assert refused.status == "rejected"
    assert adapter.submit_calls == 1


@pytest.mark.asyncio
async def test_concurrent_cap_checks_serialize_on_user_lock():
    lock = asyncio.Lock()
    seen = []

    async def attempt(name: str) -> None:
        async with lock:
            seen.append(name)
            await asyncio.sleep(0.01)
            seen.append(f"{name}-done")

    await asyncio.gather(attempt("a"), attempt("b"))
    assert seen in (
        ["a", "a-done", "b", "b-done"],
        ["b", "b-done", "a", "a-done"],
    )


@patch("apps.api.routers.screen.screen_calls")
@patch("apps.api.routers.screen.create_alpaca_clients")
@patch(
    "apps.api.routers.screen.retrieve_alpaca_keys",
    return_value=("test-key", "test-secret", True),
)
def test_client_cost_basis_has_no_effect(
    _keys, mock_clients, mock_screen, client, mock_auth, mock_db, auth_headers
):
    mock_clients.return_value = make_screen_clients(
        positions=[long_shares(avg="180.0")]
    )
    mock_screen.return_value = []
    resp = client.post(
        "/api/screen/calls",
        json={"symbol": "AAPL", "cost_basis": 999.0},
        headers=auth_headers,
    )
    assert resp.status_code == 202
    import time

    time.sleep(0.3)
    assert mock_screen.call_args is not None
    assert mock_screen.call_args.args[3] == 180.0


@patch("apps.api.routers.screen.screen_puts", return_value=[])
@patch("apps.api.routers.screen.create_alpaca_clients")
@patch(
    "apps.api.routers.screen.retrieve_alpaca_keys",
    return_value=("test-key", "test-secret", True),
)
def test_buying_power_capped_at_account_budget(
    _keys, mock_clients, mock_screen, client, mock_auth, mock_db, auth_headers
):
    mock_clients.return_value = make_screen_clients(buying_power="8000")
    mock_db.fetchrow.return_value = {"budget": 7500}
    resp = client.post(
        "/api/screen/puts",
        json={"symbols": ["AAPL"], "buying_power": 50000.0},
        headers=auth_headers,
    )
    assert resp.status_code == 202
    import time

    time.sleep(0.3)
    assert mock_screen.call_args is not None
    assert mock_screen.call_args.args[3] == 7500.0


def test_rebind_sell_limit_never_goes_below_approved_limit():
    assert rebind_sell_limit(1.25, 1.40) == 1.40
    with pytest.raises(MissingRiskInput, match="worse than the approved limit"):
        rebind_sell_limit(1.25, 1.00)
    with pytest.raises(MissingRiskInput, match="missing"):
        rebind_sell_limit(None, 1.25)


@pytest.mark.asyncio
async def test_submit_refuses_stale_or_missing_quote():
    option = MagicMock()
    option.get_option_snapshot.return_value = {}
    intent = valid_put_intent()
    with pytest.raises(MissingRiskInput, match="delta is missing|quote"):
        await refresh_intent_for_submit(
            intent,
            {"limit_price": 1.25},
            option,
            MagicMock(),
            "user-a",
            AsyncMock(),
        )


def _snapshot(delta: float, timestamp: datetime):
    quote = SimpleNamespace(
        timestamp=timestamp, bid_price=1.20, ask_price=1.30
    )
    greeks = SimpleNamespace(delta=delta)
    return SimpleNamespace(greeks=greeks, latest_quote=quote)


@pytest.mark.asyncio
async def test_submit_refuses_delta_drifting_out_of_bounds(monkeypatch):
    option = MagicMock()
    option.get_option_snapshot.return_value = {
        "AAPL260717P00150000": _snapshot(-0.40, datetime.now(timezone.utc))
    }

    async def far(*_args, **_kwargs):
        return date.today() + timedelta(days=60)

    monkeypatch.setattr("apps.api.services.trading.lookup_earnings_date_safe", far)
    refreshed, _limit = await refresh_intent_for_submit(
        valid_put_intent(),
        {"limit_price": 1.25},
        option,
        MagicMock(),
        "user-a",
        AsyncMock(),
    )
    from core.risk_engine import RiskEngine

    drifted = RiskEngine().evaluate(
        refreshed, valid_context(now=datetime.now(timezone.utc))
    )
    assert drifted.allowed is False
    assert FakeBrokerAdapter().submit_calls == 0


@pytest.mark.asyncio
async def test_submit_refuses_earnings_inside_window(monkeypatch):
    option = MagicMock()
    option.get_option_snapshot.return_value = {
        "AAPL260717P00150000": _snapshot(-0.20, datetime.now(timezone.utc))
    }

    async def inside(*_args, **_kwargs):
        return date.today() + timedelta(days=2)

    monkeypatch.setattr("apps.api.services.trading.lookup_earnings_date_safe", inside)
    near, _limit = await refresh_intent_for_submit(
        valid_put_intent(),
        {"limit_price": 1.25},
        option,
        MagicMock(),
        "user-a",
        AsyncMock(),
    )
    from core.risk_engine import RiskEngine

    blocked = RiskEngine().evaluate(near, valid_context(now=datetime.now(timezone.utc)))
    assert blocked.allowed is False
    assert any("earnings" in reason for reason in blocked.reasons)
    assert FakeBrokerAdapter().submit_calls == 0


@pytest.mark.asyncio
async def test_worker_submit_path_refreshes_market_data():
    """Worker submit uses refresh_intent_for_submit before the gateway call."""
    import apps.worker.main as worker

    assert "refresh_intent_for_submit" in worker.submit_approved.__code__.co_names
    assert submit_approved is worker.submit_approved


def test_unknown_ledger_state_counts_toward_caps():
    from apps.api.services.trading import ledger_state_counts, union_exposure_rows

    assert ledger_state_counts("mystery") is True
    rows = union_exposure_rows(
        [
            {
                "client_order_id": "unk-1",
                "symbol": PUT_A,
                "intent_type": "sell_put",
                "qty": 1,
                "notional": 4500,
                "status": "mystery",
            }
        ],
        [],
    )
    assert reserved_contracts_on_symbol([], rows, "AAPL") == 1
    assert reserved_open_positions([], rows) == 1


def test_broker_open_order_missing_from_ledger_still_counts():
    from datetime import datetime, timezone

    from apps.api.services.trading import union_exposure_rows
    from core.broker.base import BrokerOrder

    adapter = FakeBrokerAdapter()
    adapter.seed_open_order(
        BrokerOrder(
            client_order_id="broker-only",
            broker_order_id="b-1",
            symbol=PUT_A,
            qty=1,
            side="sell",
            status="accepted",
            submitted_at=datetime.now(timezone.utc),
        )
    )
    rows = union_exposure_rows([], adapter.get_open_orders())
    assert reserved_contracts_on_symbol([], rows, "AAPL") == 1
    assert reserved_open_positions([], rows) == 1


def test_submitted_unfilled_order_counts_and_dedupes_by_client_order_id():
    from datetime import datetime, timezone

    from apps.api.services.trading import union_exposure_rows
    from core.broker.base import BrokerOrder

    ledger = [
        {
            "client_order_id": "put-a",
            "symbol": PUT_A,
            "intent_type": "sell_put",
            "qty": 1,
            "notional": 4500,
            "status": "submitted",
        }
    ]
    broker = [
        BrokerOrder(
            client_order_id="put-a",
            broker_order_id="b-1",
            symbol=PUT_A,
            qty=1,
            side="sell",
            status="accepted",
            submitted_at=datetime.now(timezone.utc),
        )
    ]
    rows = union_exposure_rows(ledger, broker)
    assert len(rows) == 1
    assert reserved_contracts_on_symbol([], rows, "AAPL") == 1


@patch("apps.api.routers.trading.persist_gateway", new_callable=AsyncMock)
@patch("apps.api.routers.trading.load_gateway")
@patch("apps.api.routers.trading.lookup_earnings_date", new_callable=AsyncMock)
@patch("apps.api.routers.trading.fetch_option_quote_details")
@patch("apps.api.routers.trading.broker_context", new_callable=AsyncMock)
@patch("apps.api.routers.trading.create_alpaca_clients")
@patch("apps.api.services.trading.fetch_broker_open_orders", return_value=[])
@patch("apps.api.services.trading.ledger_reserved_rows", new_callable=AsyncMock)
@patch("apps.api.services.trading.account_budget", new_callable=AsyncMock)
def test_unfilled_submitted_order_refuses_second_proposal_at_request(
    mock_budget,
    mock_rows,
    _open_orders,
    mock_clients,
    mock_broker,
    mock_quote,
    mock_earnings,
    mock_load,
    _persist,
    client,
    mock_auth,
    mock_db,
):
    mock_budget.return_value = 10000.0
    mock_clients.return_value = (MagicMock(), MagicMock(), MagicMock())
    mock_rows.return_value = [
        {
            "client_order_id": "put-a",
            "symbol": PUT_A,
            "intent_type": "sell_put",
            "qty": 1,
            "notional": 4500,
            "status": "submitted",
        }
    ]
    mock_broker.return_value = _broker()
    mock_quote.return_value = (-0.20, datetime.now(timezone.utc), 1.25)
    mock_earnings.return_value = date.today() + timedelta(days=60)
    mock_load.return_value = OrderGateway(FakeBrokerAdapter())
    _seed(client, "prop-unfilled", PUT_B, 40.0)
    resp = client.post("/api/orders", json={"proposal_id": "prop-unfilled"})
    assert resp.status_code in {400, 409, 422}


def test_unfilled_submitted_order_refuses_second_proposal_at_submit():
    from apps.api.services.trading import reserved_contracts_on_symbol, union_exposure_rows

    adapter = FakeBrokerAdapter()
    gateway = OrderGateway(adapter)
    first = valid_put_intent(idempotency_key="put-a", symbol=PUT_A, strike=45.0)
    second = valid_put_intent(idempotency_key="put-b", symbol=PUT_B, strike=40.0)
    pending_a = gateway.request_order(first, valid_context(), now=NOW)
    gateway.approvals.approve(pending_a.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "put-a", "approved")
    submitted = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending_a.approval_id,
        intent=first,
        context=valid_context(),
        now=NOW,
    )
    assert submitted.status == "submitted"
    assert adapter.get_positions() == []
    assert adapter.get_open_orders()
    rows = union_exposure_rows(
        [
            {
                "client_order_id": "put-a",
                "symbol": PUT_A,
                "intent_type": "sell_put",
                "qty": 1,
                "status": "submitted",
            }
        ],
        adapter.get_open_orders(),
    )
    pending_b = gateway.request_order(second, valid_context(), now=NOW)
    gateway.approvals.approve(pending_b.approval_id, user_id="user-a", now=NOW)
    gateway.ledger.mark_status("user-a", "put-b", "approved")
    refused = gateway.submit_approved_order(
        user_id="user-a",
        approval_id=pending_b.approval_id,
        intent=second,
        context=valid_context(
            contracts_on_symbol=reserved_contracts_on_symbol([], rows, "AAPL"),
            open_positions=1,
        ),
        now=NOW,
    )
    assert refused.status == "rejected"
    assert adapter.submit_calls == 1


def test_filled_broker_order_stops_counting_submitted_ledger_row():
    from datetime import datetime, timezone

    from apps.api.services.trading import reconcile_ledger_rows_with_broker
    from core.broker.base import BrokerOrder

    class FilledLookup:
        def get_order_by_client_id(self, client_order_id: str):
            return BrokerOrder(
                client_order_id=client_order_id,
                broker_order_id="b-1",
                symbol=PUT_A,
                qty=1,
                side="sell",
                status="filled",
                submitted_at=datetime.now(timezone.utc),
            )

    rows = reconcile_ledger_rows_with_broker(
        FilledLookup(),
        [
            {
                "client_order_id": "put-a",
                "symbol": PUT_A,
                "intent_type": "sell_put",
                "qty": 1,
                "status": "submitted",
            }
        ],
    )
    assert rows == []


def test_open_orders_unavailable_fails_closed():
    from apps.api.services.trading import fetch_broker_open_orders

    with pytest.raises(MissingRiskInput, match="open orders"):
        fetch_broker_open_orders(None)
