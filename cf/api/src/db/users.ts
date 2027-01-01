export async function ensureUser(
  db: D1Database,
  userId: string,
  email: string | null,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO users (id, email, access_sub, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET email = excluded.email, updated_at = excluded.updated_at`,
    )
    .bind(userId, email, userId, now, now)
    .run();
}

export async function getOwnedAccount(
  db: D1Database,
  userId: string,
  accountId: string,
): Promise<Record<string, unknown> | null> {
  return db
    .prepare(
      "SELECT * FROM account_settings WHERE user_id = ? AND account_id = ?",
    )
    .bind(userId, accountId)
    .first();
}

export async function ensureAccount(
  db: D1Database,
  userId: string,
  accountId: string,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO account_settings
       (user_id, account_id, paper, live_trading_opt_in, budget, kill_switch, auto_approve, created_at, updated_at)
       VALUES (?, ?, 1, 0, 10000, 0, 0, ?, ?)`,
    )
    .bind(userId, accountId, now, now)
    .run();
}

export function tradingAccountId(userId: string, accountId: string): string {
  return `${userId}:${accountId}`;
}
