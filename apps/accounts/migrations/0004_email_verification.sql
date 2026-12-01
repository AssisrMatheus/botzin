-- E-mail verification at registration (T-531, INV-DATA-002).
-- Forward-only SQLite migration applied after 0003_progression.sql.
-- spec: docs/specs/networking/accounts.md#e-mail-verification

ALTER TABLE accounts ADD COLUMN email_verified_at INTEGER;

-- Accounts that exist before this migration count as verified, with or without an address.
UPDATE accounts SET email_verified_at = created_at;

-- One live verification link per unverified account; `created_at` doubles as the last send time.
CREATE TABLE email_verifications (
    account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL UNIQUE,
    remember INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
