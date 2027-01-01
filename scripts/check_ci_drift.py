#!/usr/bin/env python3
"""Fail when CI and ``make preflight`` no longer run the same checks."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.ci_manifest import ALLOWED_CI_RUN_COMMANDS, CI_STEPS  # noqa: E402

CI_PATH = ROOT / ".github" / "workflows" / "ci.yml"
MAKEFILE_PATH = ROOT / "Makefile"
PREFLIGHT_PATH = ROOT / "scripts" / "preflight.py"


def _fail(errors: list[str]) -> int:
    print("CI/preflight drift detected:")
    for item in errors:
        print(f"  - {item}")
    return 1


def _run_commands(ci_text: str) -> list[str]:
    commands: list[str] = []
    lines = ci_text.splitlines()
    i = 0
    while i < len(lines):
        stripped = lines[i].strip()
        if stripped.startswith("run:"):
            value = stripped[4:].strip()
            if value in {"|", ">"}:
                block: list[str] = []
                i += 1
                while i < len(lines) and (
                    lines[i].startswith("          ") or lines[i].strip() == ""
                ):
                    if lines[i].strip():
                        block.append(lines[i].strip())
                    i += 1
                commands.append("\n".join(block))
                continue
            commands.append(value)
        i += 1
    return commands


def main() -> int:
    errors: list[str] = []
    ci_text = CI_PATH.read_text(encoding="utf-8")
    makefile = MAKEFILE_PATH.read_text(encoding="utf-8")
    preflight = PREFLIGHT_PATH.read_text(encoding="utf-8")

    if "make preflight" not in ci_text:
        errors.append("ci.yml does not invoke `make preflight`")

    if "scripts/preflight.py" not in makefile:
        errors.append("Makefile preflight target does not invoke scripts/preflight.py")

    if "from scripts.ci_manifest import" not in preflight:
        errors.append("scripts/preflight.py does not load scripts/ci_manifest.py")

    for command in _run_commands(ci_text):
        normalized = " ".join(command.split())
        if normalized.startswith("uv venv") or "uv pip install" in normalized:
            continue
        if "GITHUB_PATH" in command:
            continue
        if normalized in ALLOWED_CI_RUN_COMMANDS:
            continue
        # Multi-line install blocks are setup, not checks.
        if "uv pip install" in command:
            continue
        if normalized.startswith("corepack enable"):
            continue
        errors.append(f"ci.yml runs a command that preflight does not share: {normalized}")

    makefile_targets = {
        "lint": "ruff check",
        "typecheck": "mypy",
        "test": "pytest",
        "build": "-m build",
        "secret-scan": "scripts/secret_scan.py",
        "cf-lint": "pnpm lint",
        "cf-typecheck": "pnpm typecheck",
        "cf-test": "pnpm test",
        "cf-build": "pnpm build",
    }
    for step in CI_STEPS:
        joined = " ".join(step.argv)
        if step.step_id in makefile_targets and makefile_targets[step.step_id] not in makefile:
            errors.append(
                f"Makefile is missing the {step.step_id} command fragment "
                f"{makefile_targets[step.step_id]!r}"
            )
        if step.step_id == "gitleaks" and "scripts/run_gitleaks.sh" not in makefile:
            errors.append("Makefile secret-scan target does not run gitleaks")
        if step.step_id not in {"drift-check"} and step.argv[0] not in joined:
            errors.append(f"manifest step {step.step_id} is malformed")

    # Manifest order must stay lint → typecheck → test → build → secret scan.
    ids = [step.step_id for step in CI_STEPS]
    expected = [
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
    if ids != expected:
        errors.append(f"manifest step order {ids} != {expected}")

    if not re.search(r"^preflight:", makefile, re.MULTILINE):
        errors.append("Makefile has no preflight target")

    if errors:
        return _fail(errors)

    print("CI and make preflight share the same checks")
    return 0


if __name__ == "__main__":
    sys.exit(main())
