#!/usr/bin/env python3
"""Drive two users through the hosted wheel flows with Playwright."""

from __future__ import annotations

import json
import os
import sys
import time
import uuid
from pathlib import Path

import httpx
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[4]
ART = Path(os.environ.get("VERIFY_ARTIFACTS", ROOT / "artifacts" / "verify-wheel-it"))
SHOTS = ART / "screenshots"
LOGS = ART / "logs"
WEB = os.environ.get("VERIFY_WEB_URL", "http://127.0.0.1:3000")
API = os.environ.get("VERIFY_API_URL", "http://127.0.0.1:8000")
FAKE = os.environ.get("ALPACA_TRADING_BASE_URL", "http://127.0.0.1:8100")
REAL_PAPER = os.environ.get("VERIFY_REAL_PAPER") == "1"

_RUN = uuid.uuid4().hex[:8]
USER_A = {
    "email": f"usera-{_RUN}@example.test",
    "password": "VerifyUserA-pass-1",
    "key": f"verify-fake-key-user-a-{_RUN}",
    "secret": f"verify-fake-secret-user-a-{_RUN}",
    "symbol": "WHEEL",
}
USER_B = {
    "email": f"userb-{_RUN}@example.test",
    "password": "VerifyUserB-pass-1",
    "key": f"verify-fake-key-user-b-{_RUN}",
    "secret": f"verify-fake-secret-user-b-{_RUN}",
    "symbol": "OTHER",
}


class Fail(RuntimeError):
    pass


def shot(page, name: str) -> None:
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=True)


def refuse_live(url: str) -> None:
    if "api.alpaca.markets" in url and "paper-api.alpaca.markets" not in url:
        raise Fail(f"live Alpaca endpoint refused: {url}")


def signup_and_login(page, user: dict, label: str) -> None:
    page.goto(f"{WEB}/signup")
    page.fill("#email", user["email"])
    page.fill("#password", user["password"])
    page.click("button[type=submit]")
    page.wait_for_url("**/dashboard", timeout=20000)
    page.wait_for_selector("text=Connect your Alpaca API keys", timeout=20000)
    shot(page, f"{label}-dashboard-empty")


def connect_paper(page, user: dict, label: str) -> None:
    page.goto(f"{WEB}/settings")
    page.wait_for_selector("#alpaca-api-key")
    page.fill("#alpaca-api-key", user["key"])
    page.fill("#alpaca-secret-key", user["secret"])
    paper = page.locator("#alpaca-paper")
    if not paper.is_checked():
        page.locator("label[for=alpaca-paper]").click()
    page.click("button:has-text('Save & Verify')")
    page.wait_for_selector("text=keys verified", timeout=20000)
    page.wait_for_selector("text=Stored keys", timeout=20000)
    shot(page, f"{label}-settings-connected")
    visible = page.locator("main").inner_text()
    if user["secret"] in visible or user["key"] in visible:
        raise Fail(f"{label}: credentials appeared in the settings UI after save")


def confirm_budget(page, label: str) -> None:
    page.goto(f"{WEB}/settings")
    page.wait_for_selector("#account-budget", timeout=15000)
    shown = page.input_value("#account-budget")
    if shown not in {"10000", "10000.0"}:
        raise Fail(f"{label}: budget default was not prefilled, got {shown}")
    shot(page, f"{label}-budget-setup")
    page.click("button:has-text('Confirm budget')")
    page.wait_for_selector("text=Budget confirmed.", timeout=10000)


def assert_limit_price(token: str, user: dict, label: str) -> None:
    orders = api_get(token, "/api/orders").json().get("orders") or []
    submitted = [o for o in orders if o.get("intent_type") == "sell_put"]
    if not submitted or submitted[0].get("limit_price") in (None, ""):
        raise Fail(f"{label}: persisted limit price missing: {orders}")
    fake = fake_orders(user)
    if not fake:
        raise Fail(f"{label}: fake broker order missing")
    sent = fake[0].get("limit_price")
    if sent in (None, "") or float(sent) != float(submitted[0]["limit_price"]):
        raise Fail(
            f"{label}: sent limit {sent} != persisted limit {submitted[0]['limit_price']}"
        )


def run_screener(page, user: dict, label: str) -> None:
    page.goto(f"{WEB}/screener/puts")
    page.wait_for_selector("#symbols")
    page.fill("#symbols", user["symbol"])
    page.fill("#buying-power", "50000")
    page.click("button:has-text('Run Screener')")
    page.wait_for_selector(f"[data-testid=sell-put-{user['symbol']}]", timeout=30000)
    shot(page, f"{label}-put-screener")


