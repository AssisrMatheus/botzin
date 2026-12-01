//! Cloudflare D1 SQL adapter (`wasm32-unknown-unknown`, `INV-DATA-002`, `ADR 0060`, `T-509`).
//!
//! Converts `sea_query::Value` parameters into `JsValue` bindings and decodes D1 result rows into
//! [`SqlRow`].
//! spec: docs/specs/networking/accounts.md

use std::collections::BTreeMap;

use sea_query::Value;
use serde_json::Value as JsonValue;
use worker::d1::{D1Database, D1PreparedStatement};
use worker::js_sys::Uint8Array;
use worker::wasm_bindgen::JsValue;

use crate::store::{BoxFuture, SqlExecutor, SqlRow, SqlValue, StoreError};

/// Maximum integer magnitude representable without precision loss in an IEEE-754 `f64` (`2^53`).
const MAX_SAFE_JS_INT: u64 = 1u64 << 53;

/// Cloudflare D1 [`SqlExecutor`] implementation.
pub(crate) struct D1Executor {
    /// Bound D1 database handle.
    db: D1Database,
}

impl D1Executor {
    /// Wraps a Cloudflare [`D1Database`] binding.
    #[must_use]
    pub(crate) const fn new(db: D1Database) -> Self {
        Self { db }
    }

    /// Prepares a statement and binds all `sea_query::Value` parameters in order.
    fn prepare(&self, sql: &str, values: &[Value]) -> Result<D1PreparedStatement, StoreError> {
        let args: Vec<JsValue> = values.iter().map(to_js_value).collect();
        self.db
            .prepare(sql)
            .bind(&args)
            .map_err(|e| map_worker_err(&e))
    }
}

/// Converts a `sea_query::Value` into a `JsValue` accepted by D1 `.bind(...)`.
fn to_js_value(value: &Value) -> JsValue {
    match value {
        Value::Bool(Some(b)) => JsValue::from_bool(*b),
        Value::TinyInt(Some(n)) => JsValue::from_f64(f64::from(*n)),
        Value::SmallInt(Some(n)) => JsValue::from_f64(f64::from(*n)),
        Value::Int(Some(n)) => JsValue::from_f64(f64::from(*n)),
        #[expect(
            clippy::cast_precision_loss,
            reason = "guarded by unsigned_abs <= 2^53, where f64 represents every integer exactly"
        )]
        Value::BigInt(Some(n)) if n.unsigned_abs() <= MAX_SAFE_JS_INT => {
            JsValue::from_f64(*n as f64)
        }
        Value::BigInt(Some(n)) => JsValue::from_str(&n.to_string()),
        Value::TinyUnsigned(Some(n)) => JsValue::from_f64(f64::from(*n)),
        Value::SmallUnsigned(Some(n)) => JsValue::from_f64(f64::from(*n)),
        Value::Unsigned(Some(n)) => JsValue::from_f64(f64::from(*n)),
        #[expect(
            clippy::cast_precision_loss,
            reason = "guarded by <= 2^53, where f64 represents every integer exactly"
        )]
        Value::BigUnsigned(Some(n)) if *n <= MAX_SAFE_JS_INT => JsValue::from_f64(*n as f64),
        Value::BigUnsigned(Some(n)) => JsValue::from_str(&n.to_string()),
        Value::Float(Some(f)) => JsValue::from_f64(f64::from(*f)),
        Value::Double(Some(f)) => JsValue::from_f64(*f),
        Value::String(Some(s)) => JsValue::from_str(s),
        Value::Char(Some(c)) => JsValue::from_str(&c.to_string()),
        Value::Bytes(Some(b)) => Uint8Array::from(b.as_slice()).into(),
        _ => JsValue::NULL,
    }
}

/// Converts a JSON-deserialized D1 row object into a [`SqlRow`].
fn decode_json_row(raw: BTreeMap<String, JsonValue>) -> Result<SqlRow, StoreError> {
    let mut columns = BTreeMap::new();
    for (name, value) in raw {
        let sql_val = match value {
            JsonValue::Null => SqlValue::Null,
            JsonValue::Bool(b) => SqlValue::Integer(i64::from(b)),
            JsonValue::Number(n) => {
                if let Some(i) = n.as_i64() {
                    SqlValue::Integer(i)
                } else {
                    return Err(StoreError::InvalidRow(format!(
                        "non-integer number for column {name}"
                    )));
                }
            }
            JsonValue::String(s) => SqlValue::Text(s),
            JsonValue::Array(items) => {
                let mut bytes = Vec::with_capacity(items.len());
                for item in items {
                    let Some(byte) = item.as_u64().and_then(|v| u8::try_from(v).ok()) else {
                        return Err(StoreError::InvalidRow(format!(
                            "non-byte array element in column {name}"
                        )));
                    };
                    bytes.push(byte);
                }
                SqlValue::Blob(bytes)
            }
            JsonValue::Object(_) => {
                return Err(StoreError::InvalidRow(format!(
                    "unexpected object for column {name}"
                )));
            }
        };
        let _ = columns.insert(name, sql_val);
    }
    Ok(SqlRow { columns })
}

/// Maps a `worker::Error` into [`StoreError`], recognizing SQLite UNIQUE constraint errors.
fn map_worker_err(err: &worker::Error) -> StoreError {
    let msg = err.to_string();
    if msg.contains("UNIQUE constraint failed") {
        return StoreError::UniqueViolation;
    }
    StoreError::Backend(msg)
}

/// Reads D1's affected row count, treating absent metadata as no confirmed writes.
fn changes(result: &worker::d1::D1Result) -> Result<u64, StoreError> {
    Ok(result
        .meta()
        .map_err(|e| map_worker_err(&e))?
        .and_then(|meta| meta.changes)
        .and_then(|n| u64::try_from(n).ok())
        .unwrap_or(0))
}

impl SqlExecutor for D1Executor {
    fn query_all<'a>(
        &'a self,
        sql: &'a str,
        values: &'a [Value],
    ) -> BoxFuture<'a, Result<Vec<SqlRow>, StoreError>> {
        Box::pin(async move {
            let stmt = self.prepare(sql, values)?;
            let result = stmt.all().await.map_err(|e| map_worker_err(&e))?;
            let raw_rows: Vec<BTreeMap<String, JsonValue>> =
                result.results().map_err(|e| map_worker_err(&e))?;
            let mut rows = Vec::with_capacity(raw_rows.len());
            for raw in raw_rows {
                rows.push(decode_json_row(raw)?);
            }
            Ok(rows)
        })
    }

    fn execute<'a>(
        &'a self,
        sql: &'a str,
        values: &'a [Value],
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            let stmt = self.prepare(sql, values)?;
            changes(&stmt.run().await.map_err(|e| map_worker_err(&e))?)
        })
    }

    fn execute_batch<'a>(
        &'a self,
        statements: &'a [(String, Vec<Value>)],
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            let mut prepared = Vec::with_capacity(statements.len());
            for (sql, values) in statements {
                prepared.push(self.prepare(sql, values)?);
            }
            let results = self
                .db
                .batch(prepared)
                .await
                .map_err(|e| map_worker_err(&e))?;
            results.last().map_or(Ok(0), changes)
        })
    }
}
