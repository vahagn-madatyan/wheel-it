-- Fill time is a ledger fact for the New York trade-date notional bucket.
ALTER TABLE order_ledger ADD COLUMN filled_at TEXT;
