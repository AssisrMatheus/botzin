//! Internal progression routes and public progression and ranking routes (`ADR 0062`, `T-525`).
//!
//! Internal routes live under `/internal/progression/`, which the directory worker never forwards from the
//! internet; they answer only to callers holding `ACCOUNTS_SERVICE_SECRET` in the `X-Botzin-Service-Secret`
//! header (the validator and the directory, over service bindings).
//! spec: docs/specs/networking/accounts.md#progression

use std::collections::{BTreeMap, BTreeSet};

use botzin_progression::{RankEntry, next_patent, page_positions, patent};
use serde::{Deserialize, Serialize};

use super::{AccountService, Clock, Entropy, HttpRequest, HttpResponse};
use crate::crypto::constant_time_eq;
use crate::email::adapter::EmailAdapter;
use crate::ledger::{AwardRow, AwardState, AwardValues, ProgressionRow, opponent_set_key};
use crate::store::{SqlExecutor, StoreError};
use crate::ticket::{SEAT_TICKET_TTL_SECS, SeatTicket, sign_seat_ticket};
use crate::turnstile::TurnstileVerifier;

/// Path prefix of the service-to-service routes.
pub(super) const INTERNAL_PREFIX: &str = "/internal/progression/";

/// Rows per ranking page.
pub(super) const RANKING_PAGE_SIZE: u64 = 50;

/// Most awards one match request may carry (a match has at most this many human seats).
const MAX_AWARDS: usize = 8;

/// Largest absolute bonus or credits value accepted in a request.
const MAX_AWARD_VALUE: i64 = 1_000_000;

/// Largest ranking offset a client may ask for.
const MAX_OFFSET: u64 = 1_000_000;

/// Longest accepted match id.
const MAX_MATCH_ID_LEN: usize = 64;

/// One account's award values in a request body.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AwardBody {
    /// Result from the validator on commit.
    won: Option<bool>,
    /// Account id.
    account_id: String,
    /// Points delta.
    bonus: i64,
    /// Credits, never negative.
    credits: i64,
}

/// Body of `award-pending` and `commit`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AwardsBody {
    /// Match id.
    match_id: String,
    /// Match end time, unix seconds.
    ended_at: i64,
    /// One entry per awarded account.
    awards: Vec<AwardBody>,
}

/// Body of `rollback`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RollbackBody {
    /// Match id.
    match_id: String,
}

/// Body of `decay-index`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DecayBody {
    /// Match id (the match being decided is never counted).
    match_id: String,
    /// Match end time, unix seconds.
    ended_at: i64,
    /// Every account of the match.
    account_ids: Vec<String>,
}

/// Body of `seat-ticket`: the account id, or the player's raw `Cookie` header to resolve it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TicketBody {
    /// Account id; the caller vouches for it.
    account_id: Option<String>,
    /// Raw `Cookie` header of the player's request; the session decides the account.
    cookie: Option<String>,
}

/// One ledger row in an answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AwardView {
    /// Account id.
    account_id: String,
    /// Points delta.
    bonus: i64,
    /// Credits.
    credits: i64,
    /// `pending`, `committed` or `rolled_back`.
    state: &'static str,
}

impl From<&AwardRow> for AwardView {
    fn from(row: &AwardRow) -> Self {
        Self {
            account_id: row.account_id.clone(),
            bonus: row.bonus,
            credits: row.credits,
            state: row.state.as_str(),
        }
    }
}

/// Answer of `award-pending`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AwardsAnswer {
    /// Match id.
    match_id: String,
    /// The match's ledger rows after the call.
    awards: Vec<AwardView>,
}

/// Outcome of one account in a `commit` answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CommitOutcome {
    /// Account id.
    account_id: String,
    /// `committed` (applied now), `already_committed` or `rolled_back` (not applied).
    outcome: &'static str,
}

/// Answer of `commit`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CommitAnswer {
    /// Match id.
    match_id: String,
    /// One outcome per requested account.
    results: Vec<CommitOutcome>,
}

