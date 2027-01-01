-- D1 schema translated from the Postgres Phase 0 migrations.
-- Isolation is enforced in application code.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT,
  access_sub TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  key_name TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  encrypted_dek TEXT NOT NULL,
  nonce TEXT NOT NULL,
  dek_nonce TEXT NOT NULL,
  is_paper INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, provider, key_name)
);

CREATE TABLE IF NOT EXISTS screening_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  params TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS screening_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES screening_runs(id) ON DELETE CASCADE,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS account_settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  paper INTEGER NOT NULL DEFAULT 1,
  live_trading_opt_in INTEGER NOT NULL DEFAULT 0,
  budget REAL NOT NULL DEFAULT 10000,
  kill_switch INTEGER NOT NULL DEFAULT 0,
  auto_approve INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, account_id)
);

CREATE TABLE IF NOT EXISTS global_kill_switch (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  tripped INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO global_kill_switch (id, tripped, reason, updated_at)
VALUES (1, 0, NULL, '1970-01-01T00:00:00Z');

-- Audit copy of the Durable Object ledger. The DO remains the only writer
-- of live order state; this table is an append/update replica for queries.
-- status includes pending_approval, approved, submitting, submitted,
-- rejected, and expired. A submitting row is reconciled by client_order_id.
CREATE TABLE IF NOT EXISTS order_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  client_order_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  intent_type TEXT NOT NULL,
  qty INTEGER NOT NULL,
  notional REAL NOT NULL,
  status TEXT NOT NULL,
  broker_order_id TEXT,
  approval_id TEXT,
  reject_reasons TEXT,
  intent_payload TEXT,
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  UNIQUE (user_id, client_order_id)
);

CREATE TABLE IF NOT EXISTS order_approvals (
  approval_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  client_order_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS llm_spend (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  spent_usd REAL NOT NULL DEFAULT 0,
  cap_usd REAL NOT NULL DEFAULT 1.00,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_verifier TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  account_id TEXT,
  event_type TEXT NOT NULL,
  payload TEXT,
  created_at TEXT NOT NULL
);
