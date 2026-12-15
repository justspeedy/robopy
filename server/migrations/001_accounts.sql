-- One-time migration for an existing D1 "scores" table (accounts with password + login sessions).
-- wrangler d1 execute robopy --remote --file=server/migrations/001_accounts.sql
ALTER TABLE scores ADD COLUMN password_hash TEXT;
ALTER TABLE scores ADD COLUMN password_salt TEXT;
ALTER TABLE scores ADD COLUMN solved TEXT;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  score_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_score ON sessions (score_id);
