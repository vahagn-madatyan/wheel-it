# Wheel-it design principles

Status: draft
Approved by owner: pending
Owner of this file: Wheel It Trading Safety coordinator

These principles describe how wheel-it should keep changing. They come first from the owner's public vision, corrections, and merged or still-open pull request record, then from the last ~100 commits on `main`. A principle marked **Proposal** is inferred and is not yet an owner decision.

The repository is public. These files stay free of secrets, private conversations, account identifiers, and personal trading details.

## Hard constraints

These are not optional tradeoffs.

- Hosted trading stays paper-only. Production config sets `PAPER_ONLY` to true, points at the paper trading host, and refuses a live boot unless live trading is explicitly opted in. Evidence: [`cf/api/wrangler.jsonc`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/api/wrangler.jsonc), [`cf/api/src/paperOnly.ts`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/api/src/paperOnly.ts), merged [#17](https://github.com/vahagn-madatyan/wheel-it/pull/17) and [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18).
- A person approves each paper order. Auto-approve stays off. Evidence: [`cf/api/src/risk/config.ts`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/api/src/risk/config.ts) (`requireHumanApproval: true`, `autoApprove: false`), [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18).
- Missing quotes, account data, earnings, chains, calendar, or a broker token fail closed. Evidence: [`cf/api/src/sources.ts`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/api/src/sources.ts), [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18).
- Secrets, API keys, and allowlist emails stay out of the repository. Evidence: [`SECURITY.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/SECURITY.md), [`cf/README.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/README.md), secret scanning on `main`.
- Agents do not merge or deploy. The owner merges. Evidence: owner merges of [#15](https://github.com/vahagn-madatyan/wheel-it/pull/15), [#17](https://github.com/vahagn-madatyan/wheel-it/pull/17), and [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18); Phase 0 pull requests [#12](https://github.com/vahagn-madatyan/wheel-it/pull/12) and [#13](https://github.com/vahagn-madatyan/wheel-it/pull/13) remain open.

## 1. Keep every paper order behind one safety path

**Why.** The public product is a wheel: sell cash-secured puts, handle assignment, sell covered calls, repeat. The hosted beta is useful only if a bug, a retry, or a second user cannot place a live or unapproved order. The owner merged the Cloudflare safety port and the paper-only web app, and left the older Python gateway pull requests unmerged.

**Prefer.**
- One order gateway, paper mode, human approval, kill switch, and a ledger with idempotent client order ids.
- Limit orders only. Covered calls require enough shares. Puts stay cash-secured and out of the money.
- Tenant isolation: one user cannot read or change another user's budget, approvals, or positions.
- Origin checks on mutating requests. Paper-key verify hits the paper host only.

**Avoid.**
- Direct broker submits from UI, CLI helpers, or background jobs.
- Bulk approve, auto-approve, or silent retries of a write that may already have gone through.
- Treating a missing or unreadable trading status as "clear to trade."

**Exceptions.**
- Local and test runs may use the fake broker and seeded sample users. Those paths stay off in production.
- Closing or liquidating a held paper position still goes through the same gateway and kill switch.

**Evidence.**
- Merged [#17](https://github.com/vahagn-madatyan/wheel-it/pull/17): Cloudflare TypeScript safety port, nothing deployed.
- Merged [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18): paper-only web app, paper API keys as the beta connection, OAuth flag off, kill-switch reason, Origin CSRF.
- Open [#12](https://github.com/vahagn-madatyan/wheel-it/pull/12): Phase 0 paper-only gateway, still unmerged; the hosted path that landed is the Cloudflare port.
- Commit [`7516fb4`](https://github.com/vahagn-madatyan/wheel-it/commit/7516fb4): reject ITM puts and rank by extrinsic premium.
- Commit [`a09ae05`](https://github.com/vahagn-madatyan/wheel-it/commit/a09ae05): total capital budget flag.

## 2. Fail closed, and label what free data cannot provide

**Why.** Wheel decisions depend on quotes, earnings, and chains. A skipped check looks like a pass. The owner merged [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18) with free-tier screening: Massive reference and daily aggregates, Alpaca indicative options, Finnhub earnings. Paid snapshot endpoints stay unused. Free-plan null fundamentals are labeled "not available on free data" and those filters are not applied. Missing earnings, quotes, and chains still fail closed.

**Prefer.**
- Cheap-first screening, then fail closed when a required field is missing or a free-plan rate limit is hit.
- Cache free-plan stock results and keep the Massive limiter at the documented free-plan rate.
- Show the user which filters did not run.
- Keep one contract per underlying when ranking proposals.

**Avoid.**
- Calling paid snapshot endpoints on the free plan.
- Treating a missing earnings row as "earnings are far away."
- Inventing fundamentals the free overview does not return.
- Ranking ITM premium as if it were extrinsic yield.

**Exceptions.**
- On `massive-free` and `local-fake`, P/E, ROE, margins, dividend, beta, D/E, and sales growth may be skipped when the free overview leaves them unset. Present values still apply. This beta exception landed with [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18).
- A later fundamentals source may turn those filters back on when values exist.

**Evidence.**
- Merged [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18), including the free-plan limits section.
- [`cf/README.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/README.md): free-tier sources, 5 requests per minute, fail closed, no paid snapshot.
- [`README.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/README.md): `--top-n` for free API tiers; OTM puts; call strike at or above cost basis.
- Commit [`85e851e`](https://github.com/vahagn-madatyan/wheel-it/commit/85e851e): recommended commands for free API tiers.
- Commit [`7516fb4`](https://github.com/vahagn-madatyan/wheel-it/commit/7516fb4): ITM rejection and extrinsic ranking.

## 3. Make the paper app operable on a phone, with a clean modern UI

**Why.** The owner merged a mobile-first Next.js app in `cf/web` and then opened [#19](https://github.com/vahagn-madatyan/wheel-it/pull/19) to redesign all eight screens phone-first, defaulting to dark, with the paper-only banner always visible and the kill switch one tap away. Older design notes in the repo asked for a dark-first fintech UI with a mobile bottom nav. The current `main` UI is the merged [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18) app; [#19](https://github.com/vahagn-madatyan/wheel-it/pull/19) is still open.

**Prefer.**
- Phone-first layout, 44px touch targets, safe-area padding, light and dark themes.
- Paper-only banner on every screen. Kill switch reachable without hunting.
- Plain status: pending approval with countdown, capital at risk against the confirmed budget, and a warning when exposure exceeds that budget.
- Client proposals send only the underlying and the choice. The server picks the contract.
- iPhone-size checks for UI work. Chromium at 393×852 is the local stand-in until Safari is available.

**Avoid.**
- Desktop-only tables as the only way to approve or stop trading.
- Hiding Settings controls under the tab bar.
- Showing a cut-off or failed request as an empty list or a success.
- Shipping a redesign that weakens approval, kill switch, or paper-only checks.

**Exceptions.**
- Local sample users and the fake broker are for development. Production does not show the local user switcher.
- iPhone Safari itself may be unverified on a Linux worker. Say so, and keep the Chromium iPhone viewport check.

**Evidence.**
- Merged [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18): mobile-first UI, paper banner, iPhone Settings padding, exposure warning.
- Open [#19](https://github.com/vahagn-madatyan/wheel-it/pull/19): owner-opened phone-first redesign; not merged.
- [`cf/web/e2e/wheel.spec.ts`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/web/e2e/wheel.spec.ts): two-user flow and screenshots at 393×852 and 1440×900.

## 4. Stay on free data and a lean operating budget

**Proposal.** The free-tier screening path is already on `main`. The lean GitHub Actions change is still an open draft, [#20](https://github.com/vahagn-madatyan/wheel-it/pull/20). Treating Actions minutes as a hard budget is inferred from that open PR and from current `main` CI, which still runs the full Cloudflare suite on every pull request and on push to `main`.

**Why.** The hosted beta is built around free Massive, Alpaca indicative, and Finnhub earnings. The Python README already tells free-tier users to cap `--top-n`. Current `main` CI runs `make preflight` on pull requests and on push to `main`, including Playwright. Docs-only work should not spend that suite.

**Prefer.**
- Free-plan endpoints, D1 cache, and the 5 requests per minute Massive limiter.
- Local `make preflight` before asking CI to repeat the same checks.
- Docs-only commits that skip CI (`[skip ci]`), and draft pull requests until the owner wants review.
- Affected-package tests on pull requests once a lean CI change is approved.

**Avoid.**
- Paid market-data snapshots for the beta screener.
- Running the full suite on every docs push.
- Adding a paid service without a local experiment (see principle 5).

**Exceptions.**
- Secret scanning still belongs on changes that can leak credentials.
- The owner may approve a paid data source later. Until then, free-tier limits stay.

**Evidence.**
- Merged [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18) and [`cf/README.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/README.md).
- [`README.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/README.md) free-tier `--top-n` guidance.
- [`.github/workflows/ci.yml`](https://github.com/vahagn-madatyan/wheel-it/blob/main/.github/workflows/ci.yml) on current `main`.
- Open draft [#20](https://github.com/vahagn-madatyan/wheel-it/pull/20): lean Actions; not merged. Do not fold unrelated docs into that PR.

## 5. Prove a substantial change locally before building it

**Proposal.** This is the empirical-research practice requested for this draft. It is not yet an owner-approved principle.

**Why.** The last ~100 commits include a long Python CLI history and a later Cloudflare rewrite. Several plausible additions (paid snapshots, live trading, OAuth on by default, a new UI dependency) would spend time or money before anyone knew they helped. A short local experiment is cheaper than a large unmeasured build.

**Prefer.**
- For a substantial new feature, dependency, or paid service: a local experiment of at most 2 hours.
- A written recommendation: build, don't build, or inconclusive, with the evidence.
- Record that recommendation in the pull request.
- Name the principle and the goal metric the work serves.

**Avoid.**
- Adding a paid API, a new runtime, or a large feature because it is fashionable.
- Treating a unit test of a helper as a live run of the product.
- Inventing baseline numbers. Write `unknown` and the reason.

**Exceptions.**
- A docs-only change, a one-line safety fix, or a revert does not need a 2-hour experiment.
- Safety fail-closed fixes still land even when a metric is unknown.

**Evidence.**
- This draft and [`AGENTS.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/AGENTS.md) once merged.
- Merged [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18): free-plan path chosen over paid snapshots after the free endpoints were checked.
- Open [#19](https://github.com/vahagn-madatyan/wheel-it/pull/19): redesign lists what was not verified (iPhone Safari) instead of claiming it.

## Sources checked

- Public repo visibility: `vahagn-madatyan/wheel-it` is public.
- Owner vision on `main`: [`README.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/README.md), [`cf/README.md`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/README.md).
- Merged pull requests: [#1](https://github.com/vahagn-madatyan/wheel-it/pull/1), [#2](https://github.com/vahagn-madatyan/wheel-it/pull/2), [#3](https://github.com/vahagn-madatyan/wheel-it/pull/3), [#6](https://github.com/vahagn-madatyan/wheel-it/pull/6), [#7](https://github.com/vahagn-madatyan/wheel-it/pull/7), [#9](https://github.com/vahagn-madatyan/wheel-it/pull/9), [#15](https://github.com/vahagn-madatyan/wheel-it/pull/15), [#17](https://github.com/vahagn-madatyan/wheel-it/pull/17), [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18).
- Open pull requests used as direction, not as landed behavior: [#12](https://github.com/vahagn-madatyan/wheel-it/pull/12), [#13](https://github.com/vahagn-madatyan/wheel-it/pull/13), [#16](https://github.com/vahagn-madatyan/wheel-it/pull/16), [#19](https://github.com/vahagn-madatyan/wheel-it/pull/19), [#20](https://github.com/vahagn-madatyan/wheel-it/pull/20).
- Closed pull requests in this repository were merged. There is no public closed-unmerged owner rejection to cite.
- Last ~100 commits on `main`, from [`87cf6fa`](https://github.com/vahagn-madatyan/wheel-it/commit/87cf6fa) back through the 2026-03 Python screener history.