/// Answer of `rollback`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RollbackAnswer {
    /// Match id.
    match_id: String,
    /// Pending rows rolled back by this call.
    rolled_back: u64,
}

/// Answer of `decay-index`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DecayAnswer {
    /// Match id.
    match_id: String,
    /// Per account: earlier gains by the identical account set in the last 24 hours.
    decay_index: BTreeMap<String, i64>,
}

/// Answer of `seat-ticket`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TicketAnswer {
    /// The signed ticket string.
    ticket: String,
    /// Expiry, unix seconds.
    expires_at: i64,
    /// Account id.
    account_id: String,
    /// Committed level.
    level: u8,
    /// Patente badge.
    patent: u8,
    /// Ranking position, `null` when unranked.
    rank: Option<u32>,
}

/// Answer of `GET /api/account/progression`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressionAnswer {
    /// Committed points (shown as `max(0, points)`).
    points: i64,
    /// Committed credits.
    credits: i64,
    /// Sum of pending points.
    pending_points: i64,
    /// Sum of pending credits.
    pending_credits: i64,
    /// Patente badge from the committed points.
    patent: u8,
    /// Committed level.
    level: u8,
    /// Ranking position, `null` when the account has no committed match.
    rank: Option<u32>,
    /// Ranked accounts in all, `InfoGui`'s `TotalRK` (`script:base/client/ui/InfoGui.gui:311`).
    total: i64,
}

/// One row of the ranking answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RankingEntryView {
    /// Lifetime committed matches.
    matches: i64,
    /// Victories since outcome tracking began.
    wins: i64,
    /// Defeats since outcome tracking began.
    losses: i64,
    /// Position; tied accounts share one.
    position: u32,
    /// Display username.
    username: String,
    /// Committed points.
    points: i64,
    /// Patente badge.
    patent: u8,
    /// Committed level.
    level: u8,
}

/// Answer of `GET /api/account/ranking`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RankingAnswer {
    /// Rows before this page.
    offset: u64,
    /// Rows per page.
    page_size: u64,
    /// Ranked accounts in all.
    total: i64,
    /// The page, in rank order.
    entries: Vec<RankingEntryView>,
    /// The signed-in account's own place, with `?around=me` on a ranked account only.
    #[serde(skip_serializing_if = "Option::is_none")]
    viewer: Option<RankingViewer>,
}

/// The patente badge above the viewer's and the committed points where it starts.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NextPatentView {
    /// Badge 2 to 9.
    patent: u8,
    /// Committed points where it starts.
    points: i64,
}

/// The viewer's own ranking place (`?around=me`).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RankingViewer {
    /// Zero-based row index in the full ranking.
    index: u64,
    /// Position; tied accounts share one.
    position: u32,
    /// Display username.
    username: String,
    /// Committed points.
    points: i64,
    /// Patente badge.
    patent: u8,
    /// Committed level.
    level: u8,
    /// The next patente badge, `null` at the top one.
    next_patent: Option<NextPatentView>,
}

/// Converts a stored level to `u8` (1 when out of range).
fn level_u8(level: i64) -> u8 {
    u8::try_from(level).unwrap_or(1)
}

/// Value of `name` in a raw query string.
fn query_param<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    query
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find_map(|(key, value)| (key == name).then_some(value))
}

