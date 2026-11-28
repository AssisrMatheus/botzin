//! Score, limits, verdict, death and the end of a match.

use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{DamageKind, Life, MatchState, RunStage, TurnPhase};

use super::harness::{Sim, assert_at, config, content, setups};
use crate::access::{bot, client};
use crate::damage::apply_damage;
use crate::events::TickEventKind;
use crate::respawn::leave_client;
use crate::score::{round_limit, score_limit, verdict};
use crate::setup::start_match;
use crate::world::MissionAreaWorld;

/// `$Game::ScoreLimit` for 1 to 10 clients, read off `script:base/server/game.cs:471 "$Game::ScoreLimit = 3"`
/// (`N = 1, 2`), `:473` (`3, 4`), `:475` (`5, 6`), `:477` (`7, 8`) and `:479` (`9, 10`).
const SCORE_LIMITS: [i32; 10] = [3, 3, 4, 4, 5, 5, 7, 7, 9, 9];

/// The bot of `client_id`.
fn bot_of(sim: &Sim, client_id: u8) -> u32 {
    client(&sim.state, client_id).unwrap().bots[0]
}

/// Kills `victim`'s bot with a hit from `source`, at simulation time `now`.
fn kill(sim: &mut Sim, victim: u8, source: Option<u8>, kind: DamageKind, now: u32) {
    let bot_id = bot_of(sim, victim);

    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            now,
            bot_id,
            source,
            1000.0,
            "SingleCannonProjectile",
            kind,
        )
        .unwrap();
    });
}

