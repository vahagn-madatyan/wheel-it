# Cloudflare port (local only)

This workspace is the start of the Workers port. Nothing here is deployed.

- `api/` — TypeScript API Worker, D1 migrations, Durable Object per trading account
- `web/` — Next.js app served same-origin with the API (`/api/*` rewrites to the Worker)

## Local UI + API

From `cf/`:

```bash
pnpm install
pnpm dev
```

`pnpm dev` copies `api/.dev.vars.example` to `api/.dev.vars` when needed, applies D1 migrations, starts the API Worker on `127.0.0.1:8788` with `ENVIRONMENT=local` and `WHEEL_DEV_AUTH=1`, and starts Next.js on `127.0.0.1:3000`. The browser talks only to the Next origin. `/api` is proxied to the Worker.

Local users: `alice` and `bob` via the header `X-Wheel-Dev-User` (the UI user switcher). The fake broker seeds realistic paper positions, quotes, and chains. The local calendar stays open so paper flows work after hours and on NY holidays. Screening and trading stay closed until the budget is confirmed in Settings.

Beta connection path: paper API keys in Settings (`POST /api/keys/alpaca` with `api_key` / `secret_key`, `is_paper: true`). Keys are shown masked. Verify calls `GET /v2/account` on the paper trading host only. Alpaca Connect OAuth is built at `/connect/alpaca` and stays behind `WHEEL_ALPACA_OAUTH_ENABLED` (off by default) until the Alpaca Connect compliance review.

The market calendar uses the dedicated Worker secrets `ALPACA_CALENDAR_KEY_ID` and `ALPACA_CALENDAR_SECRET`. `.dev.vars.example` lists placeholders only.

Production screening uses free-tier sources only. Massive (`MASSIVE_API_KEY`) supplies stock reference data and daily aggregates from `api.massive.com`. Alpaca's free indicative options feed supplies chains, greeks, and quotes with the user's paper key. Finnhub (`FINNHUB_API_KEY`, or a Finnhub key stored in Settings) supplies earnings. Massive free-plan calls are cached in D1 and limited to 5 requests per minute. Missing or rate-limited data fails closed with a message in the Screener. Local and test runs keep the fake market adapters. The screener never calls Massive `/v3/snapshot/options` or other paid snapshot endpoints.

Cloudflare Access allowlisting for the beta is a single email configured in Access, outside this repository. Do not hardcode that email in code.

Do not commit `.dev.vars`. The example KEK is a local placeholder, not a production secret.

Other commands from `cf/`:

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
pnpm e2e
```

Beta Worker name: `wheel-it-api`  
Registered Alpaca redirect URI: `https://wheel-it-api.vmadatyan96.workers.dev/api/alpaca/oauth/callback`  
Local OAuth callback: `http://127.0.0.1:3000/api/alpaca/oauth/callback` after the Next rewrite, or the API port if you hit the Worker directly. Successful OAuth redirects to `/settings?oauth=connected`.
