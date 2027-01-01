# Cloudflare preflight: run the same cf checks as CI, in the same order.

.PHONY: preflight cf-install cf-lint cf-typecheck cf-test cf-build cf-e2e secret-scan

cf-install:
	cd cf && pnpm install --frozen-lockfile

cf-lint:
	cd cf && pnpm lint

cf-typecheck:
	cd cf && pnpm typecheck

cf-test:
	cd cf && pnpm test

cf-build:
	cd cf && pnpm build

cf-e2e:
	cd cf/web && pnpm exec playwright install --with-deps chromium
	cd cf && pnpm e2e

secret-scan:
	python3 scripts/secret_scan.py
	bash scripts/run_gitleaks.sh

preflight: cf-install cf-lint cf-typecheck cf-test cf-build cf-e2e secret-scan
