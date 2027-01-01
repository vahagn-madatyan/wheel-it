# Verify wheel-it

Use this after changing the hosted app, order gateway, auth, or tenant isolation.

## Command

```bash
bash .cursor/skills/verify-wheel-it/scripts/run.sh
```

Default mode uses a local Alpaca paper fake and needs no broker keys. Optional real paper:

```bash
VERIFY_REAL_PAPER=1 bash .cursor/skills/verify-wheel-it/scripts/run.sh
```

That mode runs only when `ALPACA_API_KEY` and `ALPACA_SECRET_KEY` are set, and it skips cleanly otherwise. Live Alpaca hosts are refused.

## What it checks

Boots local auth, Postgres, the paper fake, FastAPI, the worker, and Next.js. The verification harness starts `apps.local.verify_api` and `apps.local.verify_worker`, which install a test-only always-open market calendar and a fake earnings provider. Production still uses the real calendar and fail-closed earnings. Two users sign up in Playwright and each:

1. Connect a paper broker account
2. Run the put screener
3. Queue a cash-secured put from a server-built proposal and confirm no broker order exists before approval
4. Approve, wait for the worker to submit, then simulate assignment and sell a covered call from a server proposal
5. Liquidate or trip the kill switch

Also asserts user A cannot see or act on user B's positions, orders, or credentials; client-authored liquidation intents are refused; live orders are refused without opt-in; credentials never appear in logs or API responses.

Screenshots land in `artifacts/verify-wheel-it/screenshots/`. Logs land in `artifacts/verify-wheel-it/logs/`.

## Failures

The script prints `FAIL <step>` and exits nonzero. Read the matching screenshot, then the API/worker/web logs in the artifacts folder. A pending order that already has a broker id means the approval gate leaked. A 200 on another user's run, order, or key route means tenant isolation failed.