/// `(score, kills)` of a client.
fn score_of(sim: &Sim, client_id: u8) -> (i32, u32) {
    let client = client(&sim.state, client_id).unwrap();

    (client.score, client.kills)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Score table, enemy kill: killer `+2` and `numKills + 1`, victim `-1`
/// (`script:base/server/game.cs:958 "%dmgClient.incScore(\"2\")"`, `:959 "%dmgClient.numKills++"`, `:960
/// "%this.incScore(-1.0)"`).
fn score_table_enemy_kill() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    kill(&mut sim, 1, Some(0), DamageKind::Direct, 100);
    assert_eq!(score_of(&sim, 0), (2, 1));
    assert_eq!(score_of(&sim, 1), (-1, 0));
    let killed = sim.game(|event| match event {
        GameEvent::Killed {
            bot_id,
            killer_client,
            victim_client,
        } => Some((*bot_id, *killer_client, *victim_client)),
        _ => None,
    });

    assert_eq!(killed.len(), 1);
    assert_eq!(killed[0].1.1, Some(0));
    assert_eq!(killed[0].1.2, Some(1));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Score table, team kill: the killer loses 2 and the victim's score is untouched
/// (`script:base/server/game.cs:954 "if (%dmgClient.team == %this.team)"`, `:955
/// "%dmgClient.incScore(-2.0)"`).
fn score_table_team_kill() {
    let mut sim = Sim::new(&[1, 1, 2, 2], [1, 2]);

    kill(&mut sim, 1, Some(0), DamageKind::Radius, 100);
    assert_eq!(score_of(&sim, 0), (-2, 0));
    assert_eq!(score_of(&sim, 1), (0, 0));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Score table, self-kill and no killer: the victim loses 2
/// (`script:base/server/game.cs:979 "%this.incScore(-2.0)"`); damage dealt by the victim's own client, or by
/// the environment with nobody pushing, both reach that branch (`:951`, `:963`).
fn score_table_self_kill_and_environment() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    kill(&mut sim, 0, Some(0), DamageKind::Radius, 100);
    assert_eq!(score_of(&sim, 0), (-2, 0));
    kill(&mut sim, 1, None, DamageKind::Environment, 200);
    assert_eq!(score_of(&sim, 1), (-2, 0));
    assert_eq!(score_of(&sim, 0), (-2, 0), "nobody else scored");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Score table, impact kill credited to the pusher: an environment death with a `lastImpulse` client scores
/// like a kill by that client (`script:base/server/game.cs:963 "else if (isObject(%impulseClient) &&
/// %impulseClient != %this)"`, `script:base/server/player.cs:1533`); pushing a teammate costs 2.
fn score_table_pusher_gets_the_credit() {
    let mut sim = Sim::new(&[1, 2, 1, 2], [1, 2]);
    let victim_bot = bot_of(&sim, 1);

    crate::access::bot_mut(&mut sim.state, victim_bot)
        .unwrap()
        .last_impulse_client = Some(0);
    kill(&mut sim, 1, None, DamageKind::Environment, 100);
    assert_eq!(score_of(&sim, 0), (2, 1));
    assert_eq!(score_of(&sim, 1), (-1, 0));
    let teammate_bot = bot_of(&sim, 2);

    crate::access::bot_mut(&mut sim.state, teammate_bot)
        .unwrap()
        .last_impulse_client = Some(0);
    kill(&mut sim, 2, None, DamageKind::Environment, 200);
    assert_eq!(
        score_of(&sim, 0),
        (0, 1),
        "pushing a teammate into the water costs 2"
    );
    assert_eq!(score_of(&sim, 2), (0, 0));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/game.cs:950 "if (isObject(%dmgClient) && %dmgClient != %this)"`: a killer that has left
/// the match is no object any more, so the death counts as a self-kill; a bot that is already dead takes no
/// damage and scores nothing twice (`script:base/server/player.cs:1238`).
fn a_departed_killer_is_not_credited_and_the_dead_take_no_damage() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    crate::access::client_mut(&mut sim.state, 0)
        .unwrap()
        .connected = false;
    kill(&mut sim, 1, Some(0), DamageKind::Direct, 100);
    assert_eq!(score_of(&sim, 1), (-2, 0));
    assert_eq!(score_of(&sim, 0), (0, 0));
    kill(&mut sim, 1, Some(0), DamageKind::Direct, 200);
    assert_eq!(score_of(&sim, 1), (-2, 0), "a dead bot is ignored");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The armour step: `× STMod` of the source (`script:base/server/player.cs:1249`), `÷ HTMod` of the target
/// (`:1253`), with `STMod = ST / 100` of the player's own attribute (`script:base/server/clientConnection.cs:194`; no bot term, `docs/specs/game/player-attributes.md#budget`),
/// recorded as the last hit (`:1272`) and clamped at `maxDamage` 100 (`player.cs:601`).
fn armour_step_scales_by_st_and_ht() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    crate::access::client_mut(&mut sim.state, 0)
        .unwrap()
        .base_attributes
        .st = 100;
    crate::access::client_mut(&mut sim.state, 1)
        .unwrap()
        .base_attributes
        .ht = 100;
    let target = bot_of(&sim, 1);
    let other = bot_of(&sim, 0);

    // 10 x 100 / 100 / (100 / 100) = 10.
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            100,
            target,
            Some(0),
            10.0,
            "SingleCannonProjectile",
            DamageKind::Direct,
        )
        .unwrap();
    });
    let hit = bot(&sim.state, target).unwrap();

    assert!((hit.damage - 10.0).abs() < 1e-5);
    assert!((hit.last_damage.as_ref().unwrap().amount - 10.0).abs() < 1e-5);
    // A hit of 1000 clamps at the bot's `maxDamage` of 100 and kills.
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            200,
            target,
            Some(0),
            1000.0,
            "SingleCannonProjectile",
            DamageKind::Radius,
        )
        .unwrap();
    });
    let dead = bot(&sim.state, target).unwrap();

    assert_eq!(dead.life, Life::Dead);
    assert!((dead.damage - 100.0).abs() < 1e-5);
    // An amount of 0 or less is ignored (`player.cs:1238 "%damage <= 0.0"`).
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            300,
            other,
            Some(1),
            0.0,
            "x",
            DamageKind::Direct,
        )
        .unwrap();
    });
    assert!(bot(&sim.state, other).unwrap().last_damage.is_none());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Score and round limits for `N = 1..10` clients against the cited formulas
