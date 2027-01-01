-- Approved and sent limit prices are ledger facts.
ALTER TABLE order_ledger ADD COLUMN limit_price REAL;
ALTER TABLE order_ledger ADD COLUMN sent_limit_price REAL;
