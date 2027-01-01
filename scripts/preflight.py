#!/usr/bin/env python3
"""Run the same checks as CI, in the same order, with a per-step summary."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.ci_manifest import CI_STEPS, FAST_SKIP  # noqa: E402


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--fast",
        action="store_true",
        help="Skip unit tests and package build. Must be requested explicitly.",
    )
    return parser.parse_args()


def main() -> int:
    args = _parse_args()
    fast = args.fast or os.environ.get("PREFLIGHT_FAST", "").strip() in {
        "1",
        "true",
        "yes",
    }
    if fast and not args.fast and os.environ.get("PREFLIGHT_FAST"):
        print("PREFLIGHT_FAST is set: running explicit fast mode")

    started = time.perf_counter()
    results: list[tuple[str, str, float, int]] = []
    failed = False

    print("wheel-it preflight")
    print(f"mode: {'fast' if fast else 'full'}")
    print(f"steps: {', '.join(step.step_id for step in CI_STEPS)}")
    print()

    for step in CI_STEPS:
        if fast and step.step_id in FAST_SKIP:
            results.append((step.step_id, "SKIP", 0.0, 0))
            print(f"==> {step.step_id}: skipped (fast mode)")
            continue

        print(f"==> {step.step_id}: {step.title}")
        env = os.environ.copy()
        env.update(dict(step.env))
        step_started = time.perf_counter()
        cwd = ROOT / step.cwd if step.cwd else ROOT
        completed = subprocess.run(
            list(step.argv),
            cwd=cwd,
            env=env,
            check=False,
        )
        elapsed = time.perf_counter() - step_started
        status = "PASS" if completed.returncode == 0 else "FAIL"
        results.append((step.step_id, status, elapsed, completed.returncode))
        print(f"<== {step.step_id}: {status} ({elapsed:.2f}s)")
        print()
        if completed.returncode != 0:
            failed = True

    total = time.perf_counter() - started
    print("Preflight summary")
    print("-" * 48)
    for step_id, status, elapsed, code in results:
        extra = "" if status != "FAIL" else f" exit={code}"
        print(f"  {step_id:<12} {status:<4} {elapsed:7.2f}s{extra}")
    print("-" * 48)
    print(f"runtime: {total:.2f}s")
    if failed:
        print("preflight failed")
        return 1
    print("preflight passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
