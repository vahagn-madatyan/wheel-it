-- 003_order_ledger_filled_at.sql
-- Persist the broker fill timestamp used by daily notional.
-- Apply after 002_phase0_safety.sql.

alter table public.order_ledger
    add column if not exists filled_at timestamptz;
