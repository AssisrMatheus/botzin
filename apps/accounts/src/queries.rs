//! Typed SQL queries built once with `sea-query` (`INV-DATA-002`, `ADR 0060`, `T-509`).
//!
//! The native `rusqlite` adapter and Cloudflare D1 share these parameterized SQLite writes.
//! spec: docs/specs/networking/accounts.md

pub mod ledger;

use sea_query::{Expr, ExprTrait as _, Iden, OnConflict, Query, SqliteQueryBuilder, Values};

/// A built parameterized SQL statement (`?` placeholders in order).
pub type BuiltQuery = (String, Values);

/// Builds an anonymous report insert shared by native SQLite and production D1.
#[must_use]
pub fn insert_feedback(
    subject: &str,
    text: &str,
    now: i64,
    settings: Option<&str>,
    levers: Option<&str>,
    screenshot: Option<&[u8]>,
) -> BuiltQuery {
    Query::insert()
        .into_table("feedback")
        .columns([
            "subject",
            "text",
            "created_at",
            "settings",
            "levers",
            "screenshot",
        ])
        .values_panic([
            subject.into(),
            text.into(),
            now.into(),
            settings.into(),
            levers.into(),
            screenshot.map(<[u8]>::to_vec).into(),
        ])
        .build(SqliteQueryBuilder)
}

/// Table and column identifiers for `accounts`.
#[derive(Debug, Clone, Copy)]
pub enum Accounts {
    /// Table name `accounts`.
    Table,
    /// Primary key `id`.
    Id,
    /// Lowercase unique `username_canonical`.
    UsernameCanonical,
    /// Display `username_display`.
    UsernameDisplay,
    /// Random 16-byte `password_salt`.
    PasswordSalt,
    /// 32-byte `HMAC-SHA256` `password_hash`.
    PasswordHash,
    /// Integer `kdf_version`.
    KdfVersion,
    /// Monotonic `profile_revision`.
    ProfileRevision,
    /// Unix seconds `created_at`.
    CreatedAt,
    /// Optional lowercase e-mail address `email` (used only for password reset).
    Email,
    /// Unix seconds when the e-mail was verified `email_verified_at` (`NULL` while unverified).
    EmailVerifiedAt,
}

impl Iden for Accounts {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "accounts",
            Self::Id => "id",
            Self::UsernameCanonical => "username_canonical",
            Self::UsernameDisplay => "username_display",
            Self::PasswordSalt => "password_salt",
            Self::PasswordHash => "password_hash",
            Self::KdfVersion => "kdf_version",
            Self::ProfileRevision => "profile_revision",
            Self::CreatedAt => "created_at",
            Self::Email => "email",
            Self::EmailVerifiedAt => "email_verified_at",
        }
    }
}

/// Table and column identifiers for `sessions`.
#[derive(Debug, Clone, Copy)]
pub enum Sessions {
    /// Table name `sessions`.
    Table,
    /// Primary key `id`.
    Id,
    /// Foreign key `account_id`.
    AccountId,
    /// 32-byte `SHA-256(secret)` `secret_hash`.
    SecretHash,
    /// Unix seconds `last_verified_at`.
    LastVerifiedAt,
    /// Unix seconds `created_at`.
    CreatedAt,
}

impl Iden for Sessions {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "sessions",
            Self::Id => "id",
            Self::AccountId => "account_id",
            Self::SecretHash => "secret_hash",
            Self::LastVerifiedAt => "last_verified_at",
            Self::CreatedAt => "created_at",
        }
    }
}

/// Table and column identifiers for `profile_fields`.
#[derive(Debug, Clone, Copy)]
pub enum ProfileFields {
    /// Table name `profile_fields`.
    Table,
    /// Foreign key `account_id`.
    AccountId,
    /// Field key `field_name`.
    FieldName,
    /// Field value `field_value`.
    FieldValue,
    /// Unix seconds `updated_at`.
    UpdatedAt,
}

impl Iden for ProfileFields {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "profile_fields",
            Self::AccountId => "account_id",
            Self::FieldName => "field_name",
            Self::FieldValue => "field_value",
            Self::UpdatedAt => "updated_at",
        }
    }
}