/// (`script:base/server/game.cs:471`..`:479`, `:486 "%avgTurnDelay = (4000.0 + $Game::TurnEndDelay) * 0.8"`,
/// `:487 "%avgTurnDelay += $Game::TurnTime * 0.9"`, `:488 "%avgTurnDelay += $Game::TurnStartDelay +
/// $Game::TurnEndDelay"`, `:491 "mFloor(21.0 * 60.0 / (%avgTurnDelay * $Game::InitialNumClients))"`), for each
/// of the three turn clocks, through `start_match`.
fn limits_for_one_to_ten_clients_equal_the_cited_formulas() {
    for turn_time in [15_000_u32, 18_000, 21_000] {
        for n in 1..=10_usize {
            // Independent restatement of the script, in doubles, with its literals.
            let mut average = (4000.0 + 2000.0) * 0.8;

            average += f64::from(turn_time) * 0.9;
            average += 2000.0 + 2000.0;
            average /= 1000.0;
            let expected_rounds =
                (21.0 * 60.0 / (average * f64::from(u32::try_from(n).unwrap()))).floor();
            let teams: Vec<u8> = (0..n)
                .map(|index| if index % 2 == 0 { 1 } else { 2 })
                .collect();
            let mut config = config([u32::try_from(n).unwrap(), 9]);

            config.settings.turn_time_ms = turn_time;
            let content = content();
            let world = MissionAreaWorld::new(content.maps["world_1"].mission_area);
            let (state, _) = start_match(&content, &world, &config, &setups(&teams)).unwrap();

            assert_eq!(state.limits.initial_num_clients, u8::try_from(n).unwrap());
            assert_eq!(state.limits.score_limit, SCORE_LIMITS[n - 1], "N = {n}");
            assert_eq!(
                f64::from(state.limits.round_limit),
                expected_rounds,
                "N = {n}, T = {turn_time}"
            );
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Worked values of `research/game-rules.md`, "Limits": `N = 2` gives 28, 25 and 22 rounds at 15, 18 and 21 s,
/// and `N = 1` at 15 s gives 56; any other client count falls back to a score limit of 3
/// (`script:base/server/game.cs:483 "$Game::ScoreLimit = 3"`).
fn limits_worked_values_and_the_fallback() {
    let content = content();

    assert_eq!(
        [15_000, 18_000, 21_000].map(|turn_time| round_limit(&content, turn_time, 2)),
        [28, 25, 22]
    );
    assert_eq!(round_limit(&content, 15_000, 1), 56);
    assert_eq!(score_limit(&content.ruleset.limits, 0), 3);
    assert_eq!(score_limit(&content.ruleset.limits, 11), 3);
}

/// A running two-client match with a hand-set scoreboard.
fn scored(scores: [i32; 2], kills: [u32; 2]) -> Sim {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    for (id, (score, kills)) in [(0_u8, (scores[0], kills[0])), (1, (scores[1], kills[1]))] {
        let client = crate::access::client_mut(&mut sim.state, id).unwrap();

        client.score = score;
        client.kills = kills;
    }
    sim
}

/// The verdict of a hand-set scoreboard (`None` while the match goes on).
fn verdict_of(sim: &mut Sim) -> Option<u8> {
    verdict(&mut sim.state)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Verdict, score limit: a team at `ScoreLimit` (3) wins, a team below does not
/// (`script:base/server/game.cs:1258 "%teamscore[\"1\"] >= $Game::ScoreLimit || %teamscore[\"2\"] >=
/// $Game::ScoreLimit"`, winner at `:1290`).
fn verdict_ends_at_the_score_limit() {
    assert_eq!(verdict_of(&mut scored([2, 0], [1, 0])), None);
    assert_eq!(verdict_of(&mut scored([3, 0], [1, 0])), Some(1));
    assert_eq!(verdict_of(&mut scored([-1, 3], [0, 1])), Some(2));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Verdict, score gap: a lead above the score limit ends the match even below it
/// (`script:base/server/game.cs:1261 "mAbs(%teamscore[\"1\"] - %teamscore[\"2\"]) > $Game::ScoreLimit"`): `2`
/// to `-2` is a gap of 4 over a limit of 3; a gap of exactly 3 does not end it.
fn verdict_ends_when_the_gap_exceeds_the_score_limit() {
    assert_eq!(verdict_of(&mut scored([2, -2], [1, 0])), Some(1));
    assert_eq!(verdict_of(&mut scored([2, -1], [1, 0])), None);
    assert_eq!(verdict_of(&mut scored([-2, 2], [0, 1])), Some(2));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Verdict, round limit: the round counter must *exceed* the limit
/// (`script:base/server/game.cs:1255 "$Game::RoundNum > $Game::RoundLimit"`).
fn verdict_ends_when_the_round_counter_exceeds_the_limit() {
    let mut sim = scored([1, 0], [0, 0]);
    let limit = sim.state.limits.round_limit;

    assert_eq!(limit, 28);
    sim.state.turn.round_num = limit;
    assert_eq!(verdict_of(&mut sim), None);
    sim.state.turn.round_num = limit + 1;
    assert_eq!(verdict_of(&mut sim), Some(1), "the leading team wins");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Verdict, empty team: with more than one client at the start, a team without clients ends the match
/// (`script:base/server/game.cs:1264 "if ($Game::InitialNumClients > 1.0)"`, `:1266 "%teamsize[\"1\"] == 0.0
/// || %teamsize[\"2\"] == 0.0"`); a dropped client's score still counts (`:1239`).
fn verdict_ends_when_a_team_has_no_clients_left() {
    let mut sim = scored([2, 0], [1, 0]);

    sim.state.playing_order.retain(|id| *id != 1);
    crate::access::client_mut(&mut sim.state, 1)
        .unwrap()
        .connected = false;
    assert_eq!(verdict_of(&mut sim), Some(1));
    // The dropped client's -1 and the other team's +2: team 2 has no players, team 1 wins on score.
    let mut sim = scored([0, 2], [0, 1]);

    sim.state.playing_order.retain(|id| *id != 1);
    assert_eq!(
        verdict_of(&mut sim),
        Some(2),
        "the dropped client's score still counts for its team"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Verdict, one client: the multi-client conditions are replaced, so even a score above the limit and a
/// round counter past the limit do not end the match while the client has a bot
/// (`script:base/server/game.cs:1271 "} else if (%total == 0.0)"`, then the forced "not finished"); it ends
/// only when the client has no bots.
fn verdict_with_one_client_ends_only_without_bots() {
    let mut sim = Sim::new(&[1], [1, 2]);

    sim.state.clients[0].score = 50;
    sim.state.turn.round_num = 500;
    assert_eq!(verdict_of(&mut sim), None);
    sim.state.clients[0].bots.clear();
    assert_eq!(verdict_of(&mut sim), Some(1));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Winner ties: more team kills, then the larger team, then a coin flip
/// (`script:base/server/game.cs:1277`..`:1290`); the coin is the seeded `verdict` stream, and both teams
/// can win it.
fn verdict_tie_break_chain() {
    // Equal score (3 each is impossible as both would end; use the round limit to force the verdict).
    let force = |sim: &mut Sim| sim.state.turn.round_num = sim.state.limits.round_limit + 1;
    let mut by_kills = scored([1, 1], [1, 0]);

    force(&mut by_kills);
    assert_eq!(verdict_of(&mut by_kills), Some(1));
    let mut by_kills = scored([1, 1], [0, 2]);

    force(&mut by_kills);
    assert_eq!(verdict_of(&mut by_kills), Some(2));
    let mut by_size = Sim::new(&[1, 1, 2], [1, 2]);

    force(&mut by_size);
    assert_eq!(
        verdict_of(&mut by_size),
        Some(1),
        "equal score and kills: the larger team"
    );
    let mut winners = std::collections::BTreeSet::new();

    for seed in 0..40_u32 {
        let mut coin = Sim::new(&[1, 2], [seed, 5]);

        force(&mut coin);
        let _new = winners.insert(verdict_of(&mut coin).unwrap());
        assert_eq!(
            coin.state.rng.verdict, 1,
            "one draw from the `verdict` stream"
        );
    }
    assert_eq!(winners.into_iter().collect::<Vec<_>>(), vec![1, 2]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A verdict stops the clock, sets `RunStage = 2`, arms `endMission` after `EndDelay` (10 s) and reports the
/// winner (`script:base/server/game.cs:1303 "cancelClock()"`, `:1304 "schedule($Game::EndDelay, \"0\",
/// \"endMission\")"`, `:1311 "$Game::RunStage = 2"`); `endMission` then returns every client to the lobby
/// with score and kills reset (`script:base/server/missionLoad.cs:116 "startServerGameLobby()"`,
/// `script:base/server/gamelobby.cs:57 "%client.score = \"0\""`); `nextTurn` is ignored in the meantime
/// (`game.cs:199 "if ($Game::RunStage != 1.0)"`).
fn the_verdict_ends_the_match_ten_seconds_later() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(10_000);
    // Client 0 is one point short; a kill at 10 000 ms reaches the limit of 3.
    crate::access::client_mut(&mut sim.state, 0).unwrap().score = 1;
    kill(&mut sim, 1, Some(0), DamageKind::Direct, 10_016);
    assert_eq!(sim.state.run_stage, RunStage::Over);
    assert_eq!(sim.state.winner_team, Some(1));
    assert_eq!(sim.state.turn.phase, TurnPhase::Over);
    assert_eq!(sim.state.schedules.end_mission, Some(10_016 + 10_000));
    assert_eq!(sim.state.schedules.end_turn, None, "the clock is cancelled");
    let over = sim.game(|event| match event {
        GameEvent::GameOver { winner_team } => Some(*winner_team),
        _ => None,
    });

    assert_eq!(over.len(), 1);
    assert_eq!(over[0].1, 1);
    sim.run_to_tick(625);
    assert_eq!(
        sim.state.run_stage,
        RunStage::Over,
        "tick 625 is 20 000 ms, before the deadline of 20 016"
    );
    sim.run_to(20_100);
    let ended: Vec<_> = sim
        .log
        .iter()
        .filter(|event| event.kind == TickEventKind::MissionEnded)
        .collect();

    assert_eq!(ended.len(), 1);
    assert_at(ended[0], 20_016);
    assert_eq!(sim.state.run_stage, RunStage::Running);
    assert_eq!(sim.state.bots.len(), 2);
    assert!(
        sim.state
            .clients
            .iter()
            .all(|c| c.score == 0 && c.kills == 0 && c.bots.len() == 1 && !c.ready)
    );
    assert!(
        sim.state
            .bots
            .iter()
            .all(|bot| bot.damage == 0.0 && bot.life == Life::Alive)
    );
    assert_eq!(sim.state.turn.phase, TurnPhase::Pending);
    assert_eq!(sim.state.turn.turn_num, 0);
    assert_eq!(sim.state.turn.round_num, 0);
    assert_eq!(sim.state.schedules.next_turn, Some(24_016));
    assert_eq!(
        sim.entered(TurnPhase::Starting).len(),
        1,
        "no turn started after the verdict"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A new mission creates and equips new players (`game.cs:517`, `:675`–`:685`), while the lobby clears scores
/// and kills (`gamelobby.cs:50`–`:59`). The MVP starts that mission on the same map without a lobby.
fn the_next_mission_restores_players_and_equipment_on_the_same_map() {
    let mut sim = Sim::new(&[1, 2], [19, 20]);
    let original: Vec<_> = sim
        .state
        .bots
        .iter()
        .map(|bot| (bot.client_id, bot.id, bot.inventory.clone()))
        .collect();
    for bot in &mut sim.state.bots {
        bot.damage = 75.0;
        bot.life = Life::Dead;
        bot.velocity = [1.0, 2.0, 3.0];
        bot.last_impulse_client = Some(1);
        for item in &mut bot.inventory {
            item.count = 0;
        }
    }
    for client in &mut sim.state.clients {
        client.score = 9;
        client.kills = 4;
    }
    sim.act(|state, ctx| crate::turn::end_mission(state, ctx, 0).unwrap());
    assert_eq!(sim.state.map_id, "world_1");
    for (client_id, old_id, inventory) in original {
        let owner = client(&sim.state, client_id).unwrap();
        let bot = bot(&sim.state, owner.bots[0]).unwrap();
        assert_ne!(bot.id, old_id);
        assert_eq!(
            (bot.life, bot.damage, bot.velocity),
            (Life::Alive, 0.0, [0.0; 3])
        );
        assert_eq!(bot.inventory, inventory);
        assert_eq!(bot.last_impulse_client, None);
        assert_eq!((owner.score, owner.kills), (0, 0));
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Reusing the parked-player list after decoding preserves its capacity when a new mission creates a bot.
fn restart_reuses_the_parked_list_after_a_rollback_state_is_decoded() {
    let mut sim = Sim::new(&[1, 2], [23, 24]);
    let id = sim.state.clients[0].bots.pop().unwrap();
    sim.state.clients[0].parked_bots.push(id);
    let encoded = serde_json::to_vec(&sim.state).unwrap();
    sim.state = serde_json::from_slice(&encoded).unwrap();
    assert_eq!(sim.state.clients[0].bots.capacity(), 0);
    let parked_capacity = sim.state.clients[0].parked_bots.capacity();
    sim.act(|state, ctx| crate::turn::end_mission(state, ctx, 0).unwrap());
    assert_eq!(sim.state.clients[0].bots.capacity(), parked_capacity);
    assert_eq!(sim.state.clients[0].bots.len(), 1);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `endTurn` kills any bot of the active client outside the mission area for 9999 damage of type
/// `MissionArea` (`script:base/server/game.cs:332 "!%player.isInMissionArea()"`, `:333
/// "%player.Damage(\"0\", \"0 0 -1\", \"9999\", \"MissionArea\")"`): no source, so the death is a self-kill
/// worth `-2` (`:979`). `HYPOTHESIS` (T-048): the area is the XY rectangle of `Area`.
fn out_of_area_bot_dies_at_the_end_of_the_turn() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(10_000);
    let client = sim.turn_client();
    let bot_id = bot_of(&sim, client);

    crate::access::bot_mut(&mut sim.state, bot_id)
        .unwrap()
        .position = [500.0, 0.0, 70.0];
    sim.run_to(21_100);
    let hit = bot(&sim.state, bot_id).unwrap();

    assert_eq!(hit.life, Life::Dead);
    assert_eq!(hit.last_damage.as_ref().unwrap().damage_type, "MissionArea");
    assert_eq!(hit.last_damage.as_ref().unwrap().source_client, None);
    assert_eq!(score_of(&sim, client), (-2, 0));
    let killed = sim.game(|event| matches!(event, GameEvent::Killed { .. }).then_some(()));

    assert_at(killed[0].0, 21_000);
    // Dead 1 s later is `Destroyed`, and 5 s later removed from its client (`player.cs:1361`, `:1376`).
    sim.run_to(22_100);
    assert_eq!(bot(&sim.state, bot_id).unwrap().life, Life::Destroyed);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A quirk of the original, ported as written: `endTurn` kills the out-of-area bot (which can end the match)
/// *before* `processStageEnd()` runs `cancelClock()`, which cancels `$Game::MiscSchedule`, and that variable
/// holds the `endMission` that the verdict just armed (`script:base/server/game.cs:1304`, `:354
/// "cancelClock()"`, `:376`..`:380`). `endTurn` then arms `nextTurn`, which returns at once because the stage
/// is `Over` (`:199`): the match never returns to the lobby. Reached when the suicide's `-2` opens a score
/// gap above the limit.
fn a_verdict_inside_end_turn_loses_its_end_mission() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(10_000);
    let client = sim.turn_client();
    let other = sim
        .state
        .playing_order
        .iter()
        .copied()
        .find(|id| *id != client)
        .unwrap();

    crate::access::client_mut(&mut sim.state, other)
        .unwrap()
        .score = 2;
    let bot_id = bot_of(&sim, client);

    crate::access::bot_mut(&mut sim.state, bot_id)
        .unwrap()
        .position = [500.0, 0.0, 70.0];
    sim.run_to(21_100);
    assert_eq!(
        sim.state.run_stage,
        RunStage::Over,
        "0 - 2 = -2 against 2 is a gap of 4"
    );
    assert_eq!(
        sim.state.schedules.end_mission, None,
        "cancelClock() cancelled endMission"
    );
    sim.run_to(120_000);
    assert_eq!(sim.state.run_stage, RunStage::Over);
    assert!(
        sim.log
            .iter()
            .all(|event| event.kind != TickEventKind::MissionEnded)
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Death timers: dead at once, `Destroyed` after 1 s, removed from its client and parked after 5 s
/// (`script:base/server/player.cs:1361 "%obj.schedule(\"1000\", \"setDamageState\", \"Destroyed\")"`, `:1376
/// "%this.schedule(\"5000\", \"onRemove\", %obj)"`, `script:base/server/game.cs:8 "$Game::RespawnMode =
/// \"Hide\""`, `:762`..`:763`). The victim is not the client whose turn it is, so nothing respawns it yet.
fn death_timers_destroy_then_park_the_bot() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(320);
    let victim = sim.state.playing_order[1];
    let killer = sim.state.playing_order[0];
    let bot_id = bot_of(&sim, victim);

    kill(&mut sim, victim, Some(killer), DamageKind::Direct, 320);
    assert_eq!(bot(&sim.state, bot_id).unwrap().life, Life::Dead);
    sim.run_to_tick(41);
    assert_eq!(
        bot(&sim.state, bot_id).unwrap().life,
        Life::Dead,
        "tick 41 is 1 312 ms, before 1 320"
    );
    sim.run_to(1400);
    assert_eq!(bot(&sim.state, bot_id).unwrap().life, Life::Destroyed);
    sim.run_to_tick(166);
    assert_eq!(
        client(&sim.state, victim).unwrap().bots,
        vec![bot_id],
        "tick 166 is 5 312 ms, before 5 320"
    );
    sim.run_to(5400);
    assert_eq!(client(&sim.state, victim).unwrap().bots, Vec::<u32>::new());
    assert_eq!(
        client(&sim.state, victim).unwrap().parked_bots,
        vec![bot_id]
    );
    assert_eq!(bot(&sim.state, bot_id).unwrap().life, Life::Parked);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-183: the scheduled `setDamageState("Destroyed")` (`script:base/server/player.cs:1361`, 1000 ms after the death) makes
/// the client's `ShapeBase::blowUp` (`bin:0x4cf040`): one `Destroyed` event at the centre of the bot's object box
/// (`mObjBox.getCenter() + getPosition()`, so half the datablock's `boundingBox` height above its position), exactly
/// on the destroy tick, never at the death and never again at the removal 5 s later.
fn a_destroyed_bot_reports_its_explosion_once_at_its_box_centre() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(320);
    let victim = sim.state.playing_order[1];
    let bot_id = bot_of(&sim, victim);

    kill(&mut sim, victim, None, DamageKind::Direct, 320);
    let death_ms = sim.state.tick * 32;
    let at = bot(&sim.state, bot_id).unwrap().position;
    let height = sim.content.bots["Bot01Shape"].armor.bounding_box[2];

    assert!(
        sim.game(|event| matches!(event, GameEvent::Destroyed { .. }).then_some(()))
            .is_empty(),
        "nothing at the death"
    );
    sim.run_to(5400);
    let destroyed = sim.game(|event| match event {
        GameEvent::Destroyed {
            bot_id: id,
            position,
        } if *id == bot_id => Some(*position),
        _ => None,
    });

    assert_eq!(destroyed.len(), 1, "once, not again at the removal");
    assert_eq!(destroyed[0].1, [at[0], at[1], at[2] + height * 0.5]);
    let destroyed_ms = destroyed[0].0.tick * 32;

    assert!(
        (death_ms + 1000..death_ms + 1000 + 64).contains(&destroyed_ms),
        "on the tick the 1000 ms schedule falls due, got {destroyed_ms} for a death at {death_ms}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Respawn at the start of the client's own next turn: `numPlayers < PlayersPerClient` adds a bot
/// (`script:base/server/game.cs:217 "$Game::TurnClient.numPlayers < $Game::PlayersPerClient"`), which reuses
/// the parked bot, resets it and fades it in over 500 ms (`:669 "%player.reset()"`, `:670
/// "%player.startFade(\"500\", \"100\", \"0\")"`).
fn a_parked_bot_respawns_at_the_start_of_its_clients_turn() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(320);
    let victim = sim.state.playing_order[1];
    let killer = sim.state.playing_order[0];
    let bot_id = bot_of(&sim, victim);

    kill(&mut sim, victim, Some(killer), DamageKind::Direct, 320);
    // Turn 1 is the killer's (4000 ms), turn 2 the victim's: `nextTurn` at 4000 + 19 000.
    sim.run_to(23_000);
    let spawned = sim.game(|event| match event {
        GameEvent::Spawned { bot_id, .. } => Some(*bot_id),
        _ => None,
    });
    let respawn: Vec<_> = spawned
        .iter()
        .filter(|(event, _)| event.at_ms > 0)
        .collect();

    assert_eq!(respawn.len(), 1);
    assert_at(respawn[0].0, 23_000);
    assert_eq!(respawn[0].1, bot_id, "the parked bot is reused");
    let revived = bot(&sim.state, bot_id).unwrap();

    assert_eq!((revived.life, revived.damage), (Life::Alive, 0.0));
    assert_eq!(revived.fade_until_ms, Some(23_500));
    // `Player::reset` clears only the damage level and state (`bin:0x4a2ec0`, T-038): the last-hit record
    // and the velocity survive it.
    assert!(revived.last_damage.is_some());
    assert_eq!(client(&sim.state, victim).unwrap().bots, vec![bot_id]);
    assert_eq!(client(&sim.state, victim).unwrap().parked_bots.len(), 0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Respawn at once: when a client's last bot is removed during its own turn, a bot is added immediately
/// (`script:base/server/game.cs:774 "if (!%this.tabPlayers() && $Game::TurnClient == %this)"`, `:778
/// "%this.addPlayer()"`). The first turn (4000 ms) is the first client's; its bot dies at 320 ms and is
/// removed 5000 ms later, in the middle of that turn.
fn the_last_bot_removed_during_its_own_turn_respawns_at_once() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(320);
    let first = sim.state.playing_order[0];
    let other = sim.state.playing_order[1];
    let bot_id = bot_of(&sim, first);

    // The first client's own bot is killed by the other client.
    kill(&mut sim, first, Some(other), DamageKind::Direct, 320);
    sim.run_to(5300);
    assert_eq!(sim.turn_client(), first);
    assert_eq!(bot(&sim.state, bot_id).unwrap().life, Life::Destroyed);
    assert_eq!(sim.state.turn.phase, TurnPhase::Starting);
    sim.run_to(5400);
    let spawned = sim.game(|event| match event {
        GameEvent::Spawned { bot_id, .. } => Some(*bot_id),
        _ => None,
    });
    let respawn: Vec<_> = spawned
        .iter()
        .filter(|(event, _)| event.at_ms > 0)
        .collect();

    assert_eq!(respawn.len(), 1);
    assert_at(respawn[0].0, 5320);
    assert_eq!(bot(&sim.state, bot_id).unwrap().life, Life::Alive);
    assert_eq!(client(&sim.state, first).unwrap().bots, vec![bot_id]);
}

/// Compile-time use of the state type, so the helpers above stay generic over it.
const fn _state_is_the_rollback_state(_: &MatchState) {}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A client leaving: its bots go, it is dropped from `PlayingClients` but its score still counts for its team
/// (`script:base/server/game.cs:816 "DroppedClients.add(%dropClient)"`, `:818`, `:1239`), and the empty team
/// ends the match (`:1266`): with 2 points on the departed team 2 the verdict goes to team 2.
fn a_client_leaving_empties_its_team_and_ends_the_match() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(10_000);
    crate::access::client_mut(&mut sim.state, 1).unwrap().score = 2;
    sim.act(|state, ctx| leave_client(state, ctx, 10_016, 1).unwrap());
    assert_eq!(sim.state.run_stage, RunStage::Over);
    assert_eq!(sim.state.winner_team, Some(2));
    assert_eq!(sim.state.playing_order, vec![0]);
    assert!(!client(&sim.state, 1).unwrap().connected);
    assert!(sim.state.bots.iter().all(|bot| bot.client_id == 0));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The client that holds the turn leaves: `nextTurn()` passes it on first
/// (`script:base/server/game.cs:804 "if ($Game::TurnClient == %this)"`), and the ring stays consistent.
fn the_client_holding_the_turn_can_leave() {
    let mut sim = Sim::new(&[1, 2, 1, 2], [1, 2]);

    sim.run_to(10_000);
    let leaver = sim.turn_client();
    let order = sim.state.playing_order.clone();
    let index = order.iter().position(|id| *id == leaver).unwrap();
    let successor = order[(index + 1) % 4];

    sim.act(|state, ctx| leave_client(state, ctx, 10_016, leaver).unwrap());
    assert_eq!(sim.state.run_stage, RunStage::Running);
    assert_eq!(sim.state.playing_order.len(), 3);
    assert_eq!(sim.turn_client(), successor);
    assert_eq!(sim.state.turn.phase, TurnPhase::Starting);
    sim.run_to(40_000);
    assert!(sim.state.turn.turn_num >= 3);
}

/// The four modifiers read only the client's own allocation: two clients with different bots and the same attributes
/// get identical `STMod`, `DXMod`, `IQMod` and `HTMod`, and changing a bot definition's content attributes changes
/// nothing.
// spec: docs/specs/game/player-attributes.md#validation
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn modifiers_read_only_the_clients_own_attributes() {
    let mut pack = content();
    let mut other_bot = pack.bots["Bot01Shape"].clone();

    other_bot.attributes = botzin_game_schema::common::Attributes {
        st: 1,
        dx: 2,
        iq: 3,
        ht: 4,
    };
    let _ = pack.bots.insert("OtherBot".to_owned(), other_bot);
    let mut clients = setups(&[1, 2]);

    clients[1].bot_def = "OtherBot".to_owned();
    for client in &mut clients {
        client.base_attributes = botzin_game_schema::common::Attributes {
            st: 120,
            dx: 90,
            iq: 110,
            ht: 80,
        };
    }
    let map = &pack.maps["world_1"];
    let world = MissionAreaWorld::new(map.mission_area);
    let (state, _) = start_match(&pack, &world, &config([1, 2]), &clients).unwrap();
    let read = |pack: &botzin_game_schema::content::ContentPack, id: u8| {
        [
            crate::damage::modifier(pack, &state, id, |a| a.st),
            crate::damage::speed_modifier(pack, &state, id),
            crate::aim::max_trajectory(pack, &state, id),
            crate::damage::modifier(pack, &state, id, |a| a.ht),
        ]
    };
    // Room 1's base trajectory is 1, so the IQ bonus is capped at 1.
    let expect = [1.2, 0.9, 1.0, 0.8];
    let close = |got: [f64; 4]| got.iter().zip(expect).all(|(a, b)| (a - b).abs() < 1e-9);

    assert_eq!(read(&pack, 0), read(&pack, 1));
    assert!(close(read(&pack, 0)));
    pack.bots.get_mut("Bot01Shape").unwrap().attributes.st = 200;
    assert!(close(read(&pack, 0)));
}
