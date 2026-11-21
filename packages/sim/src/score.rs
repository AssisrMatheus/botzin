//! Score, limits and the verdict (`base/server/game.cs`, `clientConnection.cs`).

use std::cmp::Ordering;

use botzin_game_schema::common::SimMs;
use botzin_game_schema::content::{ContentPack, LimitRules};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{MatchState, RunStage, TurnPhase};
use botzin_log::Value;

use crate::access::{bot, client, client_mut, turn_client_id};
use crate::error::SimError;
use crate::events::TickEventKind;
use crate::rng::{self, Stream};
use crate::tick::Ctx;
use crate::trace;
use crate::turn::{cancel_clock, deadline, set_phase};

/// `$Game::ScoreLimit` for `clients` playing clients
/// (`script:base/server/game.cs:471 "$Game::ScoreLimit = 3"` to `:479 "$Game::ScoreLimit = 9"`; any other
/// count falls back to 3, `script:base/server/game.cs:483 "$Game::ScoreLimit = 3"`).
#[must_use]
pub fn score_limit(limits: &LimitRules, clients: usize) -> i32 {
    clients
        .checked_sub(1)
        .and_then(|index| limits.score_limit_by_clients.get(index))
        .copied()
        .unwrap_or(limits.score_limit_default)
}

/// `$Game::RoundLimit` for `clients` playing clients and a turn clock of `turn_time_ms`:
/// `avg = ((4000 + TurnEndDelay) × 0.8 + T × 0.9 + TurnStartDelay + TurnEndDelay) / 1000` seconds, and
/// `floor(21 × 60 / (avg × N))` (`script:base/server/game.cs:486 "%avgTurnDelay = (4000.0 +
/// $Game::TurnEndDelay) * 0.8"` to `:491`). Script arithmetic is double precision, so this is too.
#[must_use]
pub fn round_limit(content: &ContentPack, turn_time_ms: u32, clients: usize) -> u32 {
    let rules = &content.ruleset;
    let rule = &rules.limits.round_limit;
    let delays = &rules.delays_ms;
    let mut average = f64::from(rule.base_delay_ms.saturating_add(delays.turn_end))
        * f64::from(rule.base_delay_scale);

    average += f64::from(turn_time_ms) * f64::from(rule.turn_time_scale);
    average += f64::from(delays.turn_start) + f64::from(delays.turn_end);
    average /= 1000.0;
    let n = f64::from(u32::try_from(clients).unwrap_or(u32::MAX));
    let limit = (f64::from(rule.match_ms) / 1000.0 / (average * n)).floor();

    // The quotient is a small non-negative whole number (a few dozen rounds).
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "floor of a small positive quotient"
    )]
    let rounds = limit as u32;

    rounds
}

/// `GameConnection::incScore` (`script:base/server/clientConnection.cs:351 "%this.score += %delta"`).
pub fn inc_score(state: &mut MatchState, client_id: u8, delta: i32) {
    if let Some(client) = client_mut(state, client_id) {
        client.score = client.score.saturating_add(delta);
    }
}

/// The client credited with a death, if any: the last damager, else the last pusher
/// (`script:base/server/game.cs:958`, `:963 "else if (isObject(%impulseClient) && %impulseClient !=
/// %this)"`). A client that has left the match is no object any more.
fn credited_client(state: &MatchState, victim_client: u8, bot_id: u32) -> Option<u8> {
    let victim = bot(state, bot_id)?;
    let eligible = |id: u8| id != victim_client && client(state, id).is_some_and(|c| c.connected);
    let damager = victim
        .last_damage
        .as_ref()
        .and_then(|last| last.source_client);

    damager
        .filter(|id| eligible(*id))
        .or_else(|| victim.last_impulse_client.filter(|id| eligible(*id)))
}

/// `GameConnection::onDeath` scoring (`script:base/server/game.cs:950 "if (isObject(%dmgClient) &&
/// %dmgClient != %this)"` to `:979 "%this.incScore(-2.0)"`), then `checkGameState`.
///
/// - killing an enemy: killer `+2` and a kill, victim `−1`;
/// - killing a teammate: killer `−2`, victim nothing;
/// - no killer, or killing oneself: victim `−2`.
///
/// # Errors
///
/// [`SimError`] when the bot or its client is not in the state, or a deadline overflows.
pub fn on_death(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
) -> Result<(), SimError> {
    if bot(state, bot_id).is_some_and(|bot| bot.decoy_source.is_some()) {
        return Ok(());
    }
    let scores = ctx.content.ruleset.score;
    let victim_client = bot(state, bot_id)
        .ok_or(SimError::Dangling {
            kind: "bot",
            id: bot_id,
        })?
        .client_id;
    let victim_team = client(state, victim_client)
        .ok_or(SimError::Dangling {
            kind: "client",
            id: u32::from(victim_client),
        })?
        .team;
    let credited = credited_client(state, victim_client, bot_id);

    if let Some(killer) = credited {
        let killer_team = client(state, killer).map(|c| c.team);

        if killer_team == Some(victim_team) {
            inc_score(state, killer, scores.team_kill);
        } else {
            inc_score(state, killer, scores.kill_enemy);
            if let Some(killer) = client_mut(state, killer) {
                killer.kills = killer.kills.saturating_add(1);
            }
            inc_score(state, victim_client, scores.killed_by_enemy);
        }
    } else {
        inc_score(state, victim_client, scores.self_kill);
    }
    trace::debug("sim.score", now, "death", || {
        vec![
            ("bot", Value::from(bot_id)),
            ("victim", Value::from(u32::from(victim_client))),
            (
                "killer",
                credited.map_or(Value::Null, |id| Value::from(u32::from(id))),
            ),
        ]
    });
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::Killed {
            bot_id,
            killer_client: credited,
            victim_client: Some(victim_client),
        }),
    );
    check_game_state(state, ctx, now)
}

