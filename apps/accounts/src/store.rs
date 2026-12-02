//! Swappable SQL persistence adapter trait and `sea-query`-backed store (`INV-DATA-002`, `T-509`).
//!
//! Replacing SQLite/D1 with another SQL database requires implementing [`SqlExecutor`] and
//! providing that database's migrations; no service or query-calling code changes.
//! spec: docs/specs/networking/accounts.md

use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;

use sea_query::Value;
use thiserror::Error;

use crate::crypto::{PASSWORD_HASH_LEN, USER_SALT_LEN};
use crate::queries;

/// Boxed future used by [`SqlExecutor`] so both `!Send` wasm32 D1 and native adapters share one trait.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + 'a>>;

/// Errors returned by a SQL database adapter or row decoder.
#[derive(Debug, Error)]
pub enum StoreError {
    /// A unique constraint (such as `accounts.username_canonical`) was violated.
    #[error("unique constraint violation")]
    UniqueViolation,
    /// A required column was missing or had an unexpected SQL type.
    #[error("invalid database row: {0}")]
    InvalidRow(String),
    /// Backend database error.
    #[error("database error: {0}")]
    Backend(String),
}

/// One typed value returned from a SQL query row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SqlValue {
    /// SQL `NULL`.
    Null,
    /// SQL 64-bit signed integer.
    Integer(i64),
    /// SQL UTF-8 text.
    Text(String),
    /// SQL binary blob.
    Blob(Vec<u8>),
}

/// One row returned from [`SqlExecutor::query_all`], keyed by column name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SqlRow {
    /// Column name to value map.
    pub columns: BTreeMap<String, SqlValue>,
}

impl SqlRow {
    /// Reads a required `TEXT` column.
    ///
    /// # Errors
    /// Returns [`StoreError::InvalidRow`] when the column is absent or not `TEXT`.
    pub fn get_text(&self, name: &str) -> Result<String, StoreError> {
        match self.columns.get(name) {
            Some(SqlValue::Text(s)) => Ok(s.clone()),
            _ => Err(StoreError::InvalidRow(format!(
                "missing text column {name}"
            ))),
        }
    }

    /// Reads an optional `TEXT` column (`NULL` becomes `None`).
    ///
    /// # Errors
    /// Returns [`StoreError::InvalidRow`] when the column is absent or neither `TEXT` nor `NULL`.
    pub fn get_optional_text(&self, name: &str) -> Result<Option<String>, StoreError> {
        match self.columns.get(name) {
            Some(SqlValue::Text(s)) => Ok(Some(s.clone())),
            Some(SqlValue::Null) => Ok(None),
            _ => Err(StoreError::InvalidRow(format!(
                "missing nullable text column {name}"
            ))),
        }
    }

    /// Reads a required `INTEGER` column.
    ///
    /// # Errors
    /// Returns [`StoreError::InvalidRow`] when the column is absent or not `INTEGER`.
    pub fn get_i64(&self, name: &str) -> Result<i64, StoreError> {
        match self.columns.get(name) {
            Some(SqlValue::Integer(n)) => Ok(*n),
            _ => Err(StoreError::InvalidRow(format!(
                "missing integer column {name}"
            ))),
        }
    }

    /// Reads an optional `INTEGER` column (`NULL` becomes `None`).
    ///
    /// # Errors
    /// Returns [`StoreError::InvalidRow`] when the column is absent or neither `INTEGER` nor `NULL`.
    pub fn get_optional_i64(&self, name: &str) -> Result<Option<i64>, StoreError> {
        match self.columns.get(name) {
            Some(SqlValue::Integer(n)) => Ok(Some(*n)),
            Some(SqlValue::Null) => Ok(None),
            _ => Err(StoreError::InvalidRow(format!(
                "missing nullable integer column {name}"
            ))),
        }
    }

    /// Reads a required `BLOB` column.
    ///
    /// # Errors
    /// Returns [`StoreError::InvalidRow`] when the column is absent or not `BLOB`.
    pub fn get_blob(&self, name: &str) -> Result<Vec<u8>, StoreError> {
        match self.columns.get(name) {
            Some(SqlValue::Blob(b)) => Ok(b.clone()),
            _ => Err(StoreError::InvalidRow(format!(
                "missing blob column {name}"
            ))),
        }
    }
}

