#!/usr/bin/env bash
# Run gitleaks the same way locally and in CI.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="8.24.3"
# Published SHA-256 for gitleaks_8.24.3_linux_x64.tar.gz
SHA256="9991e0b2903da4c8f6122b5c3186448b927a5da4deef1fe45271c3793f4ee29c"
BIN="${GITLEAKS_BIN:-}"

if [[ -z "${BIN}" ]]; then
  if command -v gitleaks >/dev/null 2>&1; then
    BIN="$(command -v gitleaks)"
  else
    TMP="$(mktemp -d)"
    ARCHIVE="${TMP}/gitleaks_${VERSION}_linux_x64.tar.gz"
    curl -sSL -o "${ARCHIVE}" \
      "https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/gitleaks_${VERSION}_linux_x64.tar.gz"
    echo "${SHA256}  ${ARCHIVE}" | sha256sum -c -
    tar -xz -C "${TMP}" -f "${ARCHIVE}" gitleaks
    BIN="${TMP}/gitleaks"
  fi
fi

"${BIN}" detect --no-git --source "${ROOT}" --config "${ROOT}/.gitleaks.toml" --redact --verbose