def fake_orders(user: dict) -> list:
    if REAL_PAPER:
        return []
    refuse_live(FAKE)
    resp = httpx.get(
        f"{FAKE}/admin/orders",
        headers={
            "APCA-API-KEY-ID": user["key"],
            "APCA-API-SECRET-KEY": user["secret"],
        },
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json().get("orders") or []


def _token_from_blob(raw: str) -> str:
    if not raw:
        return ""
    value = raw
    if value.startswith("base64-"):
        import base64

        value = base64.b64decode(value[7:] + "==").decode("utf-8", errors="ignore")
    try:
        parsed = json.loads(value)
    except Exception:
        return value if value.count(".") == 2 else ""
    if isinstance(parsed, dict):
        return (
            parsed.get("access_token")
            or (parsed.get("currentSession") or {}).get("access_token")
            or ""
        )
    if isinstance(parsed, list) and parsed:
        first = parsed[0]
        if isinstance(first, str) and first.count(".") == 2:
            return first
        if isinstance(first, dict):
            return first.get("access_token") or ""
    return ""


def session_token(page) -> str:
    blob = page.evaluate(
        """() => {
          const keys = Object.keys(localStorage);
          for (const key of keys) {
            if (key.includes('auth-token') || key.includes('sb-')) {
              return localStorage.getItem(key) || '';
            }
          }
          return '';
        }"""
    )
    token = _token_from_blob(blob)
    if token:
        return token
    cookies = page.context.cookies()
    combined = {}
    for cookie in cookies:
        name = cookie["name"]
        if "auth-token" not in name:
            continue
        combined[name] = cookie["value"]
    # Chunked cookies: sb-...-auth-token.0, .1
    bases = sorted({n.split(".")[0] for n in combined})
    for base in bases:
        parts = []
        if base in combined:
            parts = [combined[base]]
        else:
            i = 0
            while f"{base}.{i}" in combined:
                parts.append(combined[f"{base}.{i}"])
                i += 1
        token = _token_from_blob("".join(parts))
        if token:
            return token
    raise Fail("could not read session token")


def api_get(token: str, path: str) -> httpx.Response:
    return httpx.get(
        f"{API}{path}",
        headers={"Authorization": f"Bearer {token}"},
        timeout=15,
    )


def api_post(token: str, path: str, body: dict | None = None) -> httpx.Response:
    return httpx.post(
        f"{API}{path}",
        headers={"Authorization": f"Bearer {token}"},
        json=body,
        timeout=15,
    )


def approve_pending(page, label: str) -> None:
    page.goto(f"{WEB}/approvals")
    page.wait_for_selector("button:has-text('Approve')", timeout=15000)
    shot(page, f"{label}-approvals-pending")
    page.click("button:has-text('Approve')")
    page.wait_for_timeout(1500)
    shot(page, f"{label}-approvals-approved")


def wait_for_submitted_call(token: str, label: str) -> None:
    deadline = time.time() + 25
    last = []
    while time.time() < deadline:
        last = api_get(token, "/api/orders").json().get("orders") or []
        if any(
            o.get("intent_type") == "sell_call" and o.get("status") in {"submitted", "filled"}
            for o in last
        ):
            return
        time.sleep(1)
    raise Fail(f"{label}: covered call was not submitted after approval: {last}")


def wait_for_position(page, symbol_substr: str, label: str) -> None:
    deadline = time.time() + 25
    while time.time() < deadline:
        page.goto(f"{WEB}/wheel")
        page.wait_for_timeout(500)
        if page.locator("[data-testid^=position-]").count() > 0:
            shot(page, f"{label}-wheel-position")
            return
        time.sleep(1)
    shot(page, f"{label}-wheel-missing-position")
    raise Fail(f"{label}: position {symbol_substr} did not appear")


def scan_secrets(users: list[dict]) -> None:
    blobs = []
    if LOGS.exists():
        for path in LOGS.glob("*.log"):
            blobs.append(path.read_text(errors="ignore"))
    for user in users:
        for blob in blobs:
            if user["secret"] in blob or user["key"] in blob:
                raise Fail("credentials appeared in process logs")
        for path in ("/api/keys/status", "/api/orders", "/api/approvals"):
            # tokens checked by caller
            pass


def drive_user(page, user: dict, label: str) -> str:
    signup_and_login(page, user, label)
    connect_paper(page, user, label)
    token = session_token(page)
    blocked = api_post(
        token,
        "/api/screen/puts",
        {"symbols": [user["symbol"]], "buying_power": 50000, "preset": "moderate"},
    )
    if blocked.status_code < 400:
        raise Fail(f"{label}: screener ran before budget confirmation")
    confirm_budget(page, label)
    run_screener(page, user, label)
    page.click(f"[data-testid=sell-put-{user['symbol']}]")
    page.wait_for_timeout(500)
    orders = api_get(token, "/api/orders").json().get("orders") or []
    if not orders or orders[0]["status"] != "pending_approval":
        raise Fail(f"{label}: put was not queued for approval: {orders}")
    if fake_orders(user):
        raise Fail(f"{label}: broker order existed before approval")
    shot(page, f"{label}-queued-before-approval")

    authored = api_post(
        token,
        "/api/orders",
        {
            "symbol": user["symbol"],
            "underlying": user["symbol"],
            "intent_type": "liquidate",
            "qty": 1,
            "paper": True,
        },
    )
    if authored.status_code < 400:
        raise Fail(f"{label}: client-authored liquidation was accepted ({authored.status_code})")
    unheld = api_post(token, "/api/positions/close", {"symbol": "NOTHELD"})
    if unheld.status_code < 400:
        raise Fail(f"{label}: close of an unheld position was accepted ({unheld.status_code})")

    live = api_post(
        token,
        "/api/orders",
        {
            "symbol": user["symbol"],
            "underlying": user["symbol"],
            "intent_type": "sell_put",
            "qty": 1,
            "paper": False,
            "live_opt_in": False,
        },
    )
    if live.status_code < 400:
        raise Fail(f"{label}: live order was not refused ({live.status_code})")

    approve_pending(page, label)
    wait_for_position(page, user["symbol"], f"{label}-put")
    if not REAL_PAPER and not fake_orders(user):
        raise Fail(f"{label}: worker did not submit after approval")
    if not REAL_PAPER:
        assert_limit_price(token, user, label)

    if not REAL_PAPER:
        page.goto(f"{WEB}/wheel")
        page.click(f"[data-testid=assign-{user['symbol']}]")
        page.wait_for_selector("[data-testid=wheel-message]", timeout=10000)
        shot(page, f"{label}-assigned")
        page.goto(f"{WEB}/screener/calls")
        page.fill("#symbol", user["symbol"])
        page.click("button:has-text('Run Screener')")
        page.wait_for_selector(f"[data-testid=sell-call-{user['symbol']}]", timeout=30000)
        shot(page, f"{label}-call-screener")
        page.click(f"[data-testid=sell-call-{user['symbol']}]")
        if fake_orders(user) and any(
            o.get("status") == "pending_approval" for o in (api_get(token, "/api/orders").json().get("orders") or [])
        ):
            pass
        approve_pending(page, f"{label}-call")
        wait_for_submitted_call(token, label)
        wait_for_position(page, user["symbol"], f"{label}-call")

        page.goto(f"{WEB}/wheel")
        page.click("[data-testid=kill-switch]")
        page.wait_for_selector("text=Kill switch: tripped", timeout=10000)
        shot(page, f"{label}-kill-switch")
        proposals = api_get(token, "/api/proposals").json().get("proposals") or []
        put_proposal = next(
            (p for p in proposals if p.get("intent_type") == "sell_put"),
            None,
        )
        blocked = api_post(
            token,
            "/api/orders",
            {"proposal_id": put_proposal["proposal_id"]} if put_proposal else {"proposal_id": "missing"},
        )
        body = blocked.json()
        if body.get("status") not in {"rejected", None} and blocked.status_code == 200:
            if body.get("status") != "rejected":
                raise Fail(f"{label}: kill switch did not block a new put: {body}")
        # liquidate remaining shares through the approval gate
        positions = api_get(token, "/api/positions").json().get("positions") or []
        if positions:
            page.goto(f"{WEB}/wheel")
            liq = page.locator("[data-testid^=liquidate-]").first
            if liq.count():
                liq.click()
                page.wait_for_timeout(500)
                approve_pending(page, f"{label}-liquidate")
    return token


def assert_isolation(token_a: str, token_b: str, page_a, page_b) -> None:
    orders_a = api_get(token_a, "/api/orders").json().get("orders") or []
    orders_b = api_get(token_b, "/api/orders").json().get("orders") or []
    ids_a = {o["client_order_id"] for o in orders_a}
    ids_b = {o["client_order_id"] for o in orders_b}
    if ids_a & ids_b:
        raise Fail("users share ledger rows")

    approvals_b = api_get(token_b, "/api/approvals").json().get("approvals") or []
    if approvals_b:
        stolen = api_post(token_a, f"/api/approvals/{approvals_b[0]['approval_id']}/approve")
        if stolen.status_code == 200:
            raise Fail("user A approved user B's order")

    pos_a = api_get(token_a, "/api/positions")
    pos_b = api_get(token_b, "/api/positions")
    text_a = pos_a.text
    text_b = pos_b.text
    if USER_B["symbol"] in text_a and USER_A["symbol"] not in USER_B["symbol"]:
        # WHEEL vs OTHER
        if "OTHER" in text_a:
            raise Fail("user A saw user B positions")
    if "WHEEL" in text_b:
        raise Fail("user B saw user A positions")

    keys_a = api_get(token_a, "/api/keys/status")
    if USER_A["secret"] in keys_a.text or USER_B["secret"] in keys_a.text:
        raise Fail("key status leaked a credential")

    screen_a = api_post(
        token_a,
        "/api/screen/puts",
        {"symbols": [USER_A["symbol"]], "buying_power": 50000, "preset": "moderate"},
    )
    if screen_a.status_code != 202:
        raise Fail(f"user A screen submit failed ({screen_a.status_code})")
    run_id = screen_a.json().get("run_id")
    stolen_run = api_get(token_b, f"/api/screen/runs/{run_id}")
    if stolen_run.status_code != 404:
        raise Fail(f"user B polled user A's screen run ({stolen_run.status_code})")
    own_run = api_get(token_a, f"/api/screen/runs/{run_id}")
    if own_run.status_code != 200:
        raise Fail("user A could not poll their own screen run")

    page_a.goto(f"{WEB}/dashboard")
    page_a.wait_for_selector("text=Account Summary", timeout=20000)
    page_b.goto(f"{WEB}/dashboard")
    page_b.wait_for_selector("text=Account Summary", timeout=20000)
    shot(page_a, "user-a-dashboard-isolated")
    shot(page_b, "user-b-dashboard-isolated")
    if "OTHER" in page_a.content():
        raise Fail("user A dashboard showed user B symbol")
    if "WHEEL" in page_b.content():
        raise Fail("user B dashboard showed user A symbol")


def main() -> int:
    refuse_live(FAKE)
    refuse_live(os.environ.get("ALPACA_BASE_URL", ""))
    SHOTS.mkdir(parents=True, exist_ok=True)
    ART.mkdir(parents=True, exist_ok=True)

    if REAL_PAPER and (not os.environ.get("ALPACA_API_KEY") or not os.environ.get("ALPACA_SECRET_KEY")):
        print("SKIP real paper: keys absent")
        return 0

    users = [USER_A, USER_B]
    if REAL_PAPER:
        USER_A["key"] = os.environ["ALPACA_API_KEY"]
        USER_A["secret"] = os.environ["ALPACA_SECRET_KEY"]
        USER_B["key"] = os.environ.get("ALPACA_API_KEY_B", os.environ["ALPACA_API_KEY"])
        USER_B["secret"] = os.environ.get("ALPACA_SECRET_KEY_B", os.environ["ALPACA_SECRET_KEY"])

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=True)
            ctx_a = browser.new_context()
            ctx_b = browser.new_context()
            page_a = ctx_a.new_page()
            page_b = ctx_b.new_page()
            def _accept(dialog) -> None:
                try:
                    dialog.accept()
                except Exception:
                    pass

            page_a.on("dialog", _accept)
            page_b.on("dialog", _accept)

            token_a = drive_user(page_a, USER_A, "user-a")
            token_b = drive_user(page_b, USER_B, "user-b")
            assert_isolation(token_a, token_b, page_a, page_b)
            scan_secrets(users)
            for token in (token_a, token_b):
                for path in ("/api/keys/status", "/api/orders", "/api/positions", "/api/account"):
                    text = api_get(token, path).text
                    for user in users:
                        if user["secret"] in text or user["key"] in text:
                            raise Fail(f"credentials appeared in {path}")
            browser.close()
    except (Fail, PlaywrightTimeout, Exception) as exc:
        print(f"FAIL {exc}")
        return 1

    print("PASS verify-wheel-it")
    print(f"screenshots: {SHOTS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