/// Swappable async SQL executor implemented once per database backend (`INV-DATA-002`).
// spec: docs/specs/networking/accounts.md
pub trait SqlExecutor {
    /// Runs a `SELECT` query and returns all rows.
    fn query_all<'a>(
        &'a self,
        sql: &'a str,
        values: &'a [Value],
    ) -> BoxFuture<'a, Result<Vec<SqlRow>, StoreError>>;

    /// Runs a single `INSERT`, `UPDATE`, or `DELETE` statement and returns affected row count.
    fn execute<'a>(
        &'a self,
        sql: &'a str,
        values: &'a [Value],
    ) -> BoxFuture<'a, Result<u64, StoreError>>;

    /// Runs a sequence of write statements atomically and returns the final statement’s affected row count.
    fn execute_batch<'a>(
        &'a self,
        statements: &'a [(String, Vec<Value>)],
    ) -> BoxFuture<'a, Result<u64, StoreError>>;
}

/// One row from the `accounts` table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountRow {
    /// Account identifier.
    pub id: String,
    /// Lowercase canonical username.
    pub username_canonical: String,
    /// Original display username.
    pub username_display: String,
    /// 16-byte per-user salt.
    pub password_salt: [u8; USER_SALT_LEN],
    /// 32-byte `HMAC-SHA256` digest.
    pub password_hash: [u8; PASSWORD_HASH_LEN],
    /// Client KDF version.
    pub kdf_version: i64,
    /// Current profile revision.
    pub profile_revision: i64,
    /// Creation timestamp (unix seconds).
    pub created_at: i64,
    /// Optional lowercase e-mail address used only for password reset.
    pub email: Option<String>,
    /// Unix seconds when the e-mail was verified; `None` while the account is unverified.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub email_verified_at: Option<i64>,
}

/// One row from the `email_verifications` table.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmailVerificationRow {
    /// Owning account id.
    pub account_id: String,
    /// `SHA-256(token_bytes)` digest.
    pub token_hash: [u8; 32],
    /// The registration's `remember` flag.
    pub remember: bool,
    /// Expiration timestamp (unix seconds).
    pub expires_at: i64,
    /// Creation (and last send) timestamp (unix seconds).
    pub created_at: i64,
}

/// One row from the `password_resets` table.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PasswordResetRow {
    /// Owning account id.
    pub account_id: String,
    /// `SHA-256(token_bytes)` digest.
    pub token_hash: [u8; 32],
    /// Expiration timestamp (unix seconds).
    pub expires_at: i64,
    /// Creation timestamp (unix seconds).
    pub created_at: i64,
}

/// One row from the `sessions` table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRow {
    /// 80-bit lowercase base32 session id.
    pub id: String,
    /// Owning account id.
    pub account_id: String,
    /// `SHA-256(secret)` digest.
    pub secret_hash: [u8; 32],
    /// Last activity timestamp (unix seconds).
    pub last_verified_at: i64,
    /// Creation timestamp (unix seconds).
    pub created_at: i64,
}

/// One row from the `login_throttles` table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThrottleRow {
    /// Lowercase canonical username.
    pub username_canonical: String,
    /// Failed login attempts in the current window.
    pub failed_attempts: i64,
    /// Lockout expiration timestamp in unix seconds (`0` if not locked).
    pub locked_until: i64,
    /// Last update timestamp (unix seconds).
    pub updated_at: i64,
}

/// Parameters for creating a new unverified account alongside its initial profile fields and link.
#[derive(Debug, Clone)]
pub struct CreateAccountInput<'a> {
    /// Account row to insert.
    pub account: &'a AccountRow,
    /// Initial synced profile fields uploaded on registration.
    pub fields: &'a BTreeMap<String, String>,
    /// Verification link row to insert.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub verification: &'a EmailVerificationRow,
    /// Current timestamp (unix seconds).
    pub now: i64,
}

/// Account persistence store built over any [`SqlExecutor`] using [`crate::queries`].
// spec: docs/specs/networking/accounts.md
pub struct SqlAccountStore<E> {
    /// Underlying swappable SQL executor.
    executor: E,
}

impl<E: SqlExecutor> SqlAccountStore<E> {
    /// Wraps an executor in the account store.
    #[must_use]
    pub const fn new(executor: E) -> Self {
        Self { executor }
    }

    /// Borrows the underlying executor (useful in tests for schema inspection).
    #[must_use]
    pub const fn executor(&self) -> &E {
        &self.executor
    }

    /// Inserts one anonymous report and its receipt time.
    ///
    /// # Errors
    /// Returns the database error if the insert fails.
    pub async fn save_feedback(
        &self,
        subject: &str,
        text: &str,
        now: i64,
        settings: Option<&str>,
        levers: Option<&str>,
        screenshot: Option<&[u8]>,
    ) -> Result<(), StoreError> {
        let (sql, vals) =
            queries::insert_feedback(subject, text, now, settings, levers, screenshot);
        match self.executor.execute(&sql, &vals.0).await? {
            1 => Ok(()),
            _ => Err(StoreError::Backend(
                "feedback insert was not confirmed".into(),
            )),
        }
    }

