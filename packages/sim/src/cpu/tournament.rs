//! The T-521 oracle's headless tournament: whole CPU-only matches on the test ground, over a fixed seed set, between
//! two difficulties, with each difficulty on each team (spec "Difficulties"; ADR 0061).

use botzin_game_schema::state::{CpuDifficulty, MatchState, RunStage};

use super::tests::{GROUND_Z, Ground, Match, Seat, content, setups};
use crate::setup::{MatchConfig, start_match};
use crate::tick::TickBuffers;
use crate::world::FlatWorld;

/// What one match gave.
#[derive(Clone, Debug, Default)]
pub(super) struct Outcome {
    /// The winning team (`None`: a draw).
    pub(super) winner: Option<u8>,
    /// The tick of the verdict.
    pub(super) ticks: u32,
    /// Shots fired per team (index team - 1).
    pub(super) shots: [u32; 2],
    /// Courses committed per goal kind, per team.
    pub(super) goals: [[u32; 9]; 2],
    /// Team scores.
    pub(super) scores: [i32; 2],
    /// The match reached its verdict.
    pub(super) over: bool,
}

/// A match of `seats` with `seed` and a turn of `turn_ms`.
pub(super) fn game(seats: &[Seat], seed: [u32; 2], turn_ms: u32) -> Match {
    game_with(seats, seed, |config| config.settings.turn_time_ms = turn_ms)
}

/// A match of `seats` with `seed` whose lobby `adjust` changes.
pub(super) fn game_with(
    seats: &[Seat],
    seed: [u32; 2],
    adjust: impl FnOnce(&mut MatchConfig),
) -> Match {
    let content = content();
    let world = Ground(FlatWorld::new(
        content.maps["world_1"].mission_area,
        GROUND_Z,
    ));
    let mut config: MatchConfig = super::tests::config(seed, 1);

    adjust(&mut config);
    let (state, _) = start_match(&content, &world, &config, &setups(seats)).unwrap();

    Match {
        content,
        world,
        state,
        buffers: TickBuffers::new(256, 64, 64),
    }
}

/// The team of client `id`.
fn team_of(state: &MatchState, id: u8) -> usize {
    usize::from(
        crate::access::client(state, id)
            .map_or(1, |owner| owner.team)
            .saturating_sub(1),
    )
    .min(1)
}

/// Plays `game` to its verdict (at most `limit` ticks).
pub(super) fn play(mut game: Match, limit: u32) -> Outcome {
    let mut outcome = Outcome::default();
    let mut had_course: Vec<bool> = game.state.cpus.iter().map(|_| false).collect();

    while game.state.run_stage != RunStage::Over && game.state.tick < limit {
        game.step(false);
        for event in &game.buffers.events {
            if let crate::events::TickEventKind::Game(
                botzin_game_schema::snapshot::GameEvent::ShotFired { bot_id, .. },
            ) = &event.kind
                && let Some(found) = crate::access::bot(&game.state, *bot_id)
            {
                outcome.shots[team_of(&game.state, found.client_id)] += 1;
            }
        }
        for (index, cpu) in game.state.cpus.iter().enumerate() {
            let has = cpu.tactics.course.is_some();

            if has
                && !had_course[index]
                && let Some(course) = cpu.tactics.course
            {
                let goal = super::tuning::goal_index(course.pick.goal.goal);

                outcome.goals[team_of(&game.state, cpu.client_id)][goal] += 1;
            }
            had_course[index] = has;
        }
    }
    outcome.ticks = game.state.tick;
    outcome.winner = game.state.winner_team;
    outcome.over = game.state.run_stage == RunStage::Over;
    for owner in &game.state.clients {
        outcome.scores[team_of(&game.state, owner.id)] += owner.score;
    }
    outcome
}

/// The fixed seed set of the tournament.
pub(super) const SEEDS: [[u32; 2]; 10] = [
    [1001, 7],
    [1002, 7],
    [1003, 7],
    [1004, 7],
    [1005, 7],
    [1006, 7],
    [1007, 7],
    [1008, 7],
    [1009, 7],
    [1010, 7],
];

/// The verdict tick limit of a tournament match (the round limit ends every match well before it).
pub(super) const LIMIT: u32 = 60_000;

