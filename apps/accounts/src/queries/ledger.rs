//! Typed SQL for the award ledger and committed totals (`ADR 0062`, `T-525`, `INV-DATA-002`).
//! spec: docs/specs/networking/accounts.md#progression

use sea_query::{Expr, ExprTrait as _, Iden, OnConflict, Order, Query, SqliteQueryBuilder};

use super::{Accounts, BuiltQuery};

/// Table and column identifiers for `match_awards`.
#[derive(Debug, Clone, Copy)]
pub enum MatchAwards {
    /// Table name `match_awards`.
    Table,
    /// Match id `match_id`.
    MatchId,
    /// Foreign key `account_id`.
    AccountId,
    /// Points delta `bonus`.
    Bonus,
    /// Credits `credits`.
    Credits,
    /// `pending`, `committed` or `rolled_back` `state`.
    State,
    /// Unix seconds `match_ended_at`.
    MatchEndedAt,
    /// Sorted account ids of the match `opponent_set_key`.
    OpponentSetKey,
    /// Unix seconds `created_at`.
    CreatedAt,
    /// Unix seconds `updated_at`.
    UpdatedAt,
}

impl Iden for MatchAwards {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Table => "match_awards",
            Self::MatchId => "match_id",
            Self::AccountId => "account_id",
            Self::Bonus => "bonus",
            Self::Credits => "credits",
            Self::State => "state",
            Self::MatchEndedAt => "match_ended_at",
            Self::OpponentSetKey => "opponent_set_key",
            Self::CreatedAt => "created_at",
            Self::UpdatedAt => "updated_at",
        }
    }
}

/// Progression columns added to `accounts` by migration `0003`.
#[derive(Debug, Clone, Copy)]
pub enum Progress {
    /// Committed points `committed_points`.
    Points,
    /// Committed credits `committed_credits`.
    Credits,
    /// Highest level ever reached `highest_level`.
    HighestLevel,
    /// Unix seconds the points last changed `points_reached_at`.
    ReachedAt,
    /// Committed matches `ranked_matches`.
    RankedMatches,
    /// Verified victories.
    Wins,
    /// Verified defeats.
    Losses,
}

impl Iden for Progress {
    fn unquoted(&self) -> &'static str {
        match self {
            Self::Points => "committed_points",
            Self::Credits => "committed_credits",
            Self::HighestLevel => "highest_level",
            Self::ReachedAt => "points_reached_at",
            Self::Wins => "ranked_wins",
            Self::Losses => "ranked_losses",
            Self::RankedMatches => "ranked_matches",
        }
    }
}

/// One new ledger row.
#[derive(Debug, Clone, Copy)]
pub struct LedgerRow<'a> {
    /// Match id.
    pub match_id: &'a str,
    /// Account id.
    pub account_id: &'a str,
    /// Points delta.
    pub bonus: i64,
    /// Credits.
    pub credits: i64,
    /// Match end time (unix seconds).
    pub ended_at: i64,
    /// Identical-account-set key.
    pub opponent_key: &'a str,
    /// Write time (unix seconds).
    pub now: i64,
}

/// Builds the idempotent `INSERT ... ON CONFLICT (match_id, account_id) DO NOTHING` of a pending award.
#[must_use]
pub fn insert_pending(row: &LedgerRow<'_>) -> BuiltQuery {
    insert_row(row, "pending")
        .on_conflict(
            OnConflict::columns([MatchAwards::MatchId, MatchAwards::AccountId])
                .do_nothing()
                .to_owned(),
        )
        .build(SqliteQueryBuilder)
}

/// Builds the upsert that stores a committed award, replacing a pending one's values.
#[must_use]
pub fn upsert_committed(row: &LedgerRow<'_>) -> BuiltQuery {
    insert_row(row, "committed")
        .on_conflict(
            OnConflict::columns([MatchAwards::MatchId, MatchAwards::AccountId])
                .update_columns([
                    MatchAwards::Bonus,
                    MatchAwards::Credits,
                    MatchAwards::State,
                    MatchAwards::MatchEndedAt,
                    MatchAwards::OpponentSetKey,
                    MatchAwards::UpdatedAt,
                ])
                .action_and_where(Expr::col(MatchAwards::State).eq("pending"))
                .to_owned(),
        )
        .build(SqliteQueryBuilder)
}

