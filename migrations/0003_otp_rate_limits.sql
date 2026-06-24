-- Replaces the KV-based rate limit counter (otp.ts), which had a genuine
-- read-then-write race: concurrent requests could all read a stale count
-- below the limit before any of them wrote the increment. A single atomic
-- UPSERT...RETURNING in D1 closes that — SQLite serializes access to the row
-- within one statement, so two concurrent requests can never both "win".
CREATE TABLE otp_rate_limits (
  rate_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL DEFAULT (datetime('now'))
);
