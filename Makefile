# Phase 0 preflight: run exactly what CI runs, in the same order.
# The shared definition lives in scripts/ci_manifest.py.
# Fast mode is never implicit: pass FAST=1 or PREFLIGHT_FAST=1.

PYTHON ?= python
UV ?= uv

.PHONY: preflight lint typecheck test build secret-scan install drift-check cf-lint cf-typecheck cf-test cf-build

install:
	$(UV) pip install -e .
	$(UV) pip install pytest pytest-asyncio httpx ruff mypy build cryptography fastapi 'uvicorn[standard]' 'python-jose[cryptography]' asyncpg redis gunicorn

drift-check:
	$(PYTHON) scripts/check_ci_drift.py

lint:
	$(PYTHON) -m ruff check core config models screener scripts wheel_logging apps/api apps/worker apps/local tests

typecheck:
	$(PYTHON) -m mypy core/order_gateway.py core/risk_engine.py core/approval.py core/ledger.py core/kill_switch.py core/tenant.py core/secrets.py core/llm.py core/cli_gateway.py core/market_hours.py core/market_calendar.py core/broker config/risk.py config/features.py config/llm.py wheel_logging

test:
	TERM=xterm-256color COLUMNS=200 $(PYTHON) -m pytest tests/ apps/api/tests/ -q

build:
	$(PYTHON) -m build

cf-lint:
	cd cf && pnpm lint

cf-typecheck:
	cd cf && pnpm typecheck

cf-test:
	cd cf && pnpm test

cf-build:
	cd cf && pnpm build

secret-scan:
	$(PYTHON) scripts/secret_scan.py
	bash scripts/run_gitleaks.sh

preflight:
	$(PYTHON) scripts/preflight.py $(if $(FAST),--fast,)
