//! Award ledger and committed totals over the swappable SQL executor (`ADR 0062`, `T-525`, `INV-DATA-002`).
//!
//! Awards are written **pending**, then **committed** once (their values replaced by the validator's and added to
//! the account totals) or **rolled back**. A committed award is never changed or reverted by a later call.
//! spec: docs/specs/networking/accounts.md#progression

use crate::queries::ledger::{self, LedgerRow};
use crate::store::{SqlAccountStore, SqlExecutor, SqlRow, StoreError};

/// Ledger state of one award.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AwardState {
    /// Written at the verdict; not yet counted in the committed totals.
    Pending,
    /// Applied to the account totals, exactly once.
    Committed,
    /// Discarded after an invalid verdict; the totals never saw it.
    RolledBack,
}

impl AwardState {
    /// The `match_awards.state` text.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Committed => "committed",
            Self::RolledBack => "rolled_back",
        }
    }

    /// Parses a stored state.
    fn parse(text: &str) -> Result<Self, StoreError> {
        match text {
            "pending" => Ok(Self::Pending),
            "committed" => Ok(Self::Committed),
            "rolled_back" => Ok(Self::RolledBack),
            other => Err(StoreError::InvalidRow(format!(
                "unknown award state {other}"
            ))),
        }
    }
}

/// One `match_awards` row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AwardRow {
    /// Match id.
    pub match_id: String,
    /// Account id.
    pub account_id: String,
    /// Points delta.
    pub bonus: i64,
    /// Credits.
    pub credits: i64,
    /// Ledger state.
    pub state: AwardState,
}

/// One account's award values in a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AwardValues<'a> {
    /// Verified result when available.
    pub won: Option<bool>,
    /// Account id.
    pub account_id: &'a str,
    /// Points delta.
    pub bonus: i64,
    /// Credits.
    pub credits: i64,
}

/// An account's committed totals and ranking keys (`accounts` progression columns).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProgressionRow {
    /// Account id.
    pub id: String,
    /// Display username.
    pub username_display: String,
    /// Creation time (unix seconds).
    pub created_at: i64,
    /// Committed points.
    pub points: i64,
    /// Committed credits.
    pub credits: i64,
    /// Highest level ever reached.
    pub highest_level: i64,
    /// End time of the match that last changed the points.
    pub reached_at: i64,
    /// Committed matches.
    pub ranked_matches: i64,
    /// Verified victories.
    pub wins: i64,
    /// Verified defeats.
    pub losses: i64,
}

/// Sum of an account's pending awards.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PendingSum {
    /// Pending points.
    pub bonus: i64,
    /// Pending credits.
    pub credits: i64,
}

/// Length of the decay window in seconds (24 hours, `ADR 0062` decay row).
pub const DECAY_WINDOW_SECS: i64 = 24 * 60 * 60;

/// Joins the sorted, deduplicated account ids of a match into the identical-account-set key of the decay rule.
#[must_use]
pub fn opponent_set_key(account_ids: &[&str]) -> String {
    let mut ids: Vec<&str> = account_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    ids.join("|")
}

impl<E: SqlExecutor> SqlAccountStore<E> {
    /// Inserts pending awards atomically; a row that already exists (any state) is left untouched.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn insert_pending_awards(
        &self,
        match_id: &str,
        awards: &[AwardValues<'_>],
        ended_at: i64,
        opponent_key: &str,
        now: i64,
    ) -> Result<(), StoreError> {
        let stmts: Vec<_> = awards
            .iter()
            .map(|a| {
                let (sql, vals) = ledger::insert_pending(&LedgerRow {
                    match_id,
                    account_id: a.account_id,
                    bonus: a.bonus,
                    credits: a.credits,
                    ended_at,
                    opponent_key,
                    now,
                });
                (sql, vals.0)
            })
            .collect();
        self.executor().execute_batch(&stmts).await.map(|_| ())
    }

