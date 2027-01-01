"""Tenant isolation: one user cannot read another user's records."""

import pytest

from core.tenant import AccountSettings, TenantIsolationError, TenantStore


def test_store_isolates_users():
    store: TenantStore[str] = TenantStore()
    store.put("user-a", "order-1", "secret-a")
    store.put("user-b", "order-1", "secret-b")
    assert store.get("user-a", "order-1") == "secret-a"
    assert store.get("user-b", "order-1") == "secret-b"
    assert store.list_for_user("user-a") == ["secret-a"]


def test_require_wrong_user_raises():
    store: TenantStore[str] = TenantStore()
    store.put("user-a", "order-1", "secret-a")
    with pytest.raises(TenantIsolationError):
        store.require("user-b", "order-1")


def test_account_settings_default_paper_and_no_live_opt_in():
    settings = AccountSettings(user_id="u", account_id="a")
    assert settings.paper is True
    assert settings.live_trading_opt_in is False
    assert settings.budget == 10_000.0