/// Starts the `INSERT` of one ledger row in `state`.
fn insert_row(row: &LedgerRow<'_>, state: &str) -> sea_query::InsertStatement {
    let mut stmt = Query::insert();
    let _ = stmt
        .into_table(MatchAwards::Table)
        .columns([
            MatchAwards::MatchId,
            MatchAwards::AccountId,
            MatchAwards::Bonus,
            MatchAwards::Credits,
            MatchAwards::State,
            MatchAwards::MatchEndedAt,
            MatchAwards::OpponentSetKey,
            MatchAwards::CreatedAt,
            MatchAwards::UpdatedAt,
        ])
        .values_panic([
            row.match_id.into(),
            row.account_id.into(),
            row.bonus.into(),
            row.credits.into(),
            state.into(),
            row.ended_at.into(),
            row.opponent_key.into(),
            row.now.into(),
            row.now.into(),
        ]);
    stmt
}

/// Builds `SELECT ... FROM match_awards WHERE match_id = ?`.
#[must_use]
pub fn select_awards_for_match(match_id: &str) -> BuiltQuery {
    Query::select()
        .columns([
            MatchAwards::MatchId,
            MatchAwards::AccountId,
            MatchAwards::Bonus,
            MatchAwards::Credits,
            MatchAwards::State,
        ])
        .from(MatchAwards::Table)
        .and_where(Expr::col(MatchAwards::MatchId).eq(match_id))
        .order_by(MatchAwards::AccountId, Order::Asc)
        .build(SqliteQueryBuilder)
}

/// Builds `UPDATE match_awards SET state = 'rolled_back' WHERE match_id = ? AND state = 'pending'`.
#[must_use]
pub fn rollback_pending(match_id: &str, now: i64) -> BuiltQuery {
    Query::update()
        .table(MatchAwards::Table)
        .value(MatchAwards::State, "rolled_back")
        .value(MatchAwards::UpdatedAt, now)
        .and_where(Expr::col(MatchAwards::MatchId).eq(match_id))
        .and_where(Expr::col(MatchAwards::State).eq("pending"))
        .build(SqliteQueryBuilder)
}

/// Builds the relative update that adds a committed award to the account's totals.
///
/// Points, credits and the match count change relative to the stored values; the level only ever rises
/// (`MAX(highest_level, ?)`); `points_reached_at` moves only when the points change.
#[must_use]
pub fn apply_commit(
    account_id: &str,
    bonus: i64,
    credits: i64,
    won: Option<bool>,
    match_id: &str,
    ended_at: i64,
) -> BuiltQuery {
    let mut stmt = Query::update();
    let _ = stmt
        .table(Accounts::Table)
        .value(
            Progress::Points,
            Expr::col(Progress::Points).add(Expr::val(bonus)),
        )
        .value(
            Progress::Credits,
            Expr::col(Progress::Credits).add(Expr::val(credits)),
        )
        .value(
            Progress::RankedMatches,
            Expr::col(Progress::RankedMatches).add(Expr::val(1_i64)),
        )
        .value(
            Progress::HighestLevel,
            Expr::cust_with_values("MAX(CASE WHEN highest_level BETWEEN 1 AND 3 THEN highest_level ELSE 1 END,
                  CASE WHEN committed_points + ? >= 2000 THEN 3 WHEN committed_points + ? >= 500 THEN 2 ELSE 1 END)", [bonus, bonus]),
        )
        .and_where(Expr::col(Accounts::Id).eq(account_id))
        .and_where(Expr::cust_with_values("NOT EXISTS (SELECT 1 FROM match_awards WHERE match_id = ? AND account_id = accounts.id AND state IN ('committed', 'rolled_back'))", [match_id]));
    if let Some(won) = won {
        let column = if won {
            Progress::Wins
        } else {
            Progress::Losses
        };
        let _ = stmt.value(column, Expr::col(column).add(Expr::val(1_i64)));
    }
    if bonus != 0 {
        let _ = stmt.value(Progress::ReachedAt, ended_at);
    }
    stmt.build(SqliteQueryBuilder)
}

/// Builds the `SELECT` of the progression columns; callers add their conditions.
fn select_progression_base() -> sea_query::SelectStatement {
    let mut stmt = Query::select();
    let _ = stmt
        .columns([Accounts::Id, Accounts::UsernameDisplay, Accounts::CreatedAt])
        .columns([
            Progress::Points,
            Progress::Credits,
            Progress::HighestLevel,
            Progress::ReachedAt,
            Progress::RankedMatches,
            Progress::Wins,
            Progress::Losses,
        ])
        .from(Accounts::Table);
    stmt
}