    /// Loads every ledger row of a match.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn awards_for_match(&self, match_id: &str) -> Result<Vec<AwardRow>, StoreError> {
        let (sql, vals) = ledger::select_awards_for_match(match_id);
        let rows = self.executor().query_all(&sql, &vals.0).await?;
        rows.iter().map(decode_award_row).collect()
    }

    /// Commits awards atomically: stores each as committed (replacing pending values) and adds it to the totals.
    ///
    /// Each update checks the live ledger row in the same transaction before applying the delta.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn commit_awards(
        &self,
        match_id: &str,
        entries: &[AwardValues<'_>],
        ended_at: i64,
        opponent_key: &str,
        now: i64,
    ) -> Result<(), StoreError> {
        let mut stmts = Vec::with_capacity(entries.len().saturating_mul(2));
        for award in entries {
            let (sql, vals) = ledger::apply_commit(
                award.account_id,
                award.bonus,
                award.credits,
                award.won,
                match_id,
                ended_at,
            );
            stmts.push((sql, vals.0));
            let (sql, vals) = ledger::upsert_committed(&LedgerRow {
                match_id,
                account_id: award.account_id,
                bonus: award.bonus,
                credits: award.credits,
                ended_at,
                opponent_key,
                now,
            });
            stmts.push((sql, vals.0));
        }
        self.executor().execute_batch(&stmts).await.map(|_| ())
    }

    /// Marks every pending award of a match rolled back; committed awards stay. Returns the rows changed.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database failure.
    pub async fn rollback_pending_awards(
        &self,
        match_id: &str,
        now: i64,
    ) -> Result<u64, StoreError> {
        let (sql, vals) = ledger::rollback_pending(match_id, now);
        self.executor().execute(&sql, &vals.0).await
    }

    /// Loads an account's committed totals.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn progression(
        &self,
        account_id: &str,
    ) -> Result<Option<ProgressionRow>, StoreError> {
        let (sql, vals) = ledger::select_progression(account_id);
        let rows = self.executor().query_all(&sql, &vals.0).await?;
        rows.first().map(decode_progression_row).transpose()
    }

    /// Sums an account's pending awards.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn pending_sum(&self, account_id: &str) -> Result<PendingSum, StoreError> {
        let (sql, vals) = ledger::select_pending_sum(account_id);
        let rows = self.executor().query_all(&sql, &vals.0).await?;
        rows.first().map_or_else(
            || Ok(PendingSum::default()),
            |row| {
                Ok(PendingSum {
                    bonus: row.get_i64("bonus")?,
                    credits: row.get_i64("credits")?,
                })
            },
        )
    }

    /// Counts ranked accounts, or only those with strictly more than `above_points` points.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn count_ranked(&self, above_points: Option<i64>) -> Result<i64, StoreError> {
        let (sql, vals) = ledger::count_ranked(above_points);
        let rows = self.executor().query_all(&sql, &vals.0).await?;
        rows.first().map_or(Ok(0), |row| row.get_i64("n"))
    }

    /// Counts the ranked accounts that sort before `row`: its zero-based index in the ranking.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn ranked_index(&self, row: &ProgressionRow) -> Result<i64, StoreError> {
        let (sql, vals) =
            ledger::count_ranked_before(row.points, row.reached_at, row.created_at, &row.id);
        let rows = self.executor().query_all(&sql, &vals.0).await?;
        rows.first().map_or(Ok(0), |first| first.get_i64("n"))
    }

    /// Loads one page of the ranking in rank order (committed points only).
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn ranking_page(
        &self,
        limit: u64,
        offset: u64,
    ) -> Result<Vec<ProgressionRow>, StoreError> {
        let (sql, vals) = ledger::select_ranking_page(limit, offset);
        let rows = self.executor().query_all(&sql, &vals.0).await?;
        rows.iter().map(decode_progression_row).collect()
    }

    /// Counts the account's earlier gains by the identical account set inside the 24 hour decay window.
    ///
    /// # Errors
    /// Returns [`StoreError`] on database or row decoding failures.
    pub async fn count_earlier_gains(
        &self,
        account_id: &str,
        opponent_key: &str,
        match_id: &str,
        ended_at: i64,
    ) -> Result<i64, StoreError> {
        let (sql, vals) = ledger::count_earlier_gains(
            account_id,
            opponent_key,
            match_id,
            ended_at.saturating_sub(DECAY_WINDOW_SECS),
            ended_at,
        );
        let rows = self.executor().query_all(&sql, &vals.0).await?;
        rows.first().map_or(Ok(0), |row| row.get_i64("n"))
    }
}

/// Decodes a ledger row.
fn decode_award_row(row: &SqlRow) -> Result<AwardRow, StoreError> {
    Ok(AwardRow {
        match_id: row.get_text("match_id")?,
        account_id: row.get_text("account_id")?,
        bonus: row.get_i64("bonus")?,
        credits: row.get_i64("credits")?,
        state: AwardState::parse(&row.get_text("state")?)?,
    })
}

/// Decodes a progression row.
fn decode_progression_row(row: &SqlRow) -> Result<ProgressionRow, StoreError> {
    Ok(ProgressionRow {
        id: row.get_text("id")?,
        username_display: row.get_text("username_display")?,
        created_at: row.get_i64("created_at")?,
        points: row.get_i64("committed_points")?,
        credits: row.get_i64("committed_credits")?,
        highest_level: row.get_i64("highest_level")?,
        reached_at: row.get_i64("points_reached_at")?,
        wins: row.get_i64("ranked_wins")?,
        losses: row.get_i64("ranked_losses")?,
        ranked_matches: row.get_i64("ranked_matches")?,
    })
}
