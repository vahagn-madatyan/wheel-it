#!/usr/bin/env python3
"""Scan the repository for likely committed secrets.

Used by ``make preflight`` and CI so local and remote checks match.
Placeholder values in tests and docs are ignored.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SKIP_DIRS = {
    ".git",
    ".venv",
    "venv",
    "node_modules",
    ".next",
    ".open-next",
    ".wrangler",
    "__pycache__",
    ".planning",
    "wheel_it.egg-info",
    "dist",
    "build",
}

SKIP_FILES = {
    "uv.lock",
    "package-lock.json",
    "pnpm-lock.yaml",
}

PATTERNS = [
    ("aws_access_key", re.compile(r"AKIA[0-9A-Z]{16}")),
    ("private_key", re.compile(r"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----")),
    ("slack_token", re.compile(r"xox[baprs]-[0-9A-Za-z-]{10,}")),
    ("github_pat", re.compile(r"ghp_[0-9A-Za-z]{36}")),
    ("generic_secret_assignment", re.compile(
        r"""(?i)(alpaca_secret_key|secret_key|api_secret)\s*=\s*['\"][A-Za-z0-9/+=]{20,}['\"]"""
    )),
]

ALLOWLIST_SUBSTRINGS = [
    "your_private_key",
    "your_public_key",
    "test-secret",
    "test-key",
    "fake-key",
    "explicit-secret",
    "explicit-key",
    "SUPERSECRET",
    "PKTESTSECRETVALUE",
    "alpaca-secret-key-VALUE-999",
    "sk-test-alpaca-api-key-12345",
    "AKTEST123",
    "verify-fake-key-user-a",
    "verify-fake-secret-user-a",
    "verify-fake-key-user-b",
    "verify-fake-secret-user-b",
    "local-supabase-jwt-secret",
    "local-anon-key",
]


def iter_files():
    for path in ROOT.rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.name in SKIP_FILES:
            continue
        if path.suffix.lower() in {".png", ".jpg", ".jpeg", ".gif", ".pdf", ".pyc", ".woff", ".woff2"}:
            continue
        yield path


def main() -> int:
    findings: list[str] = []
    for path in iter_files():
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for lineno, line in enumerate(text.splitlines(), start=1):
            if any(token in line for token in ALLOWLIST_SUBSTRINGS):
                continue
            for name, pattern in PATTERNS:
                if pattern.search(line):
                    findings.append(f"{path.relative_to(ROOT)}:{lineno}:{name}")
    if findings:
        print("Secret scan failed:")
        for item in findings:
            print(f"  {item}")
        return 1
    print("Secret scan passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
