-- Ranked points ledger and committed totals (T-525, ADR 0062, INV-DATA-002).
-- Forward-only SQLite migration applied after 0002_password_reset.sql.
--
-- The totals on `accounts` are the only values the room gate, the badge and the ranking read; they change only
-- when a match's award is committed. The client-written profile fields `points`, `level` and `credits` are not
-- read for gating or ranking.

ALTER TABLE accounts ADD COLUMN committed_points INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN committed_credits INTEGER NOT NULL DEFAULT 0;
-- Highest level ever reached (1 to 3); never lowered.
ALTER TABLE accounts ADD COLUMN highest_level INTEGER NOT NULL DEFAULT 1;
-- End time (unix seconds) of the committed match that last changed `committed_points`; breaks ranking ties.
ALTER TABLE accounts ADD COLUMN points_reached_at INTEGER NOT NULL DEFAULT 0;
-- Committed matches; only accounts with at least one are ranked.
ALTER TABLE accounts ADD COLUMN ranked_matches INTEGER NOT NULL DEFAULT 0;

CREATE TABLE match_awards (
    match_id TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    bonus INTEGER NOT NULL,
    credits INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending', 'committed', 'rolled_back')),
    -- End time of the match (unix seconds), for the 24 hour decay window.
    match_ended_at INTEGER NOT NULL,
    -- Sorted account ids of the match joined by '|': the identical-account-set key of the decay rule.
    opponent_set_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (match_id, account_id)
) STRICT;

CREATE INDEX idx_match_awards_account_state ON match_awards(account_id, state);
CREATE INDEX idx_match_awards_decay ON match_awards(account_id, opponent_set_key, match_ended_at);

CREATE INDEX idx_accounts_ranking
    ON accounts(committed_points DESC, points_reached_at ASC, created_at ASC, id ASC)
    WHERE ranked_matches > 0;
