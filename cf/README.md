# Cloudflare port (local only)

This workspace is the start of the Workers port. Nothing here is deployed.

- `api/` — TypeScript API Worker, D1 migrations, Durable Object per trading account
- `web/` — Next.js / OpenNext scaffold only

Local commands from `cf/`:

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

Copy `api/.dev.vars.example` to `api/.dev.vars` for `wrangler dev`. Do not commit `.dev.vars`.

Beta Worker name: `wheel-it-api`  
Registered Alpaca redirect URI: `https://wheel-it-api.vmadatyan96.workers.dev/api/alpaca/oauth/callback`  
Local dev uses `ALPACA_OAUTH_REDIRECT_URI` from `.dev.vars`. The callback stays on `wheel-it-api` even if the web app later lives on another Worker.
