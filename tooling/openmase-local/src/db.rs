//! Idempotent SQLite initialization and account seeding for the local `OpenMASE` server.
//!
//! Creates the `contacts`, `items`, `users` and `user_items` tables, loads the 41 items from
//! `vendor/Botzin.OpenMASE/sql/items.sql` when `items` is empty, and seeds local test accounts with uppercase hex MD5
//! hashes matching Botzin v1.17 `getStringMD5()`.

use std::fmt::Write as _;
use std::fs;
use std::io::Write as _;
use std::path::Path;
use std::process::{Command, Stdio};

use crate::md5::upper_hex;
use crate::{Error, Layout};

/// One local account to seed into `botzin.db`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SeedAccount {
    /// Display and login username.
    pub username: String,
    /// Cleartext password hashed to uppercase MD5 for `users.password_md5`.
    pub password: String,
    /// Initial ranking value.
    pub rank: u32,
}

/// Default local accounts matching `docs/research/openmase-local.md`.
#[must_use]
pub fn default_accounts() -> Vec<SeedAccount> {
    vec![
        SeedAccount {
            username: "tester".to_owned(),
            password: "tester".to_owned(),
            rank: 1,
        },
        SeedAccount {
            username: "tester2".to_owned(),
            password: "tester2".to_owned(),
            rank: 2,
        },
    ]
}

/// Row counts read back from `botzin.db` after initialization.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct DbCounts {
    /// Rows in `items`.
    pub items: u64,
    /// Rows in `users`.
    pub users: u64,
    /// Rows in `user_items`.
    pub user_items: u64,
}

/// Summary of an `init-db` run.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InitSummary {
    /// True when an existing database was deleted first because `--force` was passed.
    pub reset: bool,
    /// True when `vendor/Botzin.OpenMASE/sql/items.sql` was imported into an empty `items` table.
    pub loaded_items: bool,
    /// Usernames newly inserted during this run.
    pub seeded_users: Vec<String>,
    /// Resulting row counts.
    pub counts: DbCounts,
}

