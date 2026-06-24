-- Generic runtime-editable settings, since wrangler.toml vars require a
-- redeploy to change. Home for the ADP sandbox/real toggle now, and future
-- flags (scheduling enabled, auto-submit) without another migration.
CREATE TABLE admin_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
