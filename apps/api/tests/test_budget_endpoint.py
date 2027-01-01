"""Budget confirmation responses."""

from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from apps.api.main import app


def test_unconfirmed_budget_returns_suggestion_without_budget_value(
    mock_auth, mock_db, auth_headers
):
    trade = MagicMock()
    account = MagicMock()
    account.id = "acct-a"
    trade.get_account.return_value = account
    mock_db.fetchrow.return_value = None
    with patch(
        "apps.api.routers.trading.retrieve_alpaca_keys",
        new_callable=AsyncMock,
        return_value=("k", "s", True),
    ), patch(
        "apps.api.routers.trading.create_alpaca_clients",
        return_value=(trade, MagicMock(), MagicMock()),
    ):
        with TestClient(app) as client:
            resp = client.get("/api/account/budget", headers=auth_headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body == {"confirmed": False, "suggested_budget": 10000}
    assert "budget" not in body