/// Totals `checkGameState` computes over the clients.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TeamTotals {
    /// Team scores, teams 1 and 2: playing clients plus dropped ones
    /// (`script:base/server/game.cs:1227 "%teamscore[%client.team] += %client.score"`, `:1239`).
    pub score: [i32; 2],
    /// Enemy kills per team, counted the same way.
    pub kills: [u32; 2],
    /// Clients still playing per team (`PlayingClients` only).
    pub size: [usize; 2],
    /// Bots alive on the field per client of `PlayingClients`, summed (`%total`).
    pub bots: usize,
}

/// Sums the scoreboard.
#[must_use]
pub fn team_totals(state: &MatchState) -> TeamTotals {
    let mut totals = TeamTotals::default();

    for client in &state.clients {
        let playing = state.playing_order.contains(&client.id);
        let slot = match client.team {
            1 => 0,
            2 => 1,
            _ => continue,
        };

        if let Some(score) = totals.score.get_mut(slot) {
            *score = score.saturating_add(client.score);
        }
        if let Some(kills) = totals.kills.get_mut(slot) {
            *kills = kills.saturating_add(client.kills);
        }
        if playing {
            if let Some(size) = totals.size.get_mut(slot) {
                *size += 1;
            }
            totals.bots += crate::engineering::num_players(state, client);
        }
    }
    totals
}

/// The verdict of `checkGameState` for `DeathMatch`: `Some(winner)` when the match ends now.
///
/// The match ends when any of these holds
/// (`script:base/server/game.cs:1255 "$Game::RoundNum > $Game::RoundLimit"`, `:1258`, `:1261`, `:1266`):
/// the round counter exceeds the round limit; a team's score reaches the score limit; the score gap exceeds
/// the score limit; a team has no clients (only when the match began with more than one client). With a
/// single client the multi-client block is replaced: the match ends only when the client has no bots, and
/// otherwise the verdict is forced to "not finished" (`:1264`, `:1271`).
///
/// The winner is the higher team score; ties go to the team with more kills, then to the larger team, then to
/// a coin flip (`:1277` to `:1290`). The original recomputes `$Game::WinnerTeam` on every call; this draws the
/// coin only when the match ends, which changes nothing observable because nothing reads it before then.
pub fn verdict(state: &mut MatchState) -> Option<u8> {
    let totals = team_totals(state);
    let [score1, score2] = totals.score;
    let limit = state.limits.score_limit;
    let mut finish = state.turn.round_num > state.limits.round_limit;

    finish |= score1 >= limit || score2 >= limit;
    finish |= score1.abs_diff(score2) > limit.unsigned_abs();
    if state.limits.initial_num_clients > 1 {
        finish |= totals.size[0] == 0 || totals.size[1] == 0;
    } else {
        finish = totals.bots == 0;
    }
    if !finish {
        return None;
    }
    let [kills1, kills2] = totals.kills;
    let [size1, size2] = totals.size;

    Some(match score1.cmp(&score2) {
        Ordering::Greater => 1,
        Ordering::Less => 2,
        Ordering::Equal => match kills1.cmp(&kills2) {
            Ordering::Greater => 1,
            Ordering::Less => 2,
            Ordering::Equal => match size1.cmp(&size2) {
                Ordering::Greater => 1,
                Ordering::Less => 2,
                Ordering::Equal => {
                    u8::try_from(rng::range(&mut state.rng, Stream::Verdict, 1, 2)).unwrap_or(1)
                }
            },
        },
    })
}

/// `checkGameState` (`script:base/server/game.cs:1205 "function checkGameState"`): runs the [`verdict`]; on a
/// verdict it cancels the clock, arms `endMission` after `delaysMs.end` and sets the stage to `Over`
/// (`script:base/server/game.cs:1304`, `:1311 "$Game::RunStage = 2"`).
///
/// # Errors
///
/// [`SimError::TimeOverflow`] when the end deadline overflows.
pub fn check_game_state(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
) -> Result<(), SimError> {
    if state.run_stage != RunStage::Running || state.playing_order.is_empty() {
        return Ok(());
    }
    let Some(winner) = verdict(state) else {
        return Ok(());
    };

    // `checkGameState` cancels the clock without replacing the Player control object (`game.cs:1300-1312`).
    // A cancelled clock here means `processStageEnd` already handed control to the camera, or `nextTurn`
    // has yet to call `controlPlayer` for the new turn client (`game.cs:195-231`).
    state.turn.verdict_player_client = turn_client_id(state).filter(|&id| {
        state.schedules.end_turn.is_some()
            && crate::players::player_control_object(state, id).is_some()
    });
    cancel_clock(&mut state.schedules);
    state.schedules.end_mission = Some(deadline(now, ctx.content.ruleset.delays_ms.end)?);
    state.run_stage = RunStage::Over;
    state.winner_team = Some(winner);
    trace::info("sim.match", now, "verdict", || {
        vec![
            ("winner", Value::from(u32::from(winner))),
            ("turn", Value::from(state.turn.turn_num)),
            ("round", Value::from(state.turn.round_num)),
        ]
    });
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::GameOver {
            winner_team: winner,
        }),
    );
    set_phase(state, ctx, now, TurnPhase::Over);
    Ok(())
}
