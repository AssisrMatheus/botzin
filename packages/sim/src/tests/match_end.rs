//! T-123: the golden match, driven from scripted inputs through the verdict and the end delay with the
//! production stepper, checked against `docs/research/match-flow.md` (no browser, no wall clock).

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{Life, MatchState, RunStage, TurnPhase};

use super::harness::{Sim, TICK_MS};
use crate::access::{bot, turn_client_id};
use crate::events::{TickEvent, TickEventKind};
use crate::flight::BallisticFlight;
use crate::hash::state_hash;
use crate::score::team_totals;
use crate::tests::tick_with_compat as tick_with;

/// What a scripted run saw around the verdict.
struct Run {
    /// Every event, in order.
    events: Vec<TickEvent>,
    /// The state hash after every tick.
    hashes: Vec<u64>,
    /// The state the tick before the `GameOver` event.
    before_over: MatchState,
    /// The tick of the `GameOver` event.
    over_tick: u32,
    /// The state at the end of the run.
    last: MatchState,
}

/// The inputs of the next tick: the client with the turn holds the trigger for 12 ticks from the second
/// tick of its turn. Deterministic and a function of the state only.
fn scripted(state: &MatchState, active_since: Option<u32>) -> TickInputs {
    let tick = state.tick + 1;
    let firing = match (state.turn.phase, active_since, turn_client_id(state)) {
        (TurnPhase::Active, Some(since), Some(id)) if (since + 2..since + 14).contains(&tick) => {
            Some(id)
        }
        _ => None,
    };

    TickInputs {
        tick,
        inputs: state
            .clients
            .iter()
            .map(|client| ClientInput {
                client_id: client.id,
                axes: [0.0; 3],
                yaw: 0.0,
                pitch: 0.0,
                fire: firing == Some(client.id),
                jump: false,
                first_person: false,
                free_look: false,
                equip_slot: None,
            })
            .collect(),
    }
}

/// Plays the golden match until `ticks_after_over` ticks past the `GameOver` event.
fn play(seed: [u32; 2], ticks_after_over: u32) -> Run {
    let mut sim = Sim::new(&[1, 2], seed);
    let mut events = std::mem::take(&mut sim.log);
    let mut hashes = Vec::new();
    let mut active_since = None;
    let mut previous = sim.state.clone();
    let mut over: Option<(u32, MatchState)> = None;

    while over
        .as_ref()
        .is_none_or(|(tick, _)| sim.state.tick < tick + ticks_after_over)
    {
        assert!(sim.state.tick < 200_000, "no verdict within 200 000 ticks");
        let inputs = scripted(&sim.state, active_since);
        let reported = tick_with(
            &sim.content,
            &mut sim.state,
            &inputs,
            &sim.world,
            &BallisticFlight,
        )
        .unwrap();

        for event in &reported {
            match &event.kind {
                TickEventKind::Phase {
                    to: TurnPhase::Active,
                    ..
                } => active_since = Some(event.tick),
                TickEventKind::Game(GameEvent::GameOver { .. }) if over.is_none() => {
                    over = Some((event.tick, previous.clone()));
                }
                _ => {}
            }
        }
        events.extend(reported);
        hashes.push(state_hash(&sim.state));
        previous = sim.state.clone();
    }
    let (over_tick, before_over) = over.unwrap();

    Run {
        events,
        hashes,
        before_over,
        over_tick,
        last: sim.state,
    }
}

#[test]
/// Step 5 of the MVP, from the code (`docs/research/match-flow.md`): the verdict follows `score.rs` `verdict`
/// (`script:base/server/game.cs:1255`-`:1290`, `checkGameState`), arms `endMission` after the 10 s end delay
/// (`game.cs:1304`), which clears scores and kills (`gamelobby.cs:57`; MVP: a new game on the same map,
/// `game.cs:405`-`:517`, `:675`-`:685`) and gives both bots full health.
fn step_5_the_match_ends_clears_scores_and_restarts_on_the_same_map() {
    let seed = [1, 2];
    let delay_ticks = 10_000_u32.div_ceil(TICK_MS);
    let run = play(seed, delay_ticks + 40);
    let overs: Vec<_> = run
        .events
        .iter()
        .filter_map(|event| match &event.kind {
            TickEventKind::Game(GameEvent::GameOver { winner_team }) => {
                Some((event.tick, *winner_team))
            }
            _ => None,
        })
        .collect();

    assert_eq!(overs.len(), 1, "exactly one verdict");
    assert_eq!(overs[0].0, run.over_tick);
    // The winner is the team `verdict` names for the scores the tick before (higher score, then kills,
    // then size; a tie of all three is a coin flip from the `verdict` stream and only needs to be 1 or 2).
    let totals = team_totals(&run.before_over);
    let [s1, s2] = totals.score;
    let want = if s1 != s2 {
        Some(if s1 > s2 { 1 } else { 2 })
    } else if totals.kills[0] != totals.kills[1] {
        Some(if totals.kills[0] > totals.kills[1] {
            1
        } else {
            2
        })
    } else if totals.size[0] != totals.size[1] {
        Some(if totals.size[0] > totals.size[1] {
            1
        } else {
            2
        })
    } else {
        None
    };

    // The cause is one `checkGameState` condition (`game.cs:1255`-`:1266`); the turn that ended the round may
    // have incremented the counter on the verdict tick itself, hence the `+ 1`.
    let limits = &run.before_over.limits;
    let cause = run.before_over.turn.round_num + 1 > limits.round_limit
        || s1 >= limits.score_limit
        || s2 >= limits.score_limit
        || s1.abs_diff(s2) > limits.score_limit.unsigned_abs()
        || totals.size.contains(&0);

    assert!(cause, "a verdict condition holds: {totals:?} {limits:?}");
    match want {
        Some(team) => assert_eq!(overs[0].1, team, "winner per score.rs verdict, {totals:?}"),
        None => assert!([1, 2].contains(&overs[0].1)),
    }
    // The end delay: endMission runs once, 10 000 ms after the verdict, and nothing starts a turn before.
    let ended: Vec<_> = run
        .events
        .iter()
        .filter(|event| event.kind == TickEventKind::MissionEnded)
        .collect();

    assert_eq!(ended.len(), 1, "one endMission");
    assert_eq!(
        ended[0].at_ms,
        run.events
            .iter()
            .find(|e| e.tick == run.over_tick
                && matches!(e.kind, TickEventKind::Game(GameEvent::GameOver { .. })))
            .unwrap()
            .at_ms
            + 10_000
    );
    // After the delay: scores and kills cleared, same map, a running new game, both bots alive and healthy.
    let last = &run.last;

    assert_eq!(last.map_id, "world_1");
    assert_eq!(last.run_stage, RunStage::Running);
    assert_eq!(last.winner_team, None);
    assert_eq!((last.turn.turn_num, last.turn.round_num), (0, 0));
    assert_eq!(last.bots.len(), 2);
    assert!(
        last.clients
            .iter()
            .all(|c| c.score == 0 && c.kills == 0 && !c.ready && c.bots.len() == 1)
    );
    for client in &last.clients {
        let bot = bot(last, client.bots[0]).unwrap();

        assert_eq!((bot.life, bot.damage), (Life::Alive, 0.0));
    }
}

#[test]
/// INV-DATA-001: the scripted run is a function of the seed and the script, so two runs give the same hash
/// after every tick.
fn the_scripted_match_end_hash_is_stable_across_two_runs() {
    let first = play([1, 2], 400);
    let second = play([1, 2], 400);

    assert_eq!(first.hashes, second.hashes);
    assert_eq!(first.over_tick, second.over_tick);
}