/// Table and column identifiers for `login_throttles`.
#[derive(Debug, Clone, Copy)]
pub enum LoginThrottles {
    /// Table name `login_throttles`.
    Table,
    /// Primary key `username_canonical`.
    UsernameCanonical,
    /// Consecutive failure count `failed_attempts`.
    FailedAttempts,
    /// Unix seconds lock deadline `locked_until`.
    LockedUntil,
    /// Unix seconds `updated_at`.
    UpdatedAt,
}

impl Iden for LoginThrottles {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "login_throttles",
            Self::UsernameCanonical => "username_canonical",
            Self::FailedAttempts => "failed_attempts",
            Self::LockedUntil => "locked_until",
            Self::UpdatedAt => "updated_at",
        }
    }
}

/// Table and column identifiers for `password_resets`.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, Copy)]
pub enum PasswordResets {
    /// Table name `password_resets`.
    Table,
    /// Primary and foreign key `account_id`.
    AccountId,
    /// 32-byte `SHA-256(token)` `token_hash`.
    TokenHash,
    /// Unix seconds expiration `expires_at`.
    ExpiresAt,
    /// Unix seconds creation `created_at`.
    CreatedAt,
}

impl Iden for PasswordResets {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "password_resets",
            Self::AccountId => "account_id",
            Self::TokenHash => "token_hash",
            Self::ExpiresAt => "expires_at",
            Self::CreatedAt => "created_at",
        }
    }
}

/// Table and column identifiers for `email_verifications`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[derive(Debug, Clone, Copy)]
pub enum EmailVerifications {
    /// Table name `email_verifications`.
    Table,
    /// Primary and foreign key `account_id`.
    AccountId,
    /// 32-byte `SHA-256(token)` `token_hash`.
    TokenHash,
    /// Registration's `remember` flag (`0` or `1`).
    Remember,
    /// Unix seconds expiration `expires_at`.
    ExpiresAt,
    /// Unix seconds creation (and last send) `created_at`.
    CreatedAt,
}

impl Iden for EmailVerifications {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "email_verifications",
            Self::AccountId => "account_id",
            Self::TokenHash => "token_hash",
            Self::Remember => "remember",
            Self::ExpiresAt => "expires_at",
            Self::CreatedAt => "created_at",
        }
    }
}

/// Table and column identifiers for `reset_throttles`.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, Copy)]
pub enum ResetThrottles {
    /// Table name `reset_throttles`.
    Table,
    /// Primary and foreign key `account_id`.
    AccountId,
    /// Unix seconds timestamp of the last reset e-mail sent `last_sent_at`.
    LastSentAt,
}

impl Iden for ResetThrottles {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "reset_throttles",
            Self::AccountId => "account_id",
            Self::LastSentAt => "last_sent_at",
        }
    }
}

