-- Historical sales record per CRM-source sale, keyed by its external id, so a
-- scheduled re-fetch can detect new/changed/cancelled records instead of
-- treating every fetch as the full picture.

CREATE TABLE sales_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_sale_id TEXT NOT NULL,
  external_agent_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('sale','cancellation')),
  occurred_at TEXT NOT NULL,
  category TEXT,
  item TEXT,
  raw_payload TEXT,                          -- JSON snapshot of the record as fetched
  is_cancelled INTEGER NOT NULL DEFAULT 0,   -- current known state — independent of `type` at first sight
  first_seen_payroll_id INTEGER REFERENCES payrolls(id),
  last_seen_payroll_id INTEGER REFERENCES payrolls(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX idx_sales_history_external_sale_id ON sales_history(external_sale_id);
CREATE INDEX idx_sales_history_agent ON sales_history(external_agent_id);
CREATE INDEX idx_sales_history_occurred_at ON sales_history(occurred_at);
CREATE INDEX idx_sales_history_is_cancelled ON sales_history(is_cancelled);

-- One row per fetch attempt — audit trail for what a scheduled sync actually saw.
CREATE TABLE sales_fetch_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payroll_id INTEGER REFERENCES payrolls(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  records_fetched INTEGER NOT NULL DEFAULT 0,
  records_new INTEGER NOT NULL DEFAULT 0,
  records_changed INTEGER NOT NULL DEFAULT 0,
  records_cancelled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('success','failed')) DEFAULT 'success',
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
