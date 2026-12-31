#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$ROOT"
if [[ -f .venv/bin/activate ]]; then
  # shellcheck disable=SC1091
  source .venv/bin/activate
fi
export PYTHONPATH="$ROOT"
bash .cursor/skills/verify-wheel-it/scripts/boot_stack.sh
python .cursor/skills/verify-wheel-it/scripts/verify.py