/// Builds `INSERT INTO accounts (...) VALUES (...)`.
#[must_use]
#[expect(
    clippy::too_many_arguments,
    reason = "maps 1-to-1 to the 9 columns of the accounts table"
)]
pub fn insert_account(
    id: &str,
    username_canonical: &str,
    username_display: &str,
    password_salt: &[u8],
    password_hash: &[u8],
    kdf_version: i64,
    profile_revision: i64,
    created_at: i64,
    email: Option<&str>,
    email_verified_at: Option<i64>,
) -> BuiltQuery {
    Query::insert()
        .into_table(Accounts::Table)
        .columns([
            Accounts::Id,
            Accounts::UsernameCanonical,
            Accounts::UsernameDisplay,
            Accounts::PasswordSalt,
            Accounts::PasswordHash,
            Accounts::KdfVersion,
            Accounts::ProfileRevision,
            Accounts::CreatedAt,
            Accounts::Email,
            Accounts::EmailVerifiedAt,
        ])
        .values_panic([
            id.into(),
            username_canonical.into(),
            username_display.into(),
            password_salt.to_vec().into(),
            password_hash.to_vec().into(),
            kdf_version.into(),
            profile_revision.into(),
            created_at.into(),
            email.into(),
            email_verified_at.into(),
        ])
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT ... FROM accounts WHERE username_canonical = ?`.
#[must_use]
pub fn select_account_by_canonical(username_canonical: &str) -> BuiltQuery {
    Query::select()
        .columns([
            Accounts::Id,
            Accounts::UsernameCanonical,
            Accounts::UsernameDisplay,
            Accounts::PasswordSalt,
            Accounts::PasswordHash,
            Accounts::KdfVersion,
            Accounts::ProfileRevision,
            Accounts::CreatedAt,
            Accounts::Email,
            Accounts::EmailVerifiedAt,
        ])
        .from(Accounts::Table)
        .and_where(Expr::col(Accounts::UsernameCanonical).eq(username_canonical))
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT ... FROM accounts WHERE id = ?`.
#[must_use]
pub fn select_account_by_id(account_id: &str) -> BuiltQuery {
    Query::select()
        .columns([
            Accounts::Id,
            Accounts::UsernameCanonical,
            Accounts::UsernameDisplay,
            Accounts::PasswordSalt,
            Accounts::PasswordHash,
            Accounts::KdfVersion,
            Accounts::ProfileRevision,
            Accounts::CreatedAt,
            Accounts::Email,
            Accounts::EmailVerifiedAt,
        ])
        .from(Accounts::Table)
        .and_where(Expr::col(Accounts::Id).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `UPDATE accounts SET email = ? WHERE id = ?`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn update_account_email(account_id: &str, email: Option<&str>) -> BuiltQuery {
    Query::update()
        .table(Accounts::Table)
        .value(Accounts::Email, email)
        .and_where(Expr::col(Accounts::Id).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn mark_email_verified(account_id: &str, now: i64) -> BuiltQuery {
    Query::update()
        .table(Accounts::Table)
        .value(
            Accounts::EmailVerifiedAt,
            Expr::cust_with_values("COALESCE(email_verified_at, ?)", [now]),
        )
        .and_where(Expr::col(Accounts::Id).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds the update that marks verified the account a live link names, by the link's token hash:
/// `UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = (SELECT account_id
/// FROM email_verifications WHERE token_hash = ? AND expires_at > ?)`.
///
/// `verify` runs it before it spends the link, so the account is never unverified without a live link, the
/// state in which a registration may replace it.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn mark_email_verified_by_token(token_hash: &[u8], now: i64) -> BuiltQuery {
    Query::update()
        .table(Accounts::Table)
        .value(
            Accounts::EmailVerifiedAt,
            Expr::cust_with_values("COALESCE(email_verified_at, ?)", [now]),
        )
        .and_where(Expr::cust_with_values(
            "id = (SELECT account_id FROM email_verifications WHERE token_hash = ? AND expires_at > ?)",
            [sea_query::Value::from(token_hash.to_vec()), sea_query::Value::from(now)],
        ))
        .build(SqliteQueryBuilder)
}

/// Builds the delete of the unverified account `username_canonical` whose link is gone or expired at `now`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn delete_expired_unverified_account(username_canonical: &str, now: i64) -> BuiltQuery {
    Query::delete()
        .from_table(Accounts::Table)
        .and_where(Expr::col(Accounts::UsernameCanonical).eq(username_canonical))
        .and_where(Expr::col(Accounts::EmailVerifiedAt).is_null())
        .and_where(Expr::cust_with_values(
            "NOT EXISTS (SELECT 1 FROM email_verifications \
             WHERE email_verifications.account_id = accounts.id AND email_verifications.expires_at > ?)",
            [now],
        ))
        .build(SqliteQueryBuilder)
}

/// Builds `UPDATE accounts SET password_salt = ?, password_hash = ?, kdf_version = ? WHERE id = ?`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn update_account_password(
    reset: &crate::store::PasswordResetRow,
    password_salt: &[u8],
    password_hash: &[u8],
    kdf_version: i64,
    now: i64,
) -> BuiltQuery {
    Query::update()
        .table(Accounts::Table)
        .value(Accounts::PasswordSalt, password_salt.to_vec())
        .value(Accounts::PasswordHash, password_hash.to_vec())
        .value(Accounts::KdfVersion, kdf_version)
        .value(Accounts::EmailVerifiedAt, Expr::cust_with_values("COALESCE(email_verified_at, ?)", [now]))
        .and_where(Expr::col(Accounts::Id).eq(reset.account_id.as_str()))
        .and_where(Expr::cust_with_values("EXISTS (SELECT 1 FROM password_resets WHERE account_id = accounts.id AND token_hash = ? AND expires_at > ?)", [sea_query::Value::from(reset.token_hash.to_vec()), now.into()]))
        .build(SqliteQueryBuilder)
}

/// Advances the profile revision only if it still matches the patch snapshot.
#[must_use]
pub fn update_account_revision(account_id: &str, revision: i64) -> BuiltQuery {
    Query::update()
        .table(Accounts::Table)
        .value(Accounts::ProfileRevision, revision)
        .and_where(Expr::col(Accounts::ProfileRevision).eq(revision.saturating_sub(1)))
        .and_where(Expr::col(Accounts::Id).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `INSERT INTO sessions (...) VALUES (...)`.
#[must_use]
pub fn insert_session(
    id: &str,
    account_id: &str,
    secret_hash: &[u8],
    last_verified_at: i64,
    created_at: i64,
) -> BuiltQuery {
    Query::insert()
        .into_table(Sessions::Table)
        .columns([
            Sessions::Id,
            Sessions::AccountId,
            Sessions::SecretHash,
            Sessions::LastVerifiedAt,
            Sessions::CreatedAt,
        ])
        .values_panic([
            id.into(),
            account_id.into(),
            secret_hash.to_vec().into(),
            last_verified_at.into(),
            created_at.into(),
        ])
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT ... FROM sessions WHERE id = ?`.
#[must_use]
pub fn select_session_by_id(session_id: &str) -> BuiltQuery {
    Query::select()
        .columns([
            Sessions::Id,
            Sessions::AccountId,
            Sessions::SecretHash,
            Sessions::LastVerifiedAt,
            Sessions::CreatedAt,
        ])
        .from(Sessions::Table)
        .and_where(Expr::col(Sessions::Id).eq(session_id))
        .build(SqliteQueryBuilder)
}

/// Builds `UPDATE sessions SET last_verified_at = ? WHERE id = ?`.
#[must_use]
pub fn update_session_last_verified(session_id: &str, last_verified_at: i64) -> BuiltQuery {
    Query::update()
        .table(Sessions::Table)
        .value(Sessions::LastVerifiedAt, last_verified_at)
        .and_where(Expr::col(Sessions::Id).eq(session_id))
        .build(SqliteQueryBuilder)
}

/// Builds `DELETE FROM sessions WHERE id = ?`.
#[must_use]
pub fn delete_session(session_id: &str) -> BuiltQuery {
    Query::delete()
        .from_table(Sessions::Table)
        .and_where(Expr::col(Sessions::Id).eq(session_id))
        .build(SqliteQueryBuilder)
}

/// Builds `DELETE FROM sessions WHERE account_id = ?`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn delete_sessions_for_account(account_id: &str) -> BuiltQuery {
    Query::delete()
        .from_table(Sessions::Table)
        .and_where(Expr::col(Sessions::AccountId).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT field_name, field_value FROM profile_fields WHERE account_id = ?`.
#[must_use]
pub fn select_profile_fields(account_id: &str) -> BuiltQuery {
    Query::select()
        .columns([ProfileFields::FieldName, ProfileFields::FieldValue])
        .from(ProfileFields::Table)
        .and_where(Expr::col(ProfileFields::AccountId).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `INSERT INTO profile_fields (...) VALUES (...) ON CONFLICT DO UPDATE`.
#[must_use]
pub fn upsert_profile_field(
    account_id: &str,
    field_name: &str,
    field_value: &str,
    updated_at: i64,
) -> BuiltQuery {
    Query::insert()
        .into_table(ProfileFields::Table)
        .columns([
            ProfileFields::AccountId,
            ProfileFields::FieldName,
            ProfileFields::FieldValue,
            ProfileFields::UpdatedAt,
        ])
        .values_panic([
            account_id.into(),
            field_name.into(),
            field_value.into(),
            updated_at.into(),
        ])
        .on_conflict(
            OnConflict::columns([ProfileFields::AccountId, ProfileFields::FieldName])
                .update_columns([ProfileFields::FieldValue, ProfileFields::UpdatedAt])
                .to_owned(),
        )
        .build(SqliteQueryBuilder)
}

/// Upserts one field from the account row only while the patch still owns the expected revision.
#[must_use]
pub fn patch_field(id: &str, name: &str, value: &str, now: i64, revision: i64) -> BuiltQuery {
    ("INSERT INTO profile_fields (account_id, field_name, field_value, updated_at)
      SELECT id, ?, ?, ? FROM accounts WHERE id = ? AND profile_revision = ?
      ON CONFLICT(account_id, field_name) DO UPDATE SET field_value = excluded.field_value, updated_at = excluded.updated_at".into(),
     Values(vec![name.into(), value.into(), now.into(), id.into(), revision.into()]))
}

/// Builds `DELETE FROM profile_fields WHERE account_id = ? AND field_name = ?`.
#[must_use]
pub fn delete_profile_field(account_id: &str, field_name: &str, revision: i64) -> BuiltQuery {
    Query::delete()
        .from_table(ProfileFields::Table)
        .and_where(Expr::col(ProfileFields::AccountId).eq(account_id))
        .and_where(Expr::col(ProfileFields::FieldName).eq(field_name))
        .and_where(Expr::cust_with_values("EXISTS (SELECT 1 FROM accounts WHERE id = profile_fields.account_id AND profile_revision = ?)", [revision]))
        .build(SqliteQueryBuilder)
}

/// Deletes the session if the cookie authenticates it.
#[must_use]
pub fn revoke_session(id: &str, hash: &[u8]) -> BuiltQuery {
    Query::delete()
        .from_table(Sessions::Table)
        .and_where(Expr::col(Sessions::Id).eq(id))
        .and_where(Expr::col(Sessions::SecretHash).eq(hash.to_vec()))
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT ... FROM login_throttles WHERE username_canonical = ?`.
#[must_use]
pub fn select_login_throttle(username_canonical: &str) -> BuiltQuery {
    Query::select()
        .columns([
            LoginThrottles::UsernameCanonical,
            LoginThrottles::FailedAttempts,
            LoginThrottles::LockedUntil,
            LoginThrottles::UpdatedAt,
        ])
        .from(LoginThrottles::Table)
        .and_where(Expr::col(LoginThrottles::UsernameCanonical).eq(username_canonical))
        .build(SqliteQueryBuilder)
}

/// Builds `INSERT INTO login_throttles (...) VALUES (...) ON CONFLICT DO UPDATE`.
#[must_use]
pub fn upsert_login_throttle(name: &str, now: i64, maximum: i64, duration: i64) -> BuiltQuery {
    Query::insert()
        .into_table(LoginThrottles::Table)
        .columns([
            LoginThrottles::UsernameCanonical,
            LoginThrottles::FailedAttempts,
            LoginThrottles::LockedUntil,
            LoginThrottles::UpdatedAt,
        ])
        .values_panic([name.into(), 1.into(), 0.into(), now.into()])
        .on_conflict(
            OnConflict::column(LoginThrottles::UsernameCanonical)
                .value(
                    LoginThrottles::FailedAttempts,
                    Expr::cust("CASE WHEN locked_until > 0 THEN 1 ELSE failed_attempts + 1 END"),
                )
                .value(
                    LoginThrottles::LockedUntil,
                    Expr::cust_with_values(
                        "CASE WHEN locked_until = 0 AND failed_attempts + 1 >= ? THEN ? ELSE 0 END",
                        [maximum, now.saturating_add(duration)],
                    ),
                )
                .value(LoginThrottles::UpdatedAt, now)
                .action_and_where(Expr::col(LoginThrottles::LockedUntil).lte(now))
                .to_owned(),
        )
        .build(SqliteQueryBuilder)
}

/// Builds `DELETE FROM login_throttles WHERE username_canonical = ?`.
#[must_use]
pub fn delete_login_throttle(username_canonical: &str) -> BuiltQuery {
    Query::delete()
        .from_table(LoginThrottles::Table)
        .and_where(Expr::col(LoginThrottles::UsernameCanonical).eq(username_canonical))
        .build(SqliteQueryBuilder)
}

/// Replaces a reset token only while the intended recipient owns this address.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn upsert_password_reset(
    reset: &crate::store::PasswordResetRow,
    recipient: &str,
) -> BuiltQuery {
    (
        "INSERT INTO password_resets (account_id, token_hash, expires_at, created_at)
      SELECT id, ?, ?, ? FROM accounts WHERE id = ? AND email = ?
      ON CONFLICT(account_id) DO UPDATE SET token_hash = excluded.token_hash,
          expires_at = excluded.expires_at, created_at = excluded.created_at"
            .into(),
        Values(vec![
            reset.token_hash.to_vec().into(),
            reset.expires_at.into(),
            reset.created_at.into(),
            reset.account_id.clone().into(),
            recipient.into(),
        ]),
    )
}

/// Builds `SELECT ... FROM password_resets WHERE token_hash = ?`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn select_password_reset_by_hash(token_hash: &[u8]) -> BuiltQuery {
    Query::select()
        .columns([
            PasswordResets::AccountId,
            PasswordResets::TokenHash,
            PasswordResets::ExpiresAt,
            PasswordResets::CreatedAt,
        ])
        .from(PasswordResets::Table)
        .and_where(Expr::col(PasswordResets::TokenHash).eq(token_hash.to_vec()))
        .build(SqliteQueryBuilder)
}

/// Builds `DELETE FROM password_resets WHERE account_id = ?`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn delete_password_reset(account_id: &str) -> BuiltQuery {
    Query::delete()
        .from_table(PasswordResets::Table)
        .and_where(Expr::col(PasswordResets::AccountId).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT last_sent_at FROM reset_throttles WHERE account_id = ?`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn select_reset_throttle(account_id: &str) -> BuiltQuery {
    Query::select()
        .columns([ResetThrottles::AccountId, ResetThrottles::LastSentAt])
        .from(ResetThrottles::Table)
        .and_where(Expr::col(ResetThrottles::AccountId).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `INSERT INTO reset_throttles (...) VALUES (...) ON CONFLICT(account_id) DO UPDATE`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn upsert_reset_throttle(account_id: &str, last_sent_at: i64, recipient: &str) -> BuiltQuery {
    (
        "INSERT INTO reset_throttles (account_id, last_sent_at)
      SELECT id, ? FROM accounts WHERE id = ? AND email = ?
      ON CONFLICT(account_id) DO UPDATE SET last_sent_at = excluded.last_sent_at"
            .into(),
        Values(vec![
            last_sent_at.into(),
            account_id.into(),
            recipient.into(),
        ]),
    )
}

/// Issues a verification link only for the current address of an unverified account.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn upsert_email_verification(
    row: &crate::store::EmailVerificationRow,
    recipient: Option<&str>,
) -> BuiltQuery {
    ("INSERT INTO email_verifications (account_id, token_hash, remember, expires_at, created_at)
      SELECT id, ?, ?, ?, ? FROM accounts WHERE id = ? AND email = ? AND email_verified_at IS NULL
      ON CONFLICT(account_id) DO UPDATE SET token_hash = excluded.token_hash, remember = excluded.remember,
          expires_at = excluded.expires_at, created_at = excluded.created_at".into(),
      Values(vec![row.token_hash.to_vec().into(), i64::from(row.remember).into(), row.expires_at.into(),
             row.created_at.into(), row.account_id.clone().into(), recipient.into()]))
}

/// Builds `SELECT ... FROM email_verifications WHERE token_hash = ?`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn select_email_verification_by_hash(token_hash: &[u8]) -> BuiltQuery {
    select_email_verification()
        .and_where(Expr::col(EmailVerifications::TokenHash).eq(token_hash.to_vec()))
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT ... FROM email_verifications WHERE account_id = ?`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn select_email_verification_by_account(account_id: &str) -> BuiltQuery {
    select_email_verification()
        .and_where(Expr::col(EmailVerifications::AccountId).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds `DELETE FROM email_verifications WHERE token_hash = ? AND expires_at > ? RETURNING ...`, the one
/// statement that reads and spends a link.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn claim_email_verification(token_hash: &[u8], now: i64) -> BuiltQuery {
    Query::delete()
        .from_table(EmailVerifications::Table)
        .and_where(Expr::col(EmailVerifications::TokenHash).eq(token_hash.to_vec()))
        .and_where(Expr::col(EmailVerifications::ExpiresAt).gt(now))
        .returning(Query::returning().columns([
            EmailVerifications::AccountId,
            EmailVerifications::TokenHash,
            EmailVerifications::Remember,
            EmailVerifications::ExpiresAt,
            EmailVerifications::CreatedAt,
        ]))
        .build(SqliteQueryBuilder)
}

/// The column list shared by the `email_verifications` selects.
fn select_email_verification() -> sea_query::SelectStatement {
    let mut select = Query::select();
    let _ = select
        .columns([
            EmailVerifications::AccountId,
            EmailVerifications::TokenHash,
            EmailVerifications::Remember,
            EmailVerifications::ExpiresAt,
            EmailVerifications::CreatedAt,
        ])
        .from(EmailVerifications::Table);
    select
}

/// Builds `DELETE FROM email_verifications WHERE account_id = ?`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn delete_email_verification(account_id: &str) -> BuiltQuery {
    Query::delete()
        .from_table(EmailVerifications::Table)
        .and_where(Expr::col(EmailVerifications::AccountId).eq(account_id))
        .build(SqliteQueryBuilder)
}
