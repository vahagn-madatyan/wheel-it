"""Single definition of the checks CI and ``make preflight`` both run.

Keep this list in lockstep with ``.github/workflows/ci.yml``. The drift
check fails when the workflow and this manifest diverge.
"""

from __future__ import annotations

from dataclasses import dataclass


PYTHON = "python"


@dataclass(frozen=True)
class CheckStep:
    """One named preflight/CI step."""

    step_id: str
    title: str
    argv: tuple[str, ...]
    env: tuple[tuple[str, str], ...] = ()
    cwd: str | None = None


# Order is the contract: local preflight and CI must run these in this sequence.
CI_STEPS: tuple[CheckStep, ...] = (
    CheckStep(
        "drift-check",
        "CI/preflight drift check",
        (PYTHON, "scripts/check_ci_drift.py"),
    ),
    CheckStep(
        "lint",
        "ruff lint",
        (
            PYTHON,
            "-m",
            "ruff",
            "check",
            "core",
            "config",
            "models",
            "screener",
            "scripts",
            "wheel_logging",
            "apps/api",
            "apps/worker",
            "apps/local",
            "tests",
        ),
    ),
    CheckStep(
        "typecheck",
        "mypy typecheck",
        (
            PYTHON,
            "-m",
            "mypy",
            "core/order_gateway.py",
            "core/risk_engine.py",
            "core/approval.py",
            "core/ledger.py",
            "core/kill_switch.py",
            "core/tenant.py",
            "core/secrets.py",
            "core/llm.py",
            "core/cli_gateway.py",
            "core/market_hours.py",
            "core/market_calendar.py",
            "core/broker",
            "config/risk.py",
            "config/features.py",
            "config/llm.py",
            "wheel_logging",
        ),
    ),
    CheckStep(
        "test",
        "unit tests",
        (PYTHON, "-m", "pytest", "tests/", "apps/api/tests/", "-q"),
        env=(("TERM", "xterm-256color"), ("COLUMNS", "200")),
    ),
    CheckStep(
        "build",
        "package build",
        (PYTHON, "-m", "build"),
    ),
    CheckStep(
        "cf-install",
        "pnpm install for the Cloudflare workspace",
        ("pnpm", "install", "--frozen-lockfile"),
        cwd="cf",
    ),
    CheckStep(
        "cf-lint",
        "Cloudflare TypeScript lint and broker guard",
        ("pnpm", "lint"),
        cwd="cf",
    ),
    CheckStep(
        "cf-typecheck",
        "Cloudflare TypeScript typecheck",
        ("pnpm", "typecheck"),
        cwd="cf",
    ),
    CheckStep(
        "cf-test",
        "Cloudflare vitest workers tests",
        ("pnpm", "test"),
        cwd="cf",
    ),
    CheckStep(
        "cf-build",
        "Cloudflare wrangler dry-run build",
        ("pnpm", "build"),
        cwd="cf",
    ),
    CheckStep(
        "secret-scan",
        "repository secret scan",
        (PYTHON, "scripts/secret_scan.py"),
    ),
    CheckStep(
        "gitleaks",
        "gitleaks secret scan",
        ("bash", "scripts/run_gitleaks.sh"),
    ),
)

# Fast mode is opt-in and skips the slower proof steps.
FAST_SKIP = frozenset({"test", "build", "cf-test", "cf-build"})

# Workflow commands that are allowed in CI besides ``make preflight``.
ALLOWED_CI_RUN_COMMANDS = frozenset(
    {
        "make preflight",
        "make secret-scan",
        "python scripts/secret_scan.py",
        "bash scripts/run_gitleaks.sh",
        "corepack enable && corepack prepare pnpm@10.33.4 --activate",
    }
)
