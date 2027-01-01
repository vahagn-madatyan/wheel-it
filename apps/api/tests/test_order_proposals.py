"""HTTP regressions: clients cannot author intent, side, or unheld closes."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from apps.api.main import app
from apps.api.services.proposals import OrderProposal, build_opening_proposal
from apps.api.tests.conftest import TEST_USER_ID
from core.broker.base import BrokerPosition
from core.broker.fake import FakeBrokerAdapter
from core.order_gateway import OrderGateway
from tests.phase0_helpers import valid_context

PUT = "AAPL250418P00200000"
CALL = "AAPL250418C00210000"


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def _position(symbol: str, qty: str, asset_class: str = "us_equity"):
    return SimpleNamespace(symbol=symbol, qty=qty, asset_class=asset_class)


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


def _seed_proposal(client, **overrides) -> OrderProposal:
    data = dict(
        proposal_id="prop-1",
        user_id=TEST_USER_ID,
        intent_type="sell_put",
        symbol=PUT,
        underlying="AAPL",
        side="sell",
        qty=1,
        strike=200.0,
        expiry="250418",
        limit_price=1.25,
    )
    data.update(overrides)
    proposal = OrderProposal(**data)
    client.app.state.proposal_store.add(proposal)
    return proposal


def test_client_supplied_liquidation_intent_returns_4xx(client, mock_auth, mock_db):
    resp = client.post(
        "/api/orders",
        json={
            "symbol": "AAPL",
            "underlying": "AAPL",
            "intent_type": "liquidate",
            "qty": 1,
        },
    )
    assert resp.status_code in {400, 409, 422}


def test_unknown_intent_type_returns_4xx(client, mock_auth, mock_db):
    resp = client.post(
        "/api/orders",
        json={"proposal_id": "missing", "intent_type": "sell_straddle"},
    )
    assert resp.status_code in {400, 409, 422}


@patch("apps.api.routers.trading.apply_reserved_exposure", new_callable=AsyncMock)
@patch("apps.api.routers.trading.persist_gateway", new_callable=AsyncMock)
@patch("apps.api.routers.trading.load_gateway")
@patch("apps.api.routers.trading.lookup_earnings_date", new_callable=AsyncMock)
@patch("apps.api.routers.trading.fetch_option_quote_details")
@patch("apps.api.routers.trading.broker_context", new_callable=AsyncMock)
def test_call_symbol_under_sell_put_returns_4xx(
    mock_broker, mock_quote, mock_earnings, mock_load, _persist, _exposure, client, mock_auth, mock_db
):
    mock_broker.return_value = _broker()
    mock_quote.return_value = (-0.20, datetime.now(timezone.utc), 1.25)
    mock_earnings.return_value = (datetime.now(timezone.utc) + timedelta(days=60)).date()
    adapter = FakeBrokerAdapter()
    mock_load.return_value = OrderGateway(adapter)
    _seed_proposal(client, intent_type="sell_put", symbol=CALL, strike=210.0)
    resp = client.post("/api/orders", json={"proposal_id": "prop-1"})
    assert resp.status_code in {400, 409, 422}


@patch("apps.api.routers.trading.apply_reserved_exposure", new_callable=AsyncMock)
@patch("apps.api.routers.trading.persist_gateway", new_callable=AsyncMock)
@patch("apps.api.routers.trading.load_gateway")
@patch("apps.api.routers.trading.lookup_earnings_date", new_callable=AsyncMock)
@patch("apps.api.routers.trading.fetch_option_quote_details")
@patch("apps.api.routers.trading.broker_context", new_callable=AsyncMock)
def test_put_symbol_under_sell_call_returns_4xx(
    mock_broker, mock_quote, mock_earnings, mock_load, _persist, _exposure, client, mock_auth, mock_db
):
    mock_broker.return_value = _broker([_position("AAPL", "100")])
    mock_quote.return_value = (0.20, datetime.now(timezone.utc), 1.25)
    mock_earnings.return_value = (datetime.now(timezone.utc) + timedelta(days=60)).date()
    adapter = FakeBrokerAdapter()
    adapter.set_positions(
        [BrokerPosition(symbol="AAPL", qty="100.0", asset_class="us_equity")]
    )
    mock_load.return_value = OrderGateway(adapter)
    _seed_proposal(client, intent_type="sell_call", symbol=PUT, strike=200.0)
    resp = client.post("/api/orders", json={"proposal_id": "prop-1"})
    assert resp.status_code in {400, 409, 422}


@patch("apps.api.routers.trading.broker_context", new_callable=AsyncMock)
def test_close_on_unheld_position_returns_4xx(
    mock_broker, client, mock_auth, mock_db
):
    mock_broker.return_value = _broker([])
    resp = client.post("/api/positions/close", json={"symbol": "AAPL"})
    assert resp.status_code in {400, 409, 422}


def test_opening_proposal_rejects_mismatched_right():
    with pytest.raises(Exception, match="requires a P contract"):
        build_opening_proposal(
            user_id=TEST_USER_ID,
            intent_type="sell_put",
            symbol=CALL,
            underlying="AAPL",
            positions=[],
        )
