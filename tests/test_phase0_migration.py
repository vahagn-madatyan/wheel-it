"""Phase 0 ledger migration must persist the approved-submit flow."""

from pathlib import Path

MIGRATION = Path(__file__).resolve().parents[1] / "apps" / "api" / "migrations" / "002_phase0_safety.sql"


def test_order_ledger_has_intent_payload_and_submitting_status_comment():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "intent_payload" in sql
    assert "submitting" in sql
    assert "client_order_id" in sql
