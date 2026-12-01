//! Native `rusqlite` SQL adapter for unit tests and local runs (`INV-DATA-002`, `T-509`).
//!
//! Applies the same forward-only SQL migrations in `apps/accounts/migrations/` that
//! `wrangler d1 migrations apply` runs in production.
//! spec: docs/specs/networking/accounts.md

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use rusqlite::types::{Value as RusqliteValue, ValueRef};
use rusqlite::{Connection, ErrorCode, params_from_iter};
use sea_query::Value;

use crate::store::{BoxFuture, SqlExecutor, SqlRow, SqlValue, StoreError};

/// Native SQLite [`SqlExecutor`] backed by bundled `rusqlite`.
pub struct RusqliteExecutor {
    /// SQLite connection guarded by interior mutability for `&self` async trait methods.
    conn: RefCell<Connection>,
}

impl RusqliteExecutor {
    /// Opens an in-memory SQLite database with foreign keys enabled and applies every `.sql` file
    /// in `migrations_dir` sorted by filename.
    ///
    /// # Errors
    /// Returns [`StoreError::Backend`] if opening the database or applying a migration fails.
    pub fn open_in_memory_with_migrations(migrations_dir: &Path) -> Result<Self, StoreError> {
        let conn = Connection::open_in_memory().map_err(|e| StoreError::Backend(e.to_string()))?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .map_err(|e| StoreError::Backend(e.to_string()))?;
        let executor = Self {
            conn: RefCell::new(conn),
        };
        executor.apply_migrations(migrations_dir)?;
        Ok(executor)
    }

    /// Applies all `.sql` files in `migrations_dir` in lexicographical filename order.
    ///
    /// # Errors
    /// Returns [`StoreError::Backend`] if reading the directory or executing SQL fails.
    pub fn apply_migrations(&self, migrations_dir: &Path) -> Result<(), StoreError> {
        let mut entries: Vec<_> = fs::read_dir(migrations_dir)
            .map_err(|e| StoreError::Backend(format!("read migrations dir: {e}")))?
            .filter_map(Result::ok)
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "sql"))
            .collect();
        entries.sort_by_key(fs::DirEntry::file_name);

        let conn = self.conn.borrow();
        for entry in entries {
            let sql = fs::read_to_string(entry.path())
                .map_err(|e| StoreError::Backend(format!("read migration: {e}")))?;
            conn.execute_batch(&sql)
                .map_err(|e| StoreError::Backend(format!("apply migration: {e}")))?;
        }
        Ok(())
    }

    /// Returns the column names reported by `PRAGMA table_info(<table>)` for schema verification.
    ///
    /// # Errors
    /// Returns [`StoreError::Backend`] if the pragma query fails.
    pub fn table_columns(&self, table: &str) -> Result<Vec<String>, StoreError> {
        let conn = self.conn.borrow();
        let mut stmt = conn
            .prepare(&format!("PRAGMA table_info({table})"))
            .map_err(|e| map_sqlite_err(&e))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|e| map_sqlite_err(&e))?;
        let mut cols = Vec::new();
        for col in rows {
            cols.push(col.map_err(|e| map_sqlite_err(&e))?);
        }
        Ok(cols)
    }
}

/// Converts a `sea_query::Value` to a `rusqlite::types::Value`.
fn to_rusqlite_value(value: &Value) -> RusqliteValue {
    match value {
        Value::Bool(Some(b)) => RusqliteValue::Integer(i64::from(*b)),
        Value::TinyInt(Some(n)) => RusqliteValue::Integer(i64::from(*n)),
        Value::SmallInt(Some(n)) => RusqliteValue::Integer(i64::from(*n)),
        Value::Int(Some(n)) => RusqliteValue::Integer(i64::from(*n)),
        Value::BigInt(Some(n)) => RusqliteValue::Integer(*n),
        Value::TinyUnsigned(Some(n)) => RusqliteValue::Integer(i64::from(*n)),
        Value::SmallUnsigned(Some(n)) => RusqliteValue::Integer(i64::from(*n)),
        Value::Unsigned(Some(n)) => RusqliteValue::Integer(i64::from(*n)),
        Value::BigUnsigned(Some(n)) => i64::try_from(*n).map_or_else(
            |_| RusqliteValue::Text(n.to_string()),
            RusqliteValue::Integer,
        ),
        Value::Float(Some(f)) => RusqliteValue::Real(f64::from(*f)),
        Value::Double(Some(f)) => RusqliteValue::Real(*f),
        Value::String(Some(s)) => RusqliteValue::Text(s.clone()),
        Value::Char(Some(c)) => RusqliteValue::Text(c.to_string()),
        Value::Bytes(Some(b)) => RusqliteValue::Blob(b.clone()),
        _ => RusqliteValue::Null,
    }
}