/// Builds `SELECT <progression columns> FROM accounts WHERE id = ?`.
#[must_use]
pub fn select_progression(account_id: &str) -> BuiltQuery {
    select_progression_base()
        .and_where(Expr::col(Accounts::Id).eq(account_id))
        .build(SqliteQueryBuilder)
}

/// Builds one page of the ranking: ranked accounts by points, then reach time, creation time and id.
#[must_use]
pub fn select_ranking_page(limit: u64, offset: u64) -> BuiltQuery {
    select_progression_base()
        .and_where(Expr::col(Progress::RankedMatches).gt(0))
        .order_by(Progress::Points, Order::Desc)
        .order_by(Progress::ReachedAt, Order::Asc)
        .order_by(Accounts::CreatedAt, Order::Asc)
        .order_by(Accounts::Id, Order::Asc)
        .limit(limit)
        .offset(offset)
        .build(SqliteQueryBuilder)
}

/// Builds `SELECT COUNT(*) AS n FROM accounts WHERE ranked_matches > 0 [AND committed_points > ?]`.
#[must_use]
pub fn count_ranked(above_points: Option<i64>) -> BuiltQuery {
    let mut stmt = Query::select();
    let _ = stmt
        .expr_as(Expr::cust("COUNT(*)"), "n")
        .from(Accounts::Table)
        .and_where(Expr::col(Progress::RankedMatches).gt(0));
    if let Some(points) = above_points {
        let _ = stmt.and_where(Expr::col(Progress::Points).gt(points));
    }
    stmt.build(SqliteQueryBuilder)
}

/// Builds `SELECT COUNT(*) AS n` of the ranked accounts that sort before `row` in the ranking order.
#[must_use]
pub fn count_ranked_before(points: i64, reached_at: i64, created_at: i64, id: &str) -> BuiltQuery {
    Query::select()
        .expr_as(Expr::cust("COUNT(*)"), "n")
        .from(Accounts::Table)
        .and_where(Expr::col(Progress::RankedMatches).gt(0))
        .and_where(Expr::cust_with_values(
            "(committed_points > ? OR (committed_points = ? AND (points_reached_at < ? OR (points_reached_at = ? AND (created_at < ? OR (created_at = ? AND id < ?))))))",
            [
                sea_query::Value::from(points),
                points.into(),
                reached_at.into(),
                reached_at.into(),
                created_at.into(),
                created_at.into(),
                id.into(),
            ],
        ))
        .build(SqliteQueryBuilder)
}

/// Builds the sum of an account's pending bonus and credits.
#[must_use]
pub fn select_pending_sum(account_id: &str) -> BuiltQuery {
    Query::select()
        .expr_as(Expr::cust("COALESCE(SUM(bonus), 0)"), "bonus")
        .expr_as(Expr::cust("COALESCE(SUM(credits), 0)"), "credits")
        .from(MatchAwards::Table)
        .and_where(Expr::col(MatchAwards::AccountId).eq(account_id))
        .and_where(Expr::col(MatchAwards::State).eq("pending"))
        .build(SqliteQueryBuilder)
}

/// Builds the count of earlier gains by the identical account set inside the decay window.
///
/// A gain is a pending or committed row with a positive bonus that ended in `[window_start, ended_at)`; the
/// match being decided is never counted.
#[must_use]
pub fn count_earlier_gains(
    account_id: &str,
    opponent_key: &str,
    match_id: &str,
    window_start: i64,
    ended_at: i64,
) -> BuiltQuery {
    Query::select()
        .expr_as(Expr::cust("COUNT(*)"), "n")
        .from(MatchAwards::Table)
        .and_where(Expr::col(MatchAwards::AccountId).eq(account_id))
        .and_where(Expr::col(MatchAwards::OpponentSetKey).eq(opponent_key))
        .and_where(Expr::col(MatchAwards::MatchId).ne(match_id))
        .and_where(Expr::col(MatchAwards::State).is_in(["pending", "committed"]))
        .and_where(Expr::col(MatchAwards::Bonus).gt(0))
        .and_where(Expr::col(MatchAwards::MatchEndedAt).gte(window_start))
        .and_where(Expr::col(MatchAwards::MatchEndedAt).lt(ended_at))
        .build(SqliteQueryBuilder)
}