/// Whether `match_id` is a plain token of at most [`MAX_MATCH_ID_LEN`] characters.
fn valid_match_id(match_id: &str) -> bool {
    !match_id.is_empty()
        && match_id.len() <= MAX_MATCH_ID_LEN
        && match_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Validates the awards of a request: size, duplicates and value ranges.
fn valid_awards(awards: &[AwardBody]) -> bool {
    let ids: BTreeSet<&str> = awards.iter().map(|a| a.account_id.as_str()).collect();
    !awards.is_empty()
        && awards.len() <= MAX_AWARDS
        && ids.len() == awards.len()
        && awards
            .iter()
            .all(|a| a.bonus.abs() <= MAX_AWARD_VALUE && (0..=MAX_AWARD_VALUE).contains(&a.credits))
}

impl<E: SqlExecutor, C: Clock, R: Entropy, T: TurnstileVerifier, M: EmailAdapter>
    AccountService<E, C, R, T, M>
{
    /// Dispatches `/internal/progression/*` after checking the service secret.
    // spec: docs/specs/networking/accounts.md#progression
    pub(super) async fn handle_internal(&self, req: &HttpRequest) -> HttpResponse {
        let Some(secret) = self.service_secret.as_deref() else {
            return HttpResponse::error(503, "internal_disabled");
        };
        // The configured secret is hashed to a fixed length so the comparison never leaks its length.
        let presented = req.service_secret.as_deref().unwrap_or_default();
        if !constant_time_eq(
            &crate::crypto::sha256(presented.as_bytes()),
            &crate::crypto::sha256(secret),
        ) {
            return HttpResponse::error(401, "unauthorized");
        }
        if req.method != "POST" {
            return HttpResponse::error(405, "method_not_allowed");
        }
        let result = match req.path.as_str() {
            "/internal/progression/award-pending" => self.internal_award_pending(req).await,
            "/internal/progression/commit" => self.internal_commit(req).await,
            "/internal/progression/rollback" => self.internal_rollback(req).await,
            "/internal/progression/decay-index" => self.internal_decay_index(req).await,
            "/internal/progression/seat-ticket" => self.internal_seat_ticket(req, secret).await,
            _ => return HttpResponse::error(404, "not_found"),
        };
        result.unwrap_or_else(|_| HttpResponse::error(500, "database_error"))
    }

    /// Whether every account id exists.
    async fn all_accounts_exist<'a>(
        &self,
        ids: impl IntoIterator<Item = &'a str>,
    ) -> Result<bool, StoreError> {
        for id in ids {
            if self.store.find_account_by_id(id).await?.is_none() {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// Builds the ledger rows of a match as an answer.
    async fn awards_answer(&self, match_id: &str) -> Result<HttpResponse, StoreError> {
        let rows = self.store.awards_for_match(match_id).await?;
        Ok(HttpResponse::json(
            200,
            &AwardsAnswer {
                match_id: match_id.to_owned(),
                awards: rows.iter().map(AwardView::from).collect(),
            },
        ))
    }

    /// `POST /internal/progression/award-pending`: writes pending awards, idempotent per (match, account).
    async fn internal_award_pending(&self, req: &HttpRequest) -> Result<HttpResponse, StoreError> {
        let Ok(body) = serde_json::from_slice::<AwardsBody>(&req.body) else {
            return Ok(HttpResponse::error(400, "invalid_json"));
        };
        if !valid_match_id(&body.match_id) || !valid_awards(&body.awards) {
            return Ok(HttpResponse::error(400, "invalid_request"));
        }
        let ids: Vec<&str> = body.awards.iter().map(|a| a.account_id.as_str()).collect();
        if !self.all_accounts_exist(ids.iter().copied()).await? {
            return Ok(HttpResponse::error(404, "unknown_account"));
        }
        let key = opponent_set_key(&ids);
        let values: Vec<AwardValues<'_>> = body
            .awards
            .iter()
            .map(|a| AwardValues {
                won: None,
                account_id: &a.account_id,
                bonus: a.bonus,
                credits: a.credits,
            })
            .collect();
        self.store
            .insert_pending_awards(
                &body.match_id,
                &values,
                body.ended_at,
                &key,
                self.clock.now_unix(),
            )
            .await?;
        self.awards_answer(&body.match_id).await
    }

    /// `POST /internal/progression/commit`: applies each account's award once, with the validator's values.
    async fn internal_commit(&self, req: &HttpRequest) -> Result<HttpResponse, StoreError> {
        let Ok(body) = serde_json::from_slice::<AwardsBody>(&req.body) else {
            return Ok(HttpResponse::error(400, "invalid_json"));
        };
        if !valid_match_id(&body.match_id) || !valid_awards(&body.awards) {
            return Ok(HttpResponse::error(400, "invalid_request"));
        }
        let ids: Vec<&str> = body.awards.iter().map(|a| a.account_id.as_str()).collect();
        let existing = self.store.awards_for_match(&body.match_id).await?;
        let mut results = Vec::with_capacity(body.awards.len());
        let mut entries = Vec::with_capacity(body.awards.len());
        for award in &body.awards {
            let state = existing
                .iter()
                .find(|row| row.account_id == award.account_id)
                .map(|row| row.state);
            let outcome = match state {
                Some(AwardState::Committed) => "already_committed",
                Some(AwardState::RolledBack) => "rolled_back",
                Some(AwardState::Pending) | None => {
                    if self.store.progression(&award.account_id).await?.is_none() {
                        return Ok(HttpResponse::error(404, "unknown_account"));
                    }
                    entries.push(AwardValues {
                        won: award.won,
                        account_id: &award.account_id,
                        bonus: award.bonus,
                        credits: award.credits,
                    });
                    "committed"
                }
            };
            results.push(CommitOutcome {
                account_id: award.account_id.clone(),
                outcome,
            });
        }
        let now = self.clock.now_unix();
        if !entries.is_empty() {
            let key = opponent_set_key(&ids);
            self.store
                .commit_awards(&body.match_id, &entries, body.ended_at, &key, now)
                .await?;
        }
        // An account the validator did not award keeps no pending value.
        let _ = self
            .store
            .rollback_pending_awards(&body.match_id, now)
            .await?;
        Ok(HttpResponse::json(
            200,
            &CommitAnswer {
                match_id: body.match_id,
                results,
            },
        ))
    }

    /// `POST /internal/progression/rollback`: discards a match's pending awards; committed ones stay.
    async fn internal_rollback(&self, req: &HttpRequest) -> Result<HttpResponse, StoreError> {
        let Ok(body) = serde_json::from_slice::<RollbackBody>(&req.body) else {
            return Ok(HttpResponse::error(400, "invalid_json"));
        };
        if !valid_match_id(&body.match_id) {
            return Ok(HttpResponse::error(400, "invalid_request"));
        }
        let rolled_back = self
            .store
            .rollback_pending_awards(&body.match_id, self.clock.now_unix())
            .await?;
        Ok(HttpResponse::json(
            200,
            &RollbackAnswer {
                match_id: body.match_id,
                rolled_back,
            },
        ))
    }

    /// `POST /internal/progression/decay-index`: earlier gains per account by the identical account set.
    async fn internal_decay_index(&self, req: &HttpRequest) -> Result<HttpResponse, StoreError> {
        let Ok(body) = serde_json::from_slice::<DecayBody>(&req.body) else {
            return Ok(HttpResponse::error(400, "invalid_json"));
        };
        let unique: BTreeSet<&str> = body.account_ids.iter().map(String::as_str).collect();
        if !valid_match_id(&body.match_id)
            || unique.is_empty()
            || unique.len() > MAX_AWARDS
            || unique.len() != body.account_ids.len()
        {
            return Ok(HttpResponse::error(400, "invalid_request"));
        }
        let ids: Vec<&str> = unique.iter().copied().collect();
        let key = opponent_set_key(&ids);
        let mut decay_index = BTreeMap::new();
        for id in ids {
            let count = self
                .store
                .count_earlier_gains(id, &key, &body.match_id, body.ended_at)
                .await?;
            let _ = decay_index.insert(id.to_owned(), count);
        }
        Ok(HttpResponse::json(
            200,
            &DecayAnswer {
                match_id: body.match_id,
                decay_index,
            },
        ))
    }

    /// Ranking position of an account row: `None` when it has no committed match.
    async fn rank_of(&self, row: &ProgressionRow) -> Result<Option<u32>, StoreError> {
        if row.ranked_matches <= 0 {
            return Ok(None);
        }
        let above = self.store.count_ranked(Some(row.points)).await?;
        Ok(Some(
            u32::try_from(above.saturating_add(1)).unwrap_or(u32::MAX),
        ))
    }

    /// `POST /internal/progression/seat-ticket`: signs the account's committed standing for the directory.
    async fn internal_seat_ticket(
        &self,
        req: &HttpRequest,
        secret: &[u8],
    ) -> Result<HttpResponse, StoreError> {
        let Ok(body) = serde_json::from_slice::<TicketBody>(&req.body) else {
            return Ok(HttpResponse::error(400, "invalid_json"));
        };
        let account_id = match (body.account_id, body.cookie) {
            (Some(id), None) => id,
            (None, Some(cookie)) => {
                let probe = HttpRequest {
                    cookie: Some(cookie),
                    ..req.clone()
                };
                match self.authenticate(&probe).await {
                    Some(auth) => auth.account.id,
                    None => return Ok(HttpResponse::error(401, "unauthorized")),
                }
            }
            _ => return Ok(HttpResponse::error(400, "invalid_request")),
        };
        self.signed_ticket(&account_id, secret).await
    }

    /// Signs the committed standing of `account_id` as a seat ticket answer; 404 for an unknown account.
    async fn signed_ticket(
        &self,
        account_id: &str,
        secret: &[u8],
    ) -> Result<HttpResponse, StoreError> {
        let Some(row) = self.store.progression(account_id).await? else {
            return Ok(HttpResponse::error(404, "unknown_account"));
        };
        let rank = self.rank_of(&row).await?;
        let expires_at = self.clock.now_unix().saturating_add(SEAT_TICKET_TTL_SECS);
        let claims = SeatTicket {
            v: 1,
            account: row.id.clone(),
            level: level_u8(row.highest_level),
            patent: patent(row.points),
            rank,
            exp: expires_at,
        };
        Ok(HttpResponse::json(
            200,
            &TicketAnswer {
                ticket: sign_seat_ticket(secret, &claims),
                expires_at,
                account_id: row.id,
                level: claims.level,
                patent: claims.patent,
                rank,
            },
        )
        .with_header("Cache-Control", "no-store".to_owned()))
    }

    /// `GET /api/account/seat-ticket`: the signed-in caller's own seat ticket for the room directory (`T-527`).
    ///
    /// The session cookie is scoped to `/api/account`, so the browser fetches the ticket here and hands it to the
    /// directory, which verifies it. 401 without a session, 503 when the worker has no service secret.
    // spec: docs/specs/networking/accounts.md#progression
    pub(super) async fn handle_seat_ticket(&self, req: &HttpRequest) -> HttpResponse {
        let Some(secret) = self.service_secret.as_deref() else {
            return HttpResponse::error(503, "internal_disabled");
        };
        let Some(auth) = self.authenticate(req).await else {
            return HttpResponse::error(401, "unauthorized");
        };
        self.signed_ticket(&auth.account.id, secret)
            .await
            .unwrap_or_else(|_| HttpResponse::error(500, "database_error"))
    }

    /// `GET /api/account/progression`: the caller's committed totals, pending sum, patente, level and rank.
    // spec: docs/specs/networking/accounts.md#progression
    pub(super) async fn handle_progression(&self, req: &HttpRequest) -> HttpResponse {
        let Some(auth) = self.authenticate(req).await else {
            return HttpResponse::error(401, "unauthorized");
        };
        let result: Result<HttpResponse, StoreError> = async {
            let Some(row) = self.store.progression(&auth.account.id).await? else {
                return Ok(HttpResponse::error(401, "unauthorized"));
            };
            let pending = self.store.pending_sum(&row.id).await?;
            let rank = self.rank_of(&row).await?;
            let total = self.store.count_ranked(None).await?;
            Ok(HttpResponse::json(
                200,
                &ProgressionAnswer {
                    points: row.points,
                    credits: row.credits,
                    pending_points: pending.bonus,
                    pending_credits: pending.credits,
                    patent: patent(row.points),
                    level: level_u8(row.highest_level),
                    rank,
                    total,
                },
            )
            .with_header("Cache-Control", "no-store".to_owned()))
        }
        .await;
        result.unwrap_or_else(|_| HttpResponse::error(500, "database_error"))
    }

    /// `GET /api/account/ranking?offset=` or `?around=me`: one page of committed points, live, with shared positions.
    ///
    /// `around=me` needs the session. It answers the page that holds the account (pages start at multiples of the
    /// page size, so lazily loaded neighbours line up) with a `viewer` block; an unranked account gets the first
    /// page and no `viewer`.
    // spec: docs/specs/networking/accounts.md#progression
    pub(super) async fn handle_ranking(&self, req: &HttpRequest) -> HttpResponse {
        let around_me = query_param(&req.query, "around").is_some_and(|raw| raw == "me");
        if query_param(&req.query, "around").is_some() && !around_me {
            return HttpResponse::error(400, "invalid_around");
        }
        let offset = query_param(&req.query, "offset")
            .map_or(Some(0), |raw| raw.parse::<u64>().ok())
            .filter(|offset| *offset <= MAX_OFFSET);
        let Some(mut offset) = offset else {
            return HttpResponse::error(400, "invalid_offset");
        };
        let mine = if around_me {
            let Some(auth) = self.authenticate(req).await else {
                return HttpResponse::error(401, "unauthorized");
            };
            Some(auth.account.id)
        } else {
            None
        };
        let result: Result<HttpResponse, StoreError> = async {
            let mut viewer_seed = None;
            if let Some(id) = &mine
                && let Some(row) = self.store.progression(id).await?
                && row.ranked_matches > 0
            {
                let index = u64::try_from(self.store.ranked_index(&row).await?).unwrap_or(0);
                offset = index - index % RANKING_PAGE_SIZE;
                viewer_seed = Some((index, row));
            }
            let rows = self.store.ranking_page(RANKING_PAGE_SIZE, offset).await?;
            let total = self.store.count_ranked(None).await?;
            let first_position = match rows.first() {
                Some(first) => self
                    .store
                    .count_ranked(Some(first.points))
                    .await?
                    .saturating_add(1),
                None => 1,
            };
            let keys: Vec<RankEntry> = rows
                .iter()
                .map(|row| RankEntry {
                    points: row.points,
                    reached_at: row.reached_at,
                    created_at: row.created_at,
                })
                .collect();
            let positions = page_positions(
                &keys,
                u32::try_from(offset).unwrap_or(u32::MAX),
                u32::try_from(first_position).unwrap_or(u32::MAX),
            );
            let viewer = match viewer_seed {
                Some((index, row)) => {
                    let position = self.rank_of(&row).await?.unwrap_or(u32::MAX);
                    Some(RankingViewer {
                        index,
                        position,
                        patent: patent(row.points),
                        level: level_u8(row.highest_level),
                        next_patent: next_patent(row.points)
                            .map(|(patent, points)| NextPatentView { patent, points }),
                        points: row.points,
                        username: row.username_display,
                    })
                }
                None => None,
            };
            let entries = rows
                .into_iter()
                .zip(positions)
                .map(|(row, position)| RankingEntryView {
                    matches: row.ranked_matches,
                    wins: row.wins,
                    losses: row.losses,
                    position,
                    patent: patent(row.points),
                    level: level_u8(row.highest_level),
                    points: row.points,
                    username: row.username_display,
                })
                .collect();
            Ok(HttpResponse::json(
                200,
                &RankingAnswer {
                    offset,
                    page_size: RANKING_PAGE_SIZE,
                    total,
                    entries,
                    viewer,
                },
            )
            .with_header("Cache-Control", "no-store".to_owned()))
        }
        .await;
        result.unwrap_or_else(|_| HttpResponse::error(500, "database_error"))
    }
}