/// Maps a `rusqlite::Error` into [`StoreError`], detecting SQLite unique constraint violations.
fn map_sqlite_err(err: &rusqlite::Error) -> StoreError {
    if let rusqlite::Error::SqliteFailure(sqlite_err, _) = err
        && sqlite_err.code == ErrorCode::ConstraintViolation
        && matches!(sqlite_err.extended_code, 1555 | 2067)
    {
        return StoreError::UniqueViolation;
    }
    StoreError::Backend(err.to_string())
}

impl SqlExecutor for RusqliteExecutor {
    fn query_all<'a>(
        &'a self,
        sql: &'a str,
        values: &'a [Value],
    ) -> BoxFuture<'a, Result<Vec<SqlRow>, StoreError>> {
        Box::pin(async move {
            let conn = self.conn.borrow();
            let mut stmt = conn.prepare(sql).map_err(|e| map_sqlite_err(&e))?;
            let col_names: Vec<String> = stmt.column_names().map(str::to_owned).collect();
            let params: Vec<RusqliteValue> = values.iter().map(to_rusqlite_value).collect();
            let mut rows_iter = stmt
                .query(params_from_iter(params))
                .map_err(|e| map_sqlite_err(&e))?;
            let mut out = Vec::new();
            while let Some(row) = rows_iter.next().map_err(|e| map_sqlite_err(&e))? {
                let mut columns = BTreeMap::new();
                for (idx, name) in col_names.iter().enumerate() {
                    let val = match row.get_ref(idx).map_err(|e| map_sqlite_err(&e))? {
                        ValueRef::Null => SqlValue::Null,
                        ValueRef::Integer(n) => SqlValue::Integer(n),
                        ValueRef::Text(t) => {
                            let s = std::str::from_utf8(t)
                                .map_err(|e| StoreError::InvalidRow(e.to_string()))?;
                            SqlValue::Text(s.to_owned())
                        }
                        ValueRef::Blob(b) => SqlValue::Blob(b.to_vec()),
                        ValueRef::Real(r) => {
                            return Err(StoreError::InvalidRow(format!(
                                "unexpected REAL column {name}={r}"
                            )));
                        }
                    };
                    let _ = columns.insert(name.clone(), val);
                }
                out.push(SqlRow { columns });
            }
            Ok(out)
        })
    }

    fn execute<'a>(
        &'a self,
        sql: &'a str,
        values: &'a [Value],
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            let conn = self.conn.borrow();
            let params: Vec<RusqliteValue> = values.iter().map(to_rusqlite_value).collect();
            let count = conn
                .execute(sql, params_from_iter(params))
                .map_err(|e| map_sqlite_err(&e))?;
            Ok(u64::try_from(count).unwrap_or(u64::MAX))
        })
    }

    fn execute_batch<'a>(
        &'a self,
        statements: &'a [(String, Vec<Value>)],
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            let mut conn = self.conn.borrow_mut();
            let tx = conn.transaction().map_err(|e| map_sqlite_err(&e))?;
            let mut changed = 0;
            for (sql, values) in statements {
                let params: Vec<RusqliteValue> = values.iter().map(to_rusqlite_value).collect();
                changed = tx
                    .execute(sql, params_from_iter(params))
                    .map_err(|e| map_sqlite_err(&e))?;
            }
            tx.commit().map_err(|e| map_sqlite_err(&e))?;
            Ok(u64::try_from(changed).unwrap_or(0))
        })
    }
}
