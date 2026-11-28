-- Password reset and optional e-mail support (T-513, ADR 0060, INV-DATA-002).
-- Forward-only SQLite migration applied after 0001_init.sql.

ALTER TABLE accounts ADD COLUMN email TEXT;

CREATE TABLE password_resets (
    account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE reset_throttles (
    account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    last_sent_at INTEGER NOT NULL
) STRICT;
