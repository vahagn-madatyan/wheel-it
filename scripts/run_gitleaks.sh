#!/usr/bin/env bash
# Run gitleaks the same way locally and in CI.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="8.24.3"
BIN="${GITLEAKS_BIN:-}"

if [[ -z "${BIN}" ]]; then
  if command -v gitleaks >/dev/null 2>&1; then
    BIN="$(command -v gitleaks)"
  else
    TMP="$(mktemp -d)"
    curl -sSL "https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/gitleaks_${VERSION}_linux_x64.tar.gz" \
      | tar -xz -C "${TMP}" gitleaks
    BIN="${TMP}/gitleaks"
  fi
fi

"${BIN}" detect --no-git --source "${ROOT}" --config "${ROOT}/.gitleaks.toml" --redact --verbose