    /// Atomically inserts a new unverified account, its initial profile fields, and its verification link.
    ///
    /// # Errors
    /// Returns [`StoreError::UniqueViolation`] if the canonical username already exists.
    pub async fn create_account(&self, input: CreateAccountInput<'_>) -> Result<(), StoreError> {
        let mut stmts = Vec::with_capacity(input.fields.len().saturating_add(2));
        let (sql, vals) = queries::insert_account(
            &input.account.id,
            &input.account.username_canonical,
            &input.account.username_display,
            &input.account.password_salt,
            &input.account.password_hash,
            input.account.kdf_version,
            input.account.profile_revision,
            input.account.created_at,
            input.account.email.as_deref(),
            input.account.email_verified_at,
        );
        stmts.push((sql, vals.0));

        for (name, value) in input.fields {
            let (f_sql, f_vals) =
                queries::upsert_profile_field(&input.account.id, name, value, input.now);
            stmts.push((f_sql, f_vals.0));
        }

        let (v_sql, v_vals) =
            queries::upsert_email_verification(input.verification, input.account.email.as_deref());
        stmts.push((v_sql, v_vals.0));

        self.executor.execute_batch(&stmts).await.map(|_| ())
    }

    /// Deletes the unverified account `username_canonical` when its link is gone or expired at `now`,
    /// freeing its username.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub async fn delete_expired_unverified_account(
        &self,
        username_canonical: &str,
        now: i64,
    ) -> Result<(), StoreError> {
        let (sql, vals) = queries::delete_expired_unverified_account(username_canonical, now);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Replaces the account's verification link.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub async fn save_email_verification(
        &self,
        row: &EmailVerificationRow,
        recipient: &str,
    ) -> Result<bool, StoreError> {
        let (sql, vals) = queries::upsert_email_verification(row, Some(recipient));
        Ok(self.executor.execute(&sql, &vals.0).await? == 1)
    }

    /// Spends the unexpired verification link with this `SHA-256(token_bytes)` and returns it, in one
    /// `DELETE ... RETURNING` statement, so a replayed or concurrent request finds nothing.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub async fn claim_email_verification(
        &self,
        token_hash: &[u8; 32],
        now: i64,
    ) -> Result<Option<EmailVerificationRow>, StoreError> {
        let (sql, vals) = queries::claim_email_verification(token_hash, now);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(decode_email_verification_row).transpose()
    }

    /// Looks up the account's current verification link.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub async fn find_email_verification_by_account(
        &self,
        account_id: &str,
    ) -> Result<Option<EmailVerificationRow>, StoreError> {
        let (sql, vals) = queries::select_email_verification_by_account(account_id);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(decode_email_verification_row).transpose()
    }

    /// Marks the account verified at `now` (a no-op when it already is).
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub async fn mark_email_verified(&self, account_id: &str, now: i64) -> Result<(), StoreError> {
        let (sql, vals) = queries::mark_email_verified(account_id, now);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Marks verified the account whose live link has `token_hash` (nothing when no live link has it).
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    pub async fn mark_email_verified_by_token(
        &self,
        token_hash: &[u8],
        now: i64,
    ) -> Result<(), StoreError> {
        let (sql, vals) = queries::mark_email_verified_by_token(token_hash, now);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Loads an account by lowercase canonical username.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn find_account_by_canonical(
        &self,
        username_canonical: &str,
    ) -> Result<Option<AccountRow>, StoreError> {
        let (sql, vals) = queries::select_account_by_canonical(username_canonical);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(decode_account_row).transpose()
    }

    /// Loads an account by primary key `id`.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn find_account_by_id(
        &self,
        account_id: &str,
    ) -> Result<Option<AccountRow>, StoreError> {
        let (sql, vals) = queries::select_account_by_id(account_id);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(decode_account_row).transpose()
    }

    /// Inserts a new session row.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn create_session(&self, session: &SessionRow) -> Result<(), StoreError> {
        let (sql, vals) = queries::insert_session(
            &session.id,
            &session.account_id,
            &session.secret_hash,
            session.last_verified_at,
            session.created_at,
        );
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Loads a session row by its public id.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn find_session(&self, session_id: &str) -> Result<Option<SessionRow>, StoreError> {
        let (sql, vals) = queries::select_session_by_id(session_id);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(decode_session_row).transpose()
    }

    /// Updates `sessions.last_verified_at` for an active session.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn touch_session(&self, session_id: &str, now: i64) -> Result<(), StoreError> {
        let (sql, vals) = queries::update_session_last_verified(session_id, now);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Deletes a session row by id.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn delete_session(&self, session_id: &str) -> Result<(), StoreError> {
        let (sql, vals) = queries::delete_session(session_id);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Revokes only the session authenticated by the supplied secret hash.
    ///
    /// # Errors
    /// Returns the database write error.
    pub async fn revoke_session(&self, id: &str, hash: &[u8]) -> Result<(), StoreError> {
        let (sql, vals) = queries::revoke_session(id, hash);
        self.executor.execute(&sql, &vals.0).await.map(|_| ())
    }

    /// Reads all synced profile fields for an account.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn get_profile_fields(
        &self,
        account_id: &str,
    ) -> Result<BTreeMap<String, String>, StoreError> {
        let (sql, vals) = queries::select_profile_fields(account_id);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        let mut fields = BTreeMap::new();
        for row in &rows {
            let name = row.get_text("field_name")?;
            let value = row.get_text("field_value")?;
            let _ = fields.insert(name, value);
        }
        Ok(fields)
    }

    /// Atomically applies profile field removals, upserts, and the bumped `profile_revision`.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn apply_profile_patch(
        &self,
        account_id: &str,
        set: &BTreeMap<String, String>,
        remove: &[String],
        new_revision: i64,
        now: i64,
    ) -> Result<bool, StoreError> {
        let expected = new_revision.saturating_sub(1);
        let mut stmts =
            Vec::with_capacity(set.len().saturating_add(remove.len()).saturating_add(1));
        for name in remove {
            let (sql, vals) = queries::delete_profile_field(account_id, name, expected);
            stmts.push((sql, vals.0));
        }
        for (name, value) in set {
            let (sql, vals) = queries::patch_field(account_id, name, value, now, expected);
            stmts.push((sql, vals.0));
        }
        let (rev_sql, rev_vals) = queries::update_account_revision(account_id, new_revision);
        stmts.push((rev_sql, rev_vals.0));

        Ok(self.executor.execute_batch(&stmts).await? == 1)
    }

    /// Reads the login throttle row for a canonical username.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn get_login_throttle(
        &self,
        username_canonical: &str,
    ) -> Result<Option<ThrottleRow>, StoreError> {
        let (sql, vals) = queries::select_login_throttle(username_canonical);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(decode_throttle_row).transpose()
    }

    /// Upserts a login throttle row for a canonical username.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn increment_login_throttle(
        &self,
        name: &str,
        now: i64,
        maximum: i64,
        duration: i64,
    ) -> Result<(), StoreError> {
        let (sql, vals) = queries::upsert_login_throttle(name, now, maximum, duration);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Clears the login throttle row after a successful login.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn clear_login_throttle(&self, username_canonical: &str) -> Result<(), StoreError> {
        let (sql, vals) = queries::delete_login_throttle(username_canonical);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Sets or clears `accounts.email` for an account.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#password-reset
    pub async fn update_account_email(
        &self,
        account_id: &str,
        email: Option<&str>,
    ) -> Result<(), StoreError> {
        let (sql, vals) = queries::update_account_email(account_id, email);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Reads the unix timestamp of the last password-reset e-mail sent to `account_id`, if any.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    // spec: docs/specs/networking/accounts.md#password-reset
    pub async fn get_reset_throttle(&self, account_id: &str) -> Result<Option<i64>, StoreError> {
        let (sql, vals) = queries::select_reset_throttle(account_id);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(|r| r.get_i64("last_sent_at")).transpose()
    }

    /// Atomically replaces the account's password-reset token and records the throttle timestamp.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#password-reset
    pub async fn save_password_reset_and_throttle(
        &self,
        reset: &PasswordResetRow,
        now: i64,
        recipient: &str,
    ) -> Result<bool, StoreError> {
        let (r_sql, r_vals) = queries::upsert_password_reset(reset, recipient);
        let (t_sql, t_vals) = queries::upsert_reset_throttle(&reset.account_id, now, recipient);
        Ok(self
            .executor
            .execute_batch(&[(t_sql, t_vals.0), (r_sql, r_vals.0)])
            .await?
            == 1)
    }

    /// Looks up a password-reset row by `SHA-256(token_bytes)`.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    // spec: docs/specs/networking/accounts.md#password-reset
    pub async fn find_password_reset_by_hash(
        &self,
        token_hash: &[u8; 32],
    ) -> Result<Option<PasswordResetRow>, StoreError> {
        let (sql, vals) = queries::select_password_reset_by_hash(token_hash);
        let rows = self.executor.query_all(&sql, &vals.0).await?;
        rows.first().map(decode_password_reset_row).transpose()
    }

    /// Deletes any pending password-reset token for `account_id`.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#password-reset
    pub async fn delete_password_reset(&self, account_id: &str) -> Result<(), StoreError> {
        let (sql, vals) = queries::delete_password_reset(account_id);
        let _ = self.executor.execute(&sql, &vals.0).await?;
        Ok(())
    }

    /// Atomically replaces the account's password salt/hash, deletes every active session for the
    /// account, and spends the password-reset token.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    // spec: docs/specs/networking/accounts.md#password-reset
    pub async fn complete_password_reset(
        &self,
        reset: &PasswordResetRow,
        password_salt: &[u8; USER_SALT_LEN],
        password_hash: &[u8; PASSWORD_HASH_LEN],
        kdf_version: i64,
        now: i64,
    ) -> Result<bool, StoreError> {
        let (sql, vals) =
            queries::update_account_password(reset, password_salt, password_hash, kdf_version, now);
        Ok(self.executor.execute(&sql, &vals.0).await? == 1)
    }
}

/// Decodes a [`SqlRow`] into an [`AccountRow`].
fn decode_account_row(row: &SqlRow) -> Result<AccountRow, StoreError> {
    let salt_vec = row.get_blob("password_salt")?;
    let password_salt: [u8; USER_SALT_LEN] = salt_vec
        .try_into()
        .map_err(|_| StoreError::InvalidRow("password_salt must be 16 bytes".to_owned()))?;
    let hash_vec = row.get_blob("password_hash")?;
    let password_hash: [u8; PASSWORD_HASH_LEN] = hash_vec
        .try_into()
        .map_err(|_| StoreError::InvalidRow("password_hash must be 32 bytes".to_owned()))?;
    Ok(AccountRow {
        id: row.get_text("id")?,
        username_canonical: row.get_text("username_canonical")?,
        username_display: row.get_text("username_display")?,
        password_salt,
        password_hash,
        kdf_version: row.get_i64("kdf_version")?,
        profile_revision: row.get_i64("profile_revision")?,
        created_at: row.get_i64("created_at")?,
        email: row.get_optional_text("email")?,
        email_verified_at: row.get_optional_i64("email_verified_at")?,
    })
}

/// Decodes a [`SqlRow`] into a [`PasswordResetRow`].
fn decode_password_reset_row(row: &SqlRow) -> Result<PasswordResetRow, StoreError> {
    let hash_vec = row.get_blob("token_hash")?;
    let token_hash: [u8; 32] = hash_vec
        .try_into()
        .map_err(|_| StoreError::InvalidRow("token_hash must be 32 bytes".to_owned()))?;
    Ok(PasswordResetRow {
        account_id: row.get_text("account_id")?,
        token_hash,
        expires_at: row.get_i64("expires_at")?,
        created_at: row.get_i64("created_at")?,
    })
}

/// Decodes a [`SqlRow`] into an [`EmailVerificationRow`].
fn decode_email_verification_row(row: &SqlRow) -> Result<EmailVerificationRow, StoreError> {
    let hash_vec = row.get_blob("token_hash")?;
    let token_hash: [u8; 32] = hash_vec
        .try_into()
        .map_err(|_| StoreError::InvalidRow("token_hash must be 32 bytes".to_owned()))?;
    Ok(EmailVerificationRow {
        account_id: row.get_text("account_id")?,
        token_hash,
        remember: row.get_i64("remember")? != 0,
        expires_at: row.get_i64("expires_at")?,
        created_at: row.get_i64("created_at")?,
    })
}

/// Decodes a [`SqlRow`] into a [`SessionRow`].
fn decode_session_row(row: &SqlRow) -> Result<SessionRow, StoreError> {
    let hash_vec = row.get_blob("secret_hash")?;
    let secret_hash: [u8; 32] = hash_vec
        .try_into()
        .map_err(|_| StoreError::InvalidRow("secret_hash must be 32 bytes".to_owned()))?;
    Ok(SessionRow {
        id: row.get_text("id")?,
        account_id: row.get_text("account_id")?,
        secret_hash,
        last_verified_at: row.get_i64("last_verified_at")?,
        created_at: row.get_i64("created_at")?,
    })
}

/// Decodes a [`SqlRow`] into a [`ThrottleRow`].
fn decode_throttle_row(row: &SqlRow) -> Result<ThrottleRow, StoreError> {
    Ok(ThrottleRow {
        username_canonical: row.get_text("username_canonical")?,
        failed_attempts: row.get_i64("failed_attempts")?,
        locked_until: row.get_i64("locked_until")?,
        updated_at: row.get_i64("updated_at")?,
    })
}
