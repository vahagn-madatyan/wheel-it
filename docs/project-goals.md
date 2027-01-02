# Wheel-it project goals

Status: draft
Approved by owner: pending
Owner of this file: Wheel It Trading Safety coordinator

Targets below are proposals. Baselines were measured locally on 2027-01-02 against `main` at [`87cf6fa`](https://github.com/vahagn-madatyan/wheel-it/commit/87cf6fa). Sample data is labeled. A cell says `unknown` when the number was not measured, with the reason.

The repository is public. These goals omit secrets, private conversations, account identifiers, and personal trading details.

## Primary outcome

A paper-only user can complete one wheel decision cycle — confirm budget, screen, propose, approve, see the ledger, trip the kill switch — without a live order, a skipped safety gate, or a cross-user leak.

| Scope | Metric | Baseline (date) | Target | Measurement method | Responsible |
| --- | --- | --- | --- | --- | --- |
| Whole project | Paper-safe cycle success: local two-user Playwright flow passes, paper banner visible, kill switch blocks a new proposal, second user cannot see the first user's proposal | 1/1 cycle passed (2027-01-02). Sample data: local fake broker and seeded local users, not a live paper account. Elapsed 45.67s including local servers. | Proposal: keep 1/1 on every change that touches `cf/`; 0 live orders | `cd cf && pnpm e2e` on the worker VM, Chromium. First test in [`cf/web/e2e/wheel.spec.ts`](https://github.com/vahagn-madatyan/wheel-it/blob/main/cf/web/e2e/wheel.spec.ts). | Wheel It Trading Safety coordinator |
| Trading safety API (`cf/api`) | Safety and API unit tests passing | 326 passed, 0 failed (2027-01-02): 211 worker + 115 node. `pnpm test` 19.51s. Sample data: in-memory and fake broker fixtures. | Proposal: 326+ passing, 0 failed; no safety assertion relaxed | `cd cf && pnpm test` | Trading safety worker |
| Screener (`cf/api` screener + UI) | Local put screen returns a labeled result or a fail-closed error; free-plan gaps stay labeled | Playwright screener step passed on sample fake data (2027-01-02). Live Massive/Finnhub screen: unknown — this VM has no owner market-data keys, and production is not deployed. | Proposal: local fake screen stays green; live screen measured only after the owner provides keys | Local e2e screener step; live screen is a separate owner-keyed run | Screener worker |
| Web UI (`cf/web`) | Eight screens render at iPhone 393×852 and desktop 1440×900, light and dark, with the paper banner | 1/1 screenshot-matrix test passed (2027-01-02) in Chromium. Sample data: local fake broker. iPhone Safari: unknown — WebKit/iPhone Safari is not available on this Linux VM. | Proposal: Chromium matrix stays green; Safari checked when a phone or WebKit run exists | Second test in `cf/web/e2e/wheel.spec.ts` | UI worker |
| Python CLI (repo root) | `tests/` pass on a wide terminal | 446 passed, 1 failed (2027-01-02). Failure: `tests/test_put_screener.py::TestPutScreenerCLI::test_cli_help` — help text truncated, `SYMBOLS` missing. `TERM=xterm COLUMNS=200`. Elapsed 1.89s. Current `main` CI does not run these Python tests. | Proposal: 447 passed, 0 failed | `python -m pytest tests/ -q` after `uv pip install -e .` | Python CLI worker |
| CI and secrets | Local secret scan clean; docs-only work spends no Actions minutes | Secret scan passed and gitleaks found no leaks (2027-01-02), 1.32s. On this docs draft, `[skip ci]` kept `ci.yml` from starting. GitHub default CodeQL scanning still started. Exact billed minutes: unknown — the billing API was not queried. Current `main` CI still runs `make preflight` on pull requests and on push to `main`. | Proposal: docs-only PRs start 0 repo CI jobs; secret scan stays clean | `make secret-scan`; GitHub `[skip ci]` on docs-only commits | Coordinator |

Lint and typecheck on `cf/` also passed locally on 2027-01-02 (`pnpm lint` and `pnpm typecheck`, 7.34s combined). That is a guardrail check, not the primary outcome.

## Not doing now

- Live-money trading, or turning `PAPER_ONLY` off.
- Turning Alpaca Connect OAuth on. The flag stays off until a compliance review.
- Paid Massive snapshot endpoints.
- Merging or deploying from an agent.
- Folding this docs work into open CI draft [#20](https://github.com/vahagn-madatyan/wheel-it/pull/20).
- Treating the unmerged Python Phase 0 pull requests ([#12](https://github.com/vahagn-madatyan/wheel-it/pull/12), [#13](https://github.com/vahagn-madatyan/wheel-it/pull/13)) as the hosted product. `main` hosts the Cloudflare app from [#17](https://github.com/vahagn-madatyan/wheel-it/pull/17) and [#18](https://github.com/vahagn-madatyan/wheel-it/pull/18).
- Claiming iPhone Safari or a live paper-account cycle from this Linux VM.

## Guardrails

- **Safety.** Paper-only boot, human approval, kill switch, fail closed on missing data, tenant isolation, no live broker host. A goal is missed if a cycle "succeeds" by skipping a gate.
- **Cost.** Stay on free-tier market data. Do not spend Actions minutes on docs-only changes. Do not add a paid service without a local experiment of at most 2 hours and a build / don't build / inconclusive note in the pull request.
- **Clean modern UI.** Phone-first layout, paper banner, readable status, light and dark, 44px targets. UI work names principle 3 and the Web UI metric.
- **iOS phone tests where relevant.** Any UI change runs the 393×852 Chromium checks. If Safari cannot run, write `unknown` and the reason. Do not treat a desktop-only screenshot as an iPhone result.

## Last review

2027-01-02. Draft written from public `main`, merged pull requests, open pull requests, and local VM measurements. Owner approval: pending. Next review: after the owner approves or edits these files, or after [#19](https://github.com/vahagn-madatyan/wheel-it/pull/19) or [#20](https://github.com/vahagn-madatyan/wheel-it/pull/20) lands.