/// Schema DDL matching `Botzin.OpenMASE`.
pub const SCHEMA_SQL: &str = "\
CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    contact_id INTEGER NOT NULL,
    status INT DEFAULT 0,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(contact_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS items (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    class INT DEFAULT 0,
    name TEXT,
    description TEXT,
    payload TEXT,
    st INT DEFAULT 0,
    dx INT DEFAULT 0,
    iq INT DEFAULT 0,
    ht INT DEFAULT 0,
    the_gen INT DEFAULT 0,
    credits INT DEFAULT 0,
    gold INT DEFAULT 0,
    can_sell INT DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    username TEXT,
    username_md5 TEXT,
    password_md5 TEXT,
    xp INT DEFAULT 0,
    st INT DEFAULT 0,
    dx INT DEFAULT 0,
    iq INT DEFAULT 0,
    ht INT DEFAULT 0,
    points INT DEFAULT 0,
    credits INT DEFAULT 0,
    gold INT DEFAULT 0,
    ranking INT DEFAULT 0,
    totalRK INT DEFAULT 0,
    level INT DEFAULT 0,
    pmx INT DEFAULT 0,
    clanTag TEXT
);

CREATE TABLE IF NOT EXISTS user_items (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    xp INT DEFAULT 0,
    st INT DEFAULT 0,
    dx INT DEFAULT 0,
    iq INT DEFAULT 0,
    ht INT DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(item_id) REFERENCES items(id) ON DELETE CASCADE
);
";

/// Escapes single quotes for a SQLite string literal.
#[must_use]
pub fn sql_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// Computes the uppercase hex MD5 digests `(username_md5, password_md5)` matching `script:base/mase.cs:295`.
#[must_use]
pub fn credential_hashes(username: &str, password: &str) -> (String, String) {
    let lower_user = username.to_ascii_lowercase();
    (
        upper_hex(lower_user.as_bytes()),
        upper_hex(password.as_bytes()),
    )
}

/// Generates the SQL statements that insert `account` and its starter bot + weapons into `botzin.db`.
#[must_use]
pub fn seed_account_sql(account: &SeedAccount, total_rank: usize) -> String {
    let (user_md5, pass_md5) = credential_hashes(&account.username, &account.password);
    let mut sql = String::new();
    let _ = writeln!(sql, "BEGIN TRANSACTION;");
    let _ = writeln!(
        sql,
        "INSERT INTO users (username, username_md5, password_md5, xp, st, dx, iq, ht, points, credits, gold, ranking, totalRK, level, pmx, clanTag) \
         VALUES ({}, {}, {}, 0, 100, 100, 100, 100, 20, 500000, 1000, {}, {total_rank}, 1, 0, '');",
        sql_quote(&account.username),
        sql_quote(&user_md5),
        sql_quote(&pass_md5),
        account.rank,
    );
    // Starter bot (17: G1 BABYBOY) and free starter weapons (1, 2, 5, 11) enabled.
    let _ = writeln!(
        sql,
        "INSERT INTO user_items (item_id, user_id, xp, st, dx, iq, ht, enabled) VALUES \
         (17, last_insert_rowid(), 0, 100, 100, 100, 100, 1), \
         (1,  last_insert_rowid(), 0, 0,   0,   0,   0,   1), \
         (2,  last_insert_rowid(), 0, 0,   0,   0,   0,   1), \
         (5,  last_insert_rowid(), 0, 0,   0,   0,   0,   1), \
         (11, last_insert_rowid(), 0, 0,   0,   0,   0,   1);"
    );
    let _ = writeln!(sql, "COMMIT;");
    sql
}

/// Runs `sqlite3` on `db_path`, piping `sql` to stdin and returning trimmed stdout.
///
/// # Errors
///
/// Fails when `sqlite3` cannot start or exits non-zero.
fn run_sqlite(db_path: &Path, sql: &str) -> Result<String, Error> {
    let mut child = Command::new("sqlite3")
        .arg(db_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|source| Error::Spawn {
            program: "sqlite3".to_owned(),
            source,
        })?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(sql.as_bytes())
            .map_err(|source| Error::io(db_path, source))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|source| Error::io(db_path, source))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        let detail = if stderr.is_empty() { stdout } else { stderr };
        return Err(Error::CommandFailed {
            command: format!("sqlite3 {}", db_path.display()),
            code: output.status.code(),
            detail,
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

/// Reads table counts from an existing `botzin.db`.
///
/// # Errors
///
/// Fails when `sqlite3` cannot query the database.
pub fn query_counts(db_path: &Path) -> Result<DbCounts, Error> {
    let raw = run_sqlite(
        db_path,
        "SELECT (SELECT COUNT(*) FROM items), (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM user_items);\n",
    )?;
    let mut parts = raw.split('|');
    let parse_part = |part: Option<&str>| -> u64 {
        part.and_then(|s| s.trim().parse::<u64>().ok()).unwrap_or(0)
    };
    Ok(DbCounts {
        items: parse_part(parts.next()),
        users: parse_part(parts.next()),
        user_items: parse_part(parts.next()),
    })
}

/// Initializes `<out>/server/botzin.db` idempotently, or resets it first when `force` is true.
///
/// # Errors
///
/// Fails when `vendor/Botzin.OpenMASE/sql/items.sql` is missing or `sqlite3` fails.
pub fn init_database(
    layout: &Layout,
    accounts: &[SeedAccount],
    force: bool,
) -> Result<InitSummary, Error> {
    let items_sql_path = layout.vendor_items_sql();
    if !items_sql_path.is_file() {
        return Err(Error::MissingInput {
            path: layout.rel(&items_sql_path),
            hint: "clone or restore vendor/Botzin.OpenMASE before initializing OpenMASE".to_owned(),
        });
    }

    let server_dir = layout.server_dir();
    fs::create_dir_all(&server_dir).map_err(|e| Error::io(&server_dir, e))?;

    let db_path = layout.db_path();
    let mut reset = false;
    if force && db_path.is_file() {
        fs::remove_file(&db_path).map_err(|e| Error::io(&db_path, e))?;
        reset = true;
    }

    let _ = run_sqlite(&db_path, SCHEMA_SQL)?;

    let before = query_counts(&db_path)?;
    let mut loaded_items = false;
    if before.items == 0 {
        let items_sql =
            fs::read_to_string(&items_sql_path).map_err(|e| Error::io(&items_sql_path, e))?;
        let _ = run_sqlite(&db_path, &items_sql)?;
        loaded_items = true;
    }

    let total_rank = accounts.len().max(1);
    let mut seeded_users = Vec::new();
    for account in accounts {
        let (user_md5, _) = credential_hashes(&account.username, &account.password);
        let check_sql = format!(
            "SELECT id FROM users WHERE username_md5 = {} LIMIT 1;\n",
            sql_quote(&user_md5)
        );
        let existing = run_sqlite(&db_path, &check_sql)?;
        if existing.is_empty() {
            let insert_sql = seed_account_sql(account, total_rank);
            let _ = run_sqlite(&db_path, &insert_sql)?;
            seeded_users.push(account.username.clone());
        }
    }

    let counts = query_counts(&db_path)?;
    Ok(InitSummary {
        reset,
        loaded_items,
        seeded_users,
        counts,
    })
}

#[cfg(test)]
mod tests {
    use super::{SeedAccount, credential_hashes, seed_account_sql, sql_quote};

    /// Quotes single quotes safely for SQLite string literals.
    #[test]
    fn sql_quote_escapes_single_quotes() {
        assert_eq!(sql_quote("tester"), "'tester'");
        assert_eq!(sql_quote("o'reilly"), "'o''reilly'");
    }

    /// Lowercases username before MD5 and keeps password case-sensitive, both uppercase hex.
    #[test]
    fn credential_hashes_follow_v117_rules() {
        let (u1, p1) = credential_hashes("Tester", "tester");
        let (u2, p2) = credential_hashes("tester", "tester");
        assert_eq!(u1, "F5D1278E8109EDD94E1E4197E04873B9");
        assert_eq!(u1, u2);
        assert_eq!(p1, p2);
        let (_, p_upper) = credential_hashes("tester", "Tester");
        assert_ne!(p1, p_upper);
    }

    /// Seed SQL inserts the user and the 5 starter items (bot 17 + weapons 1, 2, 5, 11).
    #[test]
    fn seed_sql_contains_starter_kit() {
        let sql = seed_account_sql(
            &SeedAccount {
                username: "tester".to_owned(),
                password: "tester".to_owned(),
                rank: 1,
            },
            2,
        );
        assert!(sql.contains("F5D1278E8109EDD94E1E4197E04873B9"));
        assert!(sql.contains("(17, last_insert_rowid(), 0, 100, 100, 100, 100, 1)"));
        assert!(sql.contains("(11, last_insert_rowid(), 0, 0,   0,   0,   0,   1)"));
    }
}
