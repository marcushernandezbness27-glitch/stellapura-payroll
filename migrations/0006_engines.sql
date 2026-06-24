-- Admin-uploadable commission engines, validated against stored fixtures
-- before being eligible for activation.

CREATE TABLE engine_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT UNIQUE NOT NULL,
  source_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_validation','validated','active','rejected','archived')) DEFAULT 'pending_validation',
  validation_report TEXT,            -- JSON: { ok, errors[], fixtureResults: [{label, diffs, error?}] }
  uploaded_by TEXT NOT NULL,
  activated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_engine_versions_status ON engine_versions(status);

-- Baseline snapshots an uploaded engine gets diffed against. Defaults to the
-- most recent real payroll's EngineInput, run through whichever engine
-- produced it, so there's always a realistic A/B comparison without the
-- admin needing to hand-build test data.
-- Persisted so a later engine upload can replay a real payroll's exact input
-- as a fixture, without needing to reconstruct it from sales_history + agents.
ALTER TABLE payrolls ADD COLUMN engine_input_json TEXT;

CREATE TABLE engine_fixtures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  input_json TEXT NOT NULL,
  baseline_engine_version TEXT NOT NULL,
  baseline_output_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
