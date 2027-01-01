-- Local Postgres stand-in for Supabase auth + Phase 0 tables.
-- Used by the verification skill. Does not talk to a hosted project.

create extension if not exists pgcrypto;

create schema if not exists auth;

create table if not exists auth.users (
    id uuid primary key default gen_random_uuid(),
    email text unique not null,
    encrypted_password text not null,
    created_at timestamptz default now() not null
);

create table if not exists public.profiles (
    id         uuid references auth.users not null primary key,
    email      text,
    tier       text default 'free' not null,
    created_at timestamptz default now() not null,
    updated_at timestamptz default now() not null
);

create table if not exists public.api_keys (
    id              bigint generated always as identity primary key,
    user_id         uuid references public.profiles(id) on delete cascade not null,
    provider        text not null,
    key_name        text not null,
    encrypted_value bytea not null,
    encrypted_dek   bytea not null,
    nonce           bytea not null,
    dek_nonce       bytea not null,
    is_paper        boolean default true,
    created_at      timestamptz default now() not null,
    updated_at      timestamptz default now() not null,
    unique(user_id, provider, key_name)
);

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

create table if not exists public.global_kill_switch (
    id          boolean primary key default true,
    tripped     boolean default false not null,
    reason      text,
    updated_at  timestamptz default now() not null,
    constraint global_kill_switch_singleton check (id)
);

insert into public.global_kill_switch (id, tripped)
values (true, false)
on conflict (id) do nothing;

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
