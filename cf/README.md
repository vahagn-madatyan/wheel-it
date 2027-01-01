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

OAuth redirect path: `/api/alpaca/oauth/callback`
