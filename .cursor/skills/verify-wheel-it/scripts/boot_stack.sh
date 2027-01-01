#!/usr/bin/env bash
# Boot the local hosted-style stack for verification.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
ART="${VERIFY_ARTIFACTS:-$ROOT/artifacts/verify-wheel-it}"
LOG="$ART/logs"
mkdir -p "$LOG" "$ART/screenshots"

cd "$ROOT"
if [[ -f .venv/bin/activate ]]; then
  # shellcheck disable=SC1091
  source .venv/bin/activate
fi

export DATABASE_URL="${DATABASE_URL:-postgresql://wheelit:wheelit@127.0.0.1:5432/wheelit}"
export SUPABASE_JWT_SECRET="${SUPABASE_JWT_SECRET:-local-supabase-jwt-secret}"
export APP_ENCRYPTION_SECRET="${APP_ENCRYPTION_SECRET:-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=}"
export NEXT_PUBLIC_SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:-http://127.0.0.1:54321}"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-local-anon-key}"
export API_URL="${API_URL:-http://127.0.0.1:8000}"
export CORS_ORIGINS="${CORS_ORIGINS:-http://127.0.0.1:3000,http://localhost:3000}"
export PYTHONPATH="$ROOT"

refuse_live() {
  local value="${1:-}"
  if [[ "$value" == *"api.alpaca.markets"* && "$value" != *"paper-api.alpaca.markets"* ]]; then
    echo "live Alpaca endpoint refused: $value" >&2
    exit 1
  fi
}

if [[ "${VERIFY_REAL_PAPER:-}" == "1" ]]; then
  if [[ -z "${ALPACA_API_KEY:-}" || -z "${ALPACA_SECRET_KEY:-}" ]]; then
    echo "SKIP real paper: ALPACA_API_KEY / ALPACA_SECRET_KEY not set"
    exit 0
  fi
  export ALPACA_TRADING_BASE_URL="https://paper-api.alpaca.markets"
  export ALPACA_DATA_BASE_URL="https://data.alpaca.markets"
  refuse_live "$ALPACA_TRADING_BASE_URL"
else
  export ALPACA_TRADING_BASE_URL="http://127.0.0.1:8100"
  export ALPACA_DATA_BASE_URL="http://127.0.0.1:8100"
  export ALPACA_BASE_URL="http://127.0.0.1:8100"
fi
refuse_live "${ALPACA_TRADING_BASE_URL:-}"
refuse_live "${ALPACA_BASE_URL:-}"

python - <<'PY'
import asyncio, os, asyncpg
from pathlib import Path
sql = Path("apps/api/migrations/000_local_standin.sql").read_text()
async def main():
    conn = await asyncpg.connect(os.environ["DATABASE_URL"])
    await conn.execute(sql)
    await conn.execute("ALTER TABLE order_ledger ADD COLUMN IF NOT EXISTS filled_at timestamptz")
    await conn.close()
asyncio.run(main())
PY

start() {
  local name="$1"
  shift
  if [[ -f "$ART/$name.pid" ]] && kill -0 "$(cat "$ART/$name.pid")" 2>/dev/null; then
    echo "$name already running"
    return
  fi
  nohup "$@" >"$LOG/$name.log" 2>&1 &
  echo $! >"$ART/$name.pid"
}

start auth python -m uvicorn apps.local.auth_server:app --host 127.0.0.1 --port 54321
if [[ "${VERIFY_REAL_PAPER:-}" != "1" ]]; then
  start fake python -m uvicorn apps.local.alpaca_paper_fake:app --host 127.0.0.1 --port 8100
fi
# Verification harness installs test-only calendar and earnings fakes.
start api python -m uvicorn apps.local.verify_api:app --host 127.0.0.1 --port 8000
start worker python -m apps.local.verify_worker

cat > apps/web/.env.local <<EOF
NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
API_URL=$API_URL
EOF

if [[ ! -d apps/web/node_modules ]]; then
  (cd apps/web && npm ci)
fi
start web bash -lc "cd '$ROOT/apps/web' && API_URL='$API_URL' NEXT_PUBLIC_SUPABASE_URL='$NEXT_PUBLIC_SUPABASE_URL' NEXT_PUBLIC_SUPABASE_ANON_KEY='$NEXT_PUBLIC_SUPABASE_ANON_KEY' npm run dev -- --hostname 127.0.0.1 --port 3000"

wait_http() {
  local url="$1"
  local name="$2"
  for _ in $(seq 1 60); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      echo "$name ready"
      return 0
    fi
    sleep 1
  done
  echo "$name failed to become ready: $url" >&2
  tail -50 "$LOG/$name.log" >&2 || true
  return 1
}

wait_http "http://127.0.0.1:54321/auth/v1/health" auth
if [[ "${VERIFY_REAL_PAPER:-}" != "1" ]]; then
  wait_http "http://127.0.0.1:8100/health" fake
fi
wait_http "http://127.0.0.1:8000/api/health" api
wait_http "http://127.0.0.1:3000/login" web
echo "stack ready"
