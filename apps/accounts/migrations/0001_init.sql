-- Initial schema for optional Botzin accounts (T-509, ADR 0060, INV-DATA-002).
-- Forward-only SQLite migration applied by `wrangler d1 migrations apply` and by the native rusqlite test adapter.

CREATE TABLE accounts (
    id TEXT PRIMARY KEY NOT NULL,
    username_canonical TEXT NOT NULL UNIQUE,
    username_display TEXT NOT NULL,
    password_salt BLOB NOT NULL,
    password_hash BLOB NOT NULL,
    kdf_version INTEGER NOT NULL,
    profile_revision INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    secret_hash BLOB NOT NULL,
    last_verified_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_sessions_account_id ON sessions(account_id);

CREATE TABLE profile_fields (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    field_name TEXT NOT NULL,
    field_value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, field_name)
) STRICT;

CREATE TABLE login_throttles (
    username_canonical TEXT PRIMARY KEY NOT NULL,
    failed_attempts INTEGER NOT NULL,
    locked_until INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;
