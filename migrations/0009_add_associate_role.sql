-- Adds the "associate" role, matching the real legacy engine's 5-role
-- hierarchy (Trainee/JrAssociate/Associate/SeniorAssociate/ManagingPartner) —
-- our schema previously had only 4. SQLite can't ALTER a CHECK constraint
-- directly, so the table is recreated. D1 enforces foreign keys
-- unconditionally (PRAGMA foreign_keys=OFF and defer_foreign_keys both
-- proved unsupported) — so payments, which references agents, has to be
-- recreated too, in dependency order: create both _new tables pointing at
-- each other correctly, copy data, drop the referencing table (payments)
-- before the referenced one (agents), then rename both back.

CREATE TABLE agents_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_agent_id TEXT UNIQUE NOT NULL,
  worker_id TEXT,
  leader_id INTEGER REFERENCES agents_new(id),
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('managing_partner','senior_associate','associate','jr_associate','trainee')),
  holdback_cents INTEGER NOT NULL DEFAULT 0,
  onboarded INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO agents_new SELECT * FROM agents;

CREATE TABLE payments_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payroll_id INTEGER NOT NULL REFERENCES payrolls(id),
  agent_id INTEGER NOT NULL REFERENCES agents_new(id),
  recipient_id INTEGER NOT NULL REFERENCES agents_new(id),
  amount_cents INTEGER NOT NULL DEFAULT 0,
  holdback_prior_cents INTEGER NOT NULL DEFAULT 0,
  holdback_new_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('created','requested','skipped','paid','failed')) DEFAULT 'created',
  comment TEXT,
  payload TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO payments_new SELECT * FROM payments;

DROP TABLE payments;
DROP TABLE agents;

ALTER TABLE agents_new RENAME TO agents;
ALTER TABLE payments_new RENAME TO payments;

CREATE INDEX idx_agents_external_id ON agents(external_agent_id);
CREATE INDEX idx_agents_leader_id ON agents(leader_id);
CREATE INDEX idx_payments_payroll_id ON payments(payroll_id);
CREATE INDEX idx_payments_agent_id ON payments(agent_id);
CREATE INDEX idx_payments_status ON payments(status);