/// One tournament match: the strong side's team and the outcome.
pub(super) struct Played {
    /// The team the stronger difficulty played.
    pub(super) strong_team: u8,
    /// What happened.
    pub(super) outcome: Outcome,
}

impl Played {
    /// Whether the stronger side won on score (a tie's coin-flip verdict, `score::verdict`, is no win for either).
    pub(super) fn strong_won(&self) -> bool {
        let strong = usize::from(self.strong_team - 1);
        let weak = 1 - strong;

        self.outcome.winner == Some(self.strong_team)
            && self.outcome.scores[strong] > self.outcome.scores[weak]
    }
}

/// Plays `strong` against `weak` over [`SEEDS`], each on each team.
pub(super) fn duel(strong: CpuDifficulty, weak: CpuDifficulty) -> Vec<Played> {
    let mut played = Vec::new();

    for seed in SEEDS {
        for strong_team in [1_u8, 2] {
            let weak_team = 3 - strong_team;
            let seats: [Seat; 2] = [(strong_team, Some(strong)), (weak_team, Some(weak))];

            played.push(Played {
                strong_team,
                outcome: play(game(&seats, seed, 15_000), LIMIT),
            });
        }
    }
    played
}

#[test]
#[expect(
    clippy::print_stdout,
    reason = "the oracle reports the tournament's numbers"
)]
/// T-521 oracle (spec "Difficulties"): over the fixed seed set, each difficulty on each team, Pro beats Advanced and
/// Advanced beats Novice on score in more than 60 % of the matches, and every match reaches a verdict.
fn pro_beats_advanced_and_advanced_beats_novice() {
    for (strong, weak) in [
        (CpuDifficulty::Pro, CpuDifficulty::Advanced),
        (CpuDifficulty::Advanced, CpuDifficulty::Novice),
    ] {
        let played = duel(strong, weak);
        let wins = played.iter().filter(|game| game.strong_won()).count();

        println!(
            "TOURNAMENT {strong:?} beat {weak:?} in {wins} of {} matches",
            played.len()
        );
        for game in &played {
            assert!(
                game.outcome.over,
                "a match without a verdict: {:?}",
                game.outcome
            );
        }
        assert!(
            wins * 100 > played.len() * 60,
            "{strong:?} beat {weak:?} in only {wins} of {}",
            played.len()
        );
    }
}

/// The golden CPU-match digest (spec "When the game gains a feature", 5): the state hash of a fixed CPU-only match
/// of all three difficulties after [`GOLDEN_TICKS`]. A change to a tree, a score, a tuning value or a CPU stream
/// changes it; re-record it in the same commit with the reason.
const GOLDEN_DIGEST: u64 = 0x1168_88a8_4d71_1b0d;

/// Ticks the golden match runs.
const GOLDEN_TICKS: u32 = 8000;

#[test]
#[expect(
    clippy::print_stdout,
    reason = "the oracle reports the digest it computed"
)]
/// T-521 oracle (ADR 0061, "Consequences"): the golden CPU-match digest is stable across two runs and equals the
/// recorded one.
fn the_golden_cpu_match_digest() {
    let seats: [Seat; 4] = [
        (1, Some(CpuDifficulty::Pro)),
        (2, Some(CpuDifficulty::Advanced)),
        (1, Some(CpuDifficulty::Novice)),
        (2, Some(CpuDifficulty::Pro)),
    ];
    let run = || {
        let mut game = game(&seats, [4242, 99], 18_000);
        let digests = game.digests(GOLDEN_TICKS, false);

        digests.last().copied().unwrap_or(0)
    };
    let first = run();

    println!("GOLDEN {first:#018x}");
    assert_eq!(first, run(), "two runs agree");
    assert_eq!(
        first, GOLDEN_DIGEST,
        "the golden CPU-match digest changed: {first:#018x}"
    );
}

