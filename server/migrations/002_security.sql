-- Run once after 001_accounts.sql (new databases get this from server/schema.sql):
-- wrangler d1 execute robopy --remote --file=server/migrations/002_security.sql
ALTER TABLE scores ADD COLUMN password_iter INTEGER; -- PBKDF2 iterations this row was hashed with
UPDATE scores SET password_iter = 100000 WHERE password_hash IS NOT NULL;
