-- 002_phase0_safety.sql
-- Multi-user safety foundations. Apply later via Supabase; do not run against
-- a live project as part of Phase 0.

-- Per-account trading settings. Live trading stays off unless opted in.
create table if not exists public.account_settings (
    user_id               uuid references public.profiles(id) on delete cascade not null,
    account_id            text not null,
    paper                 boolean default true not null,
    live_trading_opt_in   boolean default false not null,
    budget                numeric default 10000 not null,
    kill_switch           boolean default false not null,
    auto_approve          boolean default false not null,
    created_at            timestamptz default now() not null,
    updated_at            timestamptz default now() not null,
    primary key (user_id, account_id)
);

-- Global kill switch (single row).
create table if not exists public.global_kill_switch (
    id          boolean primary key default true,
    tripped     boolean default false not null,
    reason      text,
    updated_at  timestamptz default now() not null,
    constraint global_kill_switch_singleton check (id)
);

-- Order ledger with unique client order IDs per user.
-- status includes pending_approval, approved, submitting, submitted,
-- rejected, and expired. A submitting row is reconciled by looking up
-- client_order_id at the broker; it is never blindly resubmitted.
create table if not exists public.order_ledger (
    id                uuid primary key default gen_random_uuid(),
    user_id           uuid references public.profiles(id) on delete cascade not null,
    account_id        text not null,
    client_order_id   text not null,
    symbol            text not null,
    intent_type       text not null,
    qty               integer not null,
    notional          numeric not null,
    status            text not null,
    broker_order_id   text,
    approval_id       uuid,
    reject_reasons    jsonb,
    intent_payload    jsonb,
    created_at        timestamptz default now() not null,
    submitted_at      timestamptz,
    filled_at         timestamptz,
    unique (user_id, client_order_id)
);

-- Human approvals. Expire after 15 minutes or at market close.
create table if not exists public.order_approvals (
    approval_id       uuid primary key default gen_random_uuid(),
    user_id           uuid references public.profiles(id) on delete cascade not null,
    account_id        text not null,
    client_order_id   text not null,
    status            text not null default 'pending',
    created_at        timestamptz default now() not null,
    expires_at        timestamptz not null,
    decided_at        timestamptz
);

-- Per-user LLM spend tracking.
create table if not exists public.llm_spend (
    user_id     uuid references public.profiles(id) on delete cascade not null,
    spent_usd   numeric default 0 not null,
    cap_usd     numeric default 1.00 not null,
    updated_at  timestamptz default now() not null,
    primary key (user_id)
);

alter table public.account_settings enable row level security;
alter table public.order_ledger enable row level security;
alter table public.order_approvals enable row level security;
alter table public.llm_spend enable row level security;

create policy "account_settings_own" on public.account_settings
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

create policy "order_ledger_own" on public.order_ledger
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

create policy "order_approvals_own" on public.order_approvals
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

create policy "llm_spend_own" on public.llm_spend
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