#[test]
#[expect(clippy::print_stdout, reason = "the bench reports the measured cost")]
/// Spec "Decision and execution" ("Budget"): the search never traces more than the per-tick budget plus one
/// candidate's refinement, and the cost of a CPU tick is reported (`BENCH` lines; the decision ticks and the think
/// ticks of a Pro-vs-Advanced match, measured on the CPU work alone).
fn the_per_tick_budget_holds_and_the_cost_is_reported() {
    use std::time::Instant;

    let seats: [Seat; 2] = [
        (1, Some(CpuDifficulty::Pro)),
        (2, Some(CpuDifficulty::Advanced)),
    ];
    let mut game = game(&seats, [5150, 3], 15_000);
    let mut worst_traces = [0_u32; 3];
    let mut decisions = Vec::new();
    let mut thinks = Vec::new();

    while game.state.tick < 6000 {
        for index in 0..game.state.cpus.len() {
            let mut cpu = game.state.cpus[index];
            let table = super::tuning::tuning(cpu.difficulty);

            if matches!(cpu.plan, botzin_game_schema::state::CpuPlan::Think { .. }) {
                let traced = super::search::step(
                    &table,
                    &game.content,
                    &game.state,
                    &game.world,
                    &mut cpu,
                    game.state.tick,
                    table.traces_per_tick,
                );
                let slot = &mut worst_traces[usize::from(cpu.difficulty as u8)];

                *slot = (*slot).max(traced);
                assert!(
                    traced <= table.traces_per_tick + u32::from(table.refine),
                    "{traced} traces in one tick"
                );
            }
        }
        let mut probe = game.state.clone();
        let mut out = botzin_game_schema::input::TickInputs {
            tick: probe.tick + 1,
            inputs: Vec::with_capacity(8),
        };
        let before: Vec<_> = probe
            .cpus
            .iter()
            .map(|cpu| (cpu.next_decision_tick, cpu.plan))
            .collect();
        let next = probe.tick + 1;
        let empty = botzin_game_schema::input::TickInputs {
            tick: next,
            inputs: Vec::new(),
        };
        let started = Instant::now();

        super::merge_inputs(
            &super::tuning::DEFAULTS,
            &game.content,
            &mut probe,
            &game.world,
            &empty,
            next,
            &mut out,
        );
        let micros = started.elapsed().as_micros();
        let decided = probe
            .cpus
            .iter()
            .zip(&before)
            .any(|(cpu, (tick, plan))| cpu.next_decision_tick != *tick || cpu.plan != *plan);
        let thinking = probe
            .cpus
            .iter()
            .any(|cpu| matches!(cpu.plan, botzin_game_schema::state::CpuPlan::Think { .. }));

        if decided {
            decisions.push(micros);
        } else if thinking {
            thinks.push(micros);
        }
        game.step(false);
    }
    let report = |name: &str, samples: &mut Vec<u128>| {
        samples.sort_unstable();
        let count = samples.len().max(1);
        let mean = samples.iter().sum::<u128>() / count as u128;
        let p99 = samples.get(count * 99 / 100).copied().unwrap_or(0);
        let max = samples.last().copied().unwrap_or(0);

        println!(
            "BENCH {name}: {} ticks, mean {mean} us, p99 {p99} us, max {max} us",
            samples.len()
        );
    };

    report("decision tick", &mut decisions);
    report("think tick", &mut thinks);
    println!("BENCH most traces in one tick (novice, advanced, pro): {worst_traces:?}");
    assert!(!decisions.is_empty() && !thinks.is_empty());
}

#[test]
#[ignore = "a tuning probe: prints the matches"]
#[expect(clippy::print_stdout, reason = "a tuning probe prints the matches")]
/// Prints one duel per pairing (a tuning aid, not an oracle).
fn probe_duels() {
    for (strong, weak) in [
        (CpuDifficulty::Pro, CpuDifficulty::Advanced),
        (CpuDifficulty::Advanced, CpuDifficulty::Novice),
    ] {
        let played = duel(strong, weak);
        let won = played.iter().filter(|game| game.strong_won()).count();

        println!("{strong:?} vs {weak:?}: {won} of {}", played.len());
        for game in &played {
            let outcome = &game.outcome;

            println!(
                "  strong {} winner {:?} ticks {} shots {:?} scores {:?} goals {:?}",
                game.strong_team,
                outcome.winner,
                outcome.ticks,
                outcome.shots,
                outcome.scores,
                outcome.goals
            );
        }
    }
}
