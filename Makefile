# Phase 0 preflight: run exactly what CI runs.
# API and web jobs can be added later; this target already covers the
# existing Python package, API tests, lint, typecheck, build, and secret scan.

PYTHON ?= python
UV ?= uv

.PHONY: preflight lint typecheck test build secret-scan install

install:
	$(UV) pip install -e .
	$(UV) pip install pytest pytest-asyncio httpx ruff mypy build cryptography fastapi 'uvicorn[standard]' 'python-jose[cryptography]' asyncpg redis gunicorn

lint:
	$(PYTHON) -m ruff check core config models screener scripts wheel_logging apps/api tests

typecheck:
	$(PYTHON) -m mypy core/order_gateway.py core/risk_engine.py core/approval.py core/ledger.py core/kill_switch.py core/tenant.py core/secrets.py core/llm.py core/cli_gateway.py core/market_hours.py core/broker config/risk.py config/features.py config/llm.py wheel_logging

test:
	TERM=xterm-256color COLUMNS=200 $(PYTHON) -m pytest tests/ apps/api/tests/ -q

build:
	$(PYTHON) -m build

secret-scan:
	$(PYTHON) scripts/secret_scan.py
	bash scripts/run_gitleaks.sh

preflight: lint typecheck test build secret-scan
