"""Preflight and CI must keep sharing one check definition."""

from pathlib import Path

from scripts.check_ci_drift import main as drift_main
from scripts.ci_manifest import CI_STEPS


def test_ci_manifest_order_is_stable():
    assert [step.step_id for step in CI_STEPS] == [
        "drift-check",
        "lint",
        "typecheck",
        "test",
        "build",
        "cf-install",
        "cf-lint",
        "cf-typecheck",
        "cf-test",
        "cf-build",
        "secret-scan",
        "gitleaks",
    ]


def test_ci_and_preflight_have_not_drifted():
    assert drift_main() == 0


def test_makefile_preflight_invokes_shared_runner():
    makefile = Path("Makefile").read_text(encoding="utf-8")
    assert "scripts/preflight.py" in makefile
    assert "FAST" in makefile
