-- Self-service admin management, replacing the hardcoded ADMIN_EMAILS
-- wrangler.toml var. Seeded with the current admin so nobody is locked out
-- on deploy.
CREATE TABLE admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  added_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO admin_users (email, added_by) VALUES ('alexneborachkoupwork@gmail.com', 'migration-seed');
