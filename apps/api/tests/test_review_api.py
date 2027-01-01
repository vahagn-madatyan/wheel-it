"""API regressions for tenant isolation, live keys, and kill-switch reads."""

from __future__ import annotations

import time
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from jose import jwt

from apps.api.main import app
from apps.api.services.auth import get_current_user
from apps.api.tests.conftest import SAMPLE_PUT, TEST_JWT_SECRET, TEST_USER_ID, make_screen_clients

USER_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def _headers(user_id: str) -> dict[str, str]:
    from datetime import datetime, timedelta, timezone

    token = jwt.encode(
        {
            "sub": user_id,
            "aud": "authenticated",
            "exp": datetime.now(timezone.utc) + timedelta(hours=1),
            "iat": datetime.now(timezone.utc),
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


def test_store_live_alpaca_key_returns_403(client, mock_auth, mock_db, mock_encryption):
    resp = client.post(
        "/api/keys/alpaca",
        json={"key_value": "AKTEST123", "key_name": "api_key", "is_paper": False},
    )
    assert resp.status_code == 403


@patch("apps.api.routers.screen.screen_puts", return_value=[SAMPLE_PUT])
@patch("apps.api.routers.screen.create_alpaca_clients")
@patch(
    "apps.api.routers.screen.retrieve_alpaca_keys",
    return_value=("test-key", "test-secret", True),
)
def test_user_b_gets_404_on_user_a_screen_run(
    _keys, mock_clients, _screen, client, mock_db, mock_encryption
):
    mock_clients.return_value = make_screen_clients()
    app.dependency_overrides[get_current_user] = lambda: TEST_USER_ID
    try:
        submit = client.post(
            "/api/screen/puts",
            json={"symbols": ["AAPL"], "buying_power": 50000.0},
            headers=_headers(TEST_USER_ID),
        )
        assert submit.status_code == 202
        run_id = submit.json()["run_id"]
        time.sleep(0.3)
        app.dependency_overrides[get_current_user] = lambda: USER_B
        stolen = client.get(f"/api/screen/runs/{run_id}", headers=_headers(USER_B))
        assert stolen.status_code == 404
        app.dependency_overrides[get_current_user] = lambda: TEST_USER_ID
        own = client.get(f"/api/screen/runs/{run_id}", headers=_headers(TEST_USER_ID))
        assert own.status_code == 200
    finally:
        app.dependency_overrides.pop(get_current_user, None)


def test_kill_switch_get_trips_if_any_account_row_is_tripped(client, mock_auth, mock_db):
    mock_db.fetch.return_value = [
        {"account_id": "acct-1", "kill_switch": False},
        {"account_id": "acct-2", "kill_switch": True},
    ]
    resp = client.get("/api/kill-switch")
    assert resp.status_code == 200
    body = resp.json()
    assert body["tripped"] is True
    assert [row["account_id"] for row in body["accounts"]] == ["acct-1", "acct-2"]
