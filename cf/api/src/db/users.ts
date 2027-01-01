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

export async function listOwnedAccounts(
  db: D1Database,
  userId: string,
): Promise<
  Array<{
    account_id: string;
    budget: number;
    kill_switch: number;
    budget_confirmed: number;
  }>
> {
  const rows = await db
    .prepare(
      "SELECT account_id, budget, kill_switch, budget_confirmed FROM account_settings WHERE user_id = ?",
    )
    .bind(userId)
    .all<{
      account_id: string;
      budget: number;
      kill_switch: number;
      budget_confirmed: number;
    }>();
  return rows.results ?? [];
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
  options: { confirmed?: boolean } = {},
): Promise<void> {
  const now = new Date().toISOString();
  const confirmed = options.confirmed ? 1 : 0;
  await db
    .prepare(
      `INSERT OR IGNORE INTO account_settings
       (user_id, account_id, paper, live_trading_opt_in, budget, budget_confirmed, kill_switch, auto_approve, created_at, updated_at)
       VALUES (?, ?, 1, 0, 10000, ?, 0, 0, ?, ?)`,
    )
    .bind(userId, accountId, confirmed, now, now)
    .run();
}

export async function confirmAccountBudget(
  db: D1Database,
  userId: string,
  accountId: string,
  budget: number,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE account_settings
       SET budget = ?, budget_confirmed = 1, updated_at = ?
       WHERE user_id = ? AND account_id = ?`,
    )
    .bind(budget, now, userId, accountId)
    .run();
}

export function tradingAccountId(userId: string, accountId: string): string {
  return `${userId}:${accountId}`;
}
