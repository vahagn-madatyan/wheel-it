#!/usr/bin/env python3
"""Map changed paths to CI package flags.

Unknown paths fail safe: every package flag is set so CI runs the full
affected-test set instead of skipping work.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

SHARED = {
    "Makefile",
    ".github/workflows/ci.yml",
    "cf/package.json",
    "cf/pnpm-lock.yaml",
    "cf/pnpm-workspace.yaml",
}
DOCS_NAMES = {"CODEOWNERS", ".github/CODEOWNERS"}
PYTHON_PREFIXES = (
    "tests/",
    "screener/",
    "core/",
    "logging/",
    "models/",
    "config/",
    "premium/",
    "scripts/",
)
PYTHON_FILES = {"pyproject.toml", "uv.lock"}


def detect(files: list[str]) -> dict[str, bool]:
    python = api = web = apps_api = all_pkgs = False

    for path in files:
        if path in SHARED or path.startswith(".github/workflows/"):
            all_pkgs = True
        elif path in PYTHON_FILES or path.startswith(PYTHON_PREFIXES):
            python = True
        elif path.startswith("cf/api/"):
            api = True
        elif path.startswith(("cf/web/", "cf/scripts/")):
            web = True
        elif path.startswith("cf/"):
            all_pkgs = True
        elif path.startswith("apps/api/"):
            apps_api = True
        elif path.endswith(".md") or path.startswith("docs/") or path in DOCS_NAMES:
            continue
        else:
            all_pkgs = True

    if all_pkgs:
        python = api = web = apps_api = True

    return {
        "python": python,
        "api": api,
        "web": web,
        "apps_api": apps_api,
    }


def _flag(value: bool) -> str:
    return "true" if value else "false"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("changed_file", nargs="?", default="/tmp/changed.txt")
    args = parser.parse_args()

    files = [
        line.strip()
        for line in Path(args.changed_file).read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    result = detect(files)
    output = os.environ.get("GITHUB_OUTPUT")
    lines = [f"{key}={_flag(value)}" for key, value in result.items()]
    if output:
        with Path(output).open("a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
    print(" ".join(lines))


if __name__ == "__main__":
    main()
