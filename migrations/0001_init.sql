-- Core schema. All money amounts are stored as integer cents — never floats.

CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_agent_id TEXT UNIQUE NOT NULL,   -- id in the CRM source (SaraPlus-style)
  worker_id TEXT,                           -- id in the payment processor (ADP-style)
  leader_id INTEGER REFERENCES agents(id),
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('managing_partner','senior_associate','jr_associate','trainee')),
  holdback_cents INTEGER NOT NULL DEFAULT 0,
  onboarded INTEGER NOT NULL DEFAULT 0,     -- boolean
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_agents_external_id ON agents(external_agent_id);
CREATE INDEX idx_agents_leader_id ON agents(leader_id);

CREATE TABLE payrolls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL CHECK (status IN ('initiated','processing','calculated','submitted','completed')) DEFAULT 'initiated',
  start_date TEXT,
  end_date TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  failure INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  hold_until TEXT,
  hold_reason TEXT,
  engine_version TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_payrolls_status ON payrolls(status);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payroll_id INTEGER NOT NULL REFERENCES payrolls(id),
  agent_id INTEGER NOT NULL REFERENCES agents(id),
  recipient_id INTEGER NOT NULL REFERENCES agents(id),
  amount_cents INTEGER NOT NULL DEFAULT 0,
  holdback_prior_cents INTEGER NOT NULL DEFAULT 0,
  holdback_new_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('created','requested','skipped','paid','failed')) DEFAULT 'created',
  comment TEXT,
  payload TEXT,                              -- raw JSON snapshot from the engine
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_payments_payroll_id ON payments(payroll_id);
CREATE INDEX idx_payments_agent_id ON payments(agent_id);
CREATE INDEX idx_payments_status ON payments(status);

CREATE TABLE agent_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_agent_id TEXT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  zip_code TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','done','failed')) DEFAULT 'pending',
  comment TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE system_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,                      -- 'payroll' | 'etl' | 'scheduler' | 'payment_processor' | 'health'
  level TEXT NOT NULL CHECK (level IN ('info','warning','error','success')) DEFAULT 'info',
  message TEXT NOT NULL,
  meta TEXT,                                  -- JSON blob, flexible
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_system_events_created_at ON system_events(created_at);

CREATE TABLE otp_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('admin','agent')),
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_otp_codes_email_purpose ON otp_codes(email, purpose);
