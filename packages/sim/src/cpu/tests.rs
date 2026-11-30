//! Oracle tests for T-519 (ADR 0061, `docs/specs/game/cpu-players.md`): the CPU seat, its loadout roll, its blackboard,
//! the shared trajectory function, the baseline tree and the determinism rules.

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{
    CpuDifficulty, CpuPlan, Life, MatchSettings, MatchState, RunStage,
};

use super::brain::{self, Brain, CpuFamily};
use super::bt::{self, NoTrace, Status, Tree, selector, sequence};
use super::executor::neutral;
use super::loadout::{difficulty_allows, is_damaging, roll};
use super::perception::Blackboard;
use crate::flight::BallisticFlight;
use crate::hash::state_hash;
use crate::setup::{ClientSetup, MatchConfig, start_match};
use crate::tick::{TickBuffers, tick_with};
use crate::world::{CollisionFace, FlatWorld, WorldHit, WorldQuery};

/// The MVP content fixture.
pub(super) const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");

/// The parsed content.
pub(super) fn content() -> ContentPack {
    serde_json::from_str(CONTENT).unwrap()
}

/// A seat of a test match: its team and, for a CPU seat, its difficulty.
pub(super) type Seat = (u8, Option<CpuDifficulty>);

/// The lobby of a test match on `world_1` in room `mission_type`.
pub(super) fn config(seed: [u32; 2], mission_type: u16) -> MatchConfig {
    MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type,
        },
        seed,
    }
}

/// The setups of `seats`, with ids `0..`.
pub(super) fn setups(seats: &[Seat]) -> Vec<ClientSetup> {
    seats
        .iter()
        .enumerate()
        .map(|(index, (team, cpu))| ClientSetup {
            id: u8::try_from(index).unwrap(),
            team: *team,
            is_admin: index == 0,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
            cpu: *cpu,
        })
        .collect()
}

/// The ground's height: above `world_1`'s kill volume (top `23.0627 + 20`, `world_1.mis:904..906`) and water (about 43), below
/// its lowest spawn sphere (66.9).
pub(super) const GROUND_Z: f32 = 50.0;

/// A flat solid ground: bots stand, walk and turn on it (collision faces), shots hit it (the plane of a
/// [`FlatWorld`]).
pub(super) struct Ground(pub(super) FlatWorld);

impl WorldQuery for Ground {
    /// Two triangles around the queried box.
    fn visit_collision_faces(
        &self,
        min: [f32; 3],
        max: [f32; 3],
        visit: &mut dyn FnMut(CollisionFace<'_>),
    ) -> Option<()> {
        if min[2] > GROUND_Z + 50.0 || max[2] < GROUND_Z - 50.0 {
            return Some(());
        }
        let (x0, y0, x1, y1) = (min[0] - 10.0, min[1] - 10.0, max[0] + 10.0, max[1] + 10.0);
        let corner = |x, y| [x, y, GROUND_Z];

        for vertices in [
            [corner(x0, y0), corner(x0, y1), corner(x1, y1)],
            [corner(x0, y0), corner(x1, y1), corner(x1, y0)],
        ] {
            visit(CollisionFace {
                vertices: &vertices,
                normal: [0.0, 0.0, 1.0],
                d: -GROUND_Z,
                is_static: false,
            });
        }
        Some(())
    }

    fn cast_hit(&self, from: [f32; 3], to: [f32; 3]) -> Option<WorldHit> {
        self.0.cast_hit(from, to)
    }

    fn inside_mission_area(&self, position: [f32; 3]) -> bool {
        self.0.inside_mission_area(position)
    }

    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        self.0.ground_height(x, y)
    }
}

/// A running test match over a flat solid ground with real ballistic flight.
pub(super) struct Match {
    /// The content.
    pub(super) content: ContentPack,
    /// The world.
    pub(super) world: Ground,
    /// The state.
    pub(super) state: MatchState,
    /// Tick scratch.
    pub(super) buffers: TickBuffers,
}

impl Match {
    /// A match of `seats` with `seed`.
    pub(super) fn new(seats: &[Seat], seed: [u32; 2]) -> Self {
        let content = content();
        let world = Ground(FlatWorld::new(
            content.maps["world_1"].mission_area,
            GROUND_Z,
        ));
        let (state, _) = start_match(&content, &world, &config(seed, 1), &setups(seats)).unwrap();

        Self {
            content,
            world,
            state,
            buffers: TickBuffers::new(256, 64, 64),
        }
    }

    /// The inputs of the next tick: neutral for every person, and `cpu_noise` for every CPU seat (which the
    /// simulation must ignore).
    fn inputs(&self, cpu_noise: bool) -> TickInputs {
        TickInputs {
            tick: self.state.tick + 1,
            inputs: self
                .state
                .clients
                .iter()
                .filter(|client| cpu_noise || !super::is_cpu(&self.state, client.id))
                .map(|client| {
                    if super::is_cpu(&self.state, client.id) {
                        ClientInput {
                            fire: true,
                            yaw: 0.5,
                            pitch: -0.25,
                            axes: [1.0, 1.0, 0.0],
                            equip_slot: Some(3),
                            ..neutral(client.id)
                        }
                    } else {
                        neutral(client.id)
                    }
                })
                .collect(),
        }
    }

    /// One tick.
    pub(super) fn step(&mut self, cpu_noise: bool) {
        let inputs = self.inputs(cpu_noise);

        tick_with(
            &self.content,
            &mut self.state,
            &inputs,
            &self.world,
            &BallisticFlight,
            &mut self.buffers,
        )
        .unwrap();
    }

    /// The state hash after each of the next `ticks` ticks.
    pub(super) fn digests(&mut self, ticks: u32, cpu_noise: bool) -> Vec<u64> {
        (0..ticks)
            .map(|_| {
                self.step(cpu_noise);
                state_hash(&self.state)
            })
            .collect()
    }
}

/// Two CPU seats, one per team.
const DUEL: [Seat; 2] = [
    (1, Some(CpuDifficulty::Novice)),
    (2, Some(CpuDifficulty::Pro)),
];

#[test]
/// Spec "Loadout": every roll is a valid allocation within the bot's payload, holds a damaging weapon, follows the
/// difficulty's generations, and is a pure function of seed, seat and difficulty; two seats of one difficulty roll
/// differently.
fn loadouts_follow_the_rules_and_are_pure() {
    let content = content();
    let mut differing = 0;

    for seed in 0..200_u32 {
        for difficulty in [
            CpuDifficulty::Novice,
            CpuDifficulty::Advanced,
            CpuDifficulty::Pro,
        ] {
            let first = roll(&content, [seed, 7], 2, difficulty, 0).unwrap();
            let again = roll(&content, [seed, 7], 2, difficulty, 0).unwrap();
            let other = roll(&content, [seed, 7], 3, difficulty, 0).unwrap();

            assert_eq!(first, again, "a roll is a pure function");
            differing += u32::from(first != other);
            assert!(first.attributes.is_valid_allocation(), "{first:?}");
            let bot = &content.bots[&first.bot_def];

            assert!(difficulty_allows(difficulty, bot.generation), "{first:?}");
            let weapons: Vec<_> = first
                .items
                .iter()
                .filter_map(|item| content.weapons.get(item))
                .collect();

            assert!(
                weapons.iter().any(|weapon| is_damaging(weapon)),
                "{first:?}"
            );
            assert!(
                weapons.iter().map(|weapon| weapon.payload).sum::<u8>() <= bot.payload_capacity,
                "{first:?}"
            );
            for item in &first.items {
                let generation = content.equipment_generation(item).unwrap();

                assert!(
                    difficulty_allows(difficulty, generation),
                    "{item} in {first:?}"
                );
            }
        }
    }
    assert!(
        differing > 550,
        "two seats of one difficulty roll alike too often: {differing}"
    );
}

#[test]
/// Spec "Loadout" (owner, 2026-11-30): the difficulty's generations hold in every room: in the G2 room a Novice or
/// Advanced seat still rolls generation 1 only and a Pro seat rolls generation 2; a generation 1 room never gives Pro
/// generation 2.
fn loadouts_respect_the_room_generation() {
    let content = content();

    for seed in 0..50_u32 {
        let g1 = roll(&content, [seed, 1], 0, CpuDifficulty::Pro, 1).unwrap();
        let pro_g2 = roll(&content, [seed, 1], 0, CpuDifficulty::Pro, 2).unwrap();

        for difficulty in [CpuDifficulty::Novice, CpuDifficulty::Advanced] {
            let g2 = roll(&content, [seed, 1], 0, difficulty, 2).unwrap();

            assert_eq!(content.bots[&g2.bot_def].generation, 1, "{difficulty:?}");
            assert!(
                g2.items
                    .iter()
                    .all(|item| content.equipment_generation(item) == Some(1)),
                "{difficulty:?} {:?}",
                g2.items
            );
        }
        assert_eq!(content.bots[&pro_g2.bot_def].generation, 2);
        assert!(
            pro_g2
                .items
                .iter()
                .all(|item| content.equipment_generation(item) == Some(2))
        );
        assert!(
            g1.items
                .iter()
                .all(|item| content.equipment_generation(item) == Some(1))
        );
    }
}

#[test]
/// Spec "Loadout" (owner, 2026-11-30): Novice and Advanced seats in the G2 room (mission type 888) keep their
/// generation 1 loadout through `start_match` and the match reaches a verdict.
fn generation_1_seats_play_in_the_g2_room() {
    let seats = [
        (1, Some(CpuDifficulty::Novice)),
        (2, Some(CpuDifficulty::Advanced)),
    ];
    let content = content();
    let world = Ground(FlatWorld::new(
        content.maps["world_1"].mission_area,
        GROUND_Z,
    ));
    let (state, _) =
        start_match(&content, &world, &config([61, 62], 888), &setups(&seats)).unwrap();

    for loadout in super::loadout::of_state(&state) {
        assert_eq!(content.bots[&loadout.bot_def].generation, 1);
        assert!(
            loadout
                .items
                .iter()
                .all(|item| content.equipment_generation(item) == Some(1)),
            "{:?}",
            loadout.items
        );
    }
    let mut game = Match {
        content,
        world,
        state,
        buffers: TickBuffers::new(256, 64, 64),
    };

    while game.state.run_stage != RunStage::Over {
        game.step(false);
        assert!(game.state.tick < 60_000, "no verdict by tick 60000");
    }
    assert!(game.state.winner_team.is_some());
}

#[test]
/// Spec "Seat" and "Loadout": `start_match` gives every CPU seat its memory and its rolled loadout (the setup's bot
/// and items are replaced), and the loadout is what [`super::loadout::of_state`] reads back.
fn start_match_rolls_and_seats_the_cpus() {
    let seats = [
        (1, None),
        (2, Some(CpuDifficulty::Advanced)),
        (1, Some(CpuDifficulty::Advanced)),
        (2, None),
    ];
    let game = Match::new(&seats, [5, 6]);
    let state = &game.state;

    assert_eq!(
        state
            .cpus
            .iter()
            .map(|cpu| cpu.client_id)
            .collect::<Vec<_>>(),
        [1, 2]
    );
    let loadouts = super::loadout::of_state(state);

    for loadout in &loadouts {
        let expected = roll(
            &game.content,
            [5, 6],
            loadout.client_id,
            loadout.difficulty,
            1,
        )
        .unwrap();

        assert_eq!(*loadout, expected);
    }
    assert_eq!(super::human_ids(state), [0, 3]);
    let json = serde_json::to_string(&loadouts).unwrap();

    assert!(json.contains("\"difficulty\":\"advanced\""), "{json}");
    assert!(json.contains("\"botDef\""), "{json}");
}

#[test]
/// Spec "Seat": outside inputs for a CPU seat are ignored: a run that feeds the CPU seats garbage equals one that
/// feeds them nothing, tick by tick.
fn outside_inputs_for_a_cpu_seat_are_ignored() {
    let seats = [(1, None), (2, Some(CpuDifficulty::Pro))];
    let quiet = Match::new(&seats, [9, 9]).digests(900, false);
    let noisy = Match::new(&seats, [9, 9]).digests(900, true);

    assert_eq!(quiet, noisy);
}

#[test]
/// Spec "Determinism": the same seed twice gives equal state hashes every tick, with two CPU seats on one team
/// (owner, 2026-11-30) and different difficulties.
fn the_same_seed_gives_the_same_match() {
    let seats = [
        (1, Some(CpuDifficulty::Advanced)),
        (2, Some(CpuDifficulty::Pro)),
        (1, Some(CpuDifficulty::Advanced)),
        (2, Some(CpuDifficulty::Novice)),
    ];
    let first = Match::new(&seats, [11, 12]).digests(1500, false);
    let second = Match::new(&seats, [11, 12]).digests(1500, false);

    assert_eq!(first, second);
    let other = Match::new(&seats, [11, 13]).digests(1500, false);

    assert_ne!(first, other, "the seed matters");
}

#[test]
/// Spec "Determinism": snapshot a mid-turn state (a CPU thinking or aiming), restore it (a copy, and a copy through
/// the state's serialised form) and continue: the digests equal the uninterrupted run.
fn a_restored_snapshot_continues_identically() {
    let mut game = Match::new(&DUEL, [21, 22]);
    let mut guard = 0;

    while !game.state.cpus.iter().any(|cpu| {
        matches!(cpu.plan, CpuPlan::Think { .. } | CpuPlan::Aim { .. }) && cpu.search.next > 0
    }) {
        game.step(false);
        guard += 1;
        assert!(guard < 5000, "no CPU reached a mid-turn plan");
    }
    let snapshot = game.state.clone();
    let serialised: MatchState =
        serde_json::from_str(&serde_json::to_string(&game.state).unwrap()).unwrap();

    assert_eq!(
        serialised, snapshot,
        "the CPU memory survives serialisation"
    );
    let straight = game.digests(600, false);

    for restored in [snapshot, serialised] {
        let mut copy = Match::new(&DUEL, [21, 22]);

        copy.state = restored;
        assert_eq!(copy.digests(600, false), straight);
    }
}

/// A log sink that keeps the rendered lines.
struct Capture(std::sync::Mutex<Vec<String>>);

impl botzin_log::Sink for Capture {
    /// Keeps the rendered line.
    fn write(&self, _level: botzin_log::Level, rendered: &botzin_log::Rendered) {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(rendered.format.clone());
    }
}

#[test]
/// Spec "Determinism": tracing never changes an outcome: a run with the `sim.cpu` decision trace logged equals one
/// with logging off.
fn tracing_on_equals_tracing_off() {
    let _guard = crate::tests::LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let sink = std::sync::Arc::new(Capture(std::sync::Mutex::new(Vec::new())));

    botzin_log::logger::set_color_mode(botzin_log::ColorMode::None);
    botzin_log::logger::set_sink(sink.clone());
    botzin_log::logger::configure("sim.cpu:debug");
    let traced = Match::new(&DUEL, [31, 32]).digests(700, false);

    botzin_log::logger::configure("error");
    let plain = Match::new(&DUEL, [31, 32]).digests(700, false);

    let traced_lines = sink
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();

    assert!(
        traced_lines
            .iter()
            .any(|line| line.contains("[sim.cpu] decision") && line.contains("path")),
        "the decisions were traced"
    );
    assert_eq!(traced, plain);
}

/// An action that draws from the seat's stream, then fails: a rejected branch.
fn draws_then_fails(brain: &mut Brain<'_>) -> Status {
    let _ = brain.unit();
    let _ = brain.up_to(9);
    Status::Failure
}

#[test]
/// Spec "Determinism": a branch the tree rejects restores the counters it advanced, on the real decision context.
fn a_rejected_branch_leaves_the_rng_counter_unchanged() {
    let game = Match::new(&DUEL, [41, 42]);
    let cpu = game.state.cpus[0];
    let tree = Tree::build(selector(
        "root",
        vec![
            sequence(
                "rejected",
                vec![brain::action("draws then fails", draws_then_fails)],
            ),
            brain::action("wait", brain::leaves::wait_for_turn),
        ],
    ))
    .unwrap();
    let mut decision = Brain::new(Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        cpu,
        1,
    ));

    assert_eq!(
        bt::tick(&tree, &mut decision, &mut NoTrace),
        Status::Success
    );
    assert_eq!(decision.draft.draws, cpu.draws);
    assert!(matches!(decision.draft.plan, CpuPlan::Wait { .. }));
}

#[test]
/// Spec "Decision and execution": each blackboard slot is computed at most once per decision, and the slots show
/// every bot exactly (no fog of war).
fn blackboard_slots_are_lazy_and_exact() {
    let seats = [
        (1, Some(CpuDifficulty::Novice)),
        (2, None),
        (1, None),
        (2, None),
    ];
    let mut game = Match::new(&seats, [51, 52]);

    for _ in 0..10 {
        game.step(false);
    }
    let cpu = game.state.cpus[0];
    let mut board = Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        cpu,
        game.state.tick,
    );

    assert_eq!(board.computed, 0, "nothing is computed up front");
    assert_eq!(board.own_bots().len(), 1);
    assert_eq!(board.enemies().len(), 2);
    assert_eq!(board.allies().len(), 1);
    let wind = board.wind();
    let _ = board.drones();
    let computed = board.computed;

    let _ = (
        board.own_bots().len(),
        board.enemies().len(),
        board.allies().len(),
    );
    assert_eq!(board.wind(), wind);
    let _ = board.drones();
    assert_eq!(board.computed, computed, "a second read computes nothing");
    assert_eq!(computed, 5);
    assert_eq!(
        wind,
        crate::flight::wind_vector(&game.state.wind),
        "the exact wind"
    );
    let enemy = board.nearest_enemy().unwrap();
    let real = crate::access::bot(&game.state, enemy.id).unwrap();

    assert_eq!(enemy.position, real.position, "exact positions");
    assert!(enemy.health > 0.0 && enemy.health <= enemy.max_health);
    assert!(board.last_miss().is_none());
    assert_eq!(board.shot_candidates().total, 0);
}

#[test]
/// Spec "Trajectory prediction": the CPU's hypothetical shot and the HUD aid share one trace: for the turn bot's own
/// aim, charge and weapon, the predicted impact is the aid's end marker, and the impact deals damage near it.
fn the_prediction_and_the_trajectory_aid_agree() {
    let seats = [(1, None), (2, None)];
    let mut game = Match::new(&seats, [61, 62]);

    crate::action::equip_every_bot(&game.content, &game.world, &mut game.state, 0).unwrap();
    let turn = crate::access::turn_client_id(&game.state).unwrap_or(0);
    let shooter = crate::players::controlled_bot(&game.state, turn)
        .or_else(|| game.state.clients[usize::from(turn)].bots.first().copied())
        .unwrap();

    game.state.turn.turn_client = game
        .state
        .playing_order
        .iter()
        .position(|id| *id == turn)
        .and_then(|index| u8::try_from(index).ok());
    game.state.clients[usize::from(turn)].player = Some(shooter);
    let own = crate::access::bot_mut(&mut game.state, shooter).unwrap();

    own.pitch = 0.5;
    own.image.power = 0.6;
    let (yaw, pitch, weapon) = (own.yaw, own.pitch, own.mounted_weapon.clone().unwrap());
    let mut path = Vec::new();
    let mut end = [0.0; crate::trajectory::END_FLOATS];
    let _ = crate::trajectory::trace_path_end(
        &game.content,
        &game.state,
        &game.world,
        &mut path,
        &mut end,
    );
    let mut prediction = crate::trajectory::ShotPrediction::default();

    crate::trajectory::predict_shot(
        &game.content,
        &game.state,
        &game.world,
        &crate::trajectory::ShotQuery {
            bot: shooter,
            weapon: &weapon,
            yaw,
            pitch,
            power: 0.6,
            wind: None,
        },
        &mut prediction,
    )
    .unwrap();
    let hit = prediction.landing.hit.unwrap();

    assert_eq!(end[0], 1.0, "the aid ends on a hit");
    assert_eq!([end[1], end[2], end[3]], hit.point);
    assert_eq!([end[4], end[5], end[6]], hit.normal);
}

#[test]
/// Spec "Behaviour-tree engine": the three trees build, and every difficulty's tree is built once.
fn the_trees_build_once() {
    let novice = brain::tree(CpuDifficulty::Novice);

    assert!(novice.len() > 10);
    assert!(core::ptr::eq(novice, brain::tree(CpuDifficulty::Novice)));
    assert!(
        brain::tree(CpuDifficulty::Pro)
            .find("charge and release")
            .is_some()
    );
    for spec in [
        brain::trees::novice(),
        brain::trees::advanced(),
        brain::trees::pro(),
    ] {
        assert!(Tree::<CpuFamily>::build(spec).is_ok());
    }
}

#[test]
/// Spec "Decision and execution": the trees play legal turns: a CPU-only match fires shots and reaches a
/// verdict, and every CPU input is on the `Move` lattice (no clamp event).
fn a_cpu_only_match_reaches_a_verdict() {
    let mut game = Match::new(&DUEL, [71, 72]);
    let mut shots = 0;
    let mut clamped = 0;

    while game.state.run_stage != RunStage::Over {
        game.step(false);
        for event in &game.buffers.events {
            match &event.kind {
                crate::events::TickEventKind::Game(
                    botzin_game_schema::snapshot::GameEvent::ShotFired { .. },
                ) => shots += 1,
                crate::events::TickEventKind::InputClamped { .. } => clamped += 1,
                _ => {}
            }
        }
        assert!(game.state.tick < 60_000, "no verdict by tick 60000");
    }
    assert!(shots >= 4, "the CPUs fired {shots} shots");
    assert_eq!(clamped, 0);
    assert!(
        game.state.winner_team.is_some()
            || game.state.bots.iter().all(|bot| bot.life != Life::Parked)
    );
}

#[test]
/// Owner, 2026-11-30: a match of CPU seats only, several on one team, runs deterministically.
fn several_cpus_on_one_team_run_deterministically() {
    let seats = [
        (1, Some(CpuDifficulty::Pro)),
        (1, Some(CpuDifficulty::Pro)),
        (2, Some(CpuDifficulty::Novice)),
        (2, Some(CpuDifficulty::Advanced)),
        (2, Some(CpuDifficulty::Advanced)),
    ];
    let first = Match::new(&seats, [81, 82]);
    let loadouts = super::loadout::of_state(&first.state);

    assert_ne!(
        loadouts[0], loadouts[1],
        "two Pro seats roll their own loadouts"
    );
    let mut first = first;
    let a = first.digests(1200, false);
    let b = Match::new(&seats, [81, 82]).digests(1200, false);

    assert_eq!(a, b);
    assert!(
        first.state.cpus.iter().any(|cpu| cpu.draws > 0),
        "a CPU settled a shot"
    );
}

/// A match with a CPU (client 0, team 1) and a person (client 1, team 2), a few ticks in, and the two bots' ids.
fn intention_match(difficulty: CpuDifficulty) -> (Match, u32, u32) {
    let mut game = Match::new(&[(1, Some(difficulty)), (2, None)], [91, 92]);

    for _ in 0..20 {
        game.step(false);
    }
    let own = game.state.clients[0].bots[0];
    let enemy = game.state.clients[1].bots[0];

    (game, own, enemy)
}

/// Moves bot `id` by `offset`.
fn shift(state: &mut MatchState, id: u32, offset: [f32; 3]) {
    let found = crate::access::bot_mut(state, id).unwrap();

    found.position = crate::fmath::add(found.position, offset);
}

#[test]
/// Spec "Intentions across turns": the re-check continues within the kind's hold distance, adapts up to its adapt
/// distance, and drops beyond it, when the subject or the carrier is gone, or after the kind's turns; Novice re-checks
/// more loosely than Pro.
fn an_intention_continues_adapts_or_drops() {
    use botzin_game_schema::state::{CpuIntentionKind, CpuSubject};

    use super::intention::{Verdict, compare, form, tolerance};

    let (game, own, enemy) = intention_match(CpuDifficulty::Pro);
    let subject = CpuSubject::Bot { id: enemy };
    let kind = CpuIntentionKind::CloseOnEnemy;
    let formed = form(&game.content, &game.state, kind, subject, own, 20).unwrap();
    let limits = tolerance(kind, CpuDifficulty::Pro);
    let verdict_after = |offset: [f32; 3], difficulty: CpuDifficulty| {
        let mut state = game.state.clone();

        shift(&mut state, enemy, offset);
        compare(&game.content, &state, &formed, difficulty)
    };

    assert_eq!(
        formed.record.subject_position,
        crate::access::bot(&game.state, enemy).unwrap().position
    );
    assert!(formed.record.subject_health > 0.0);
    assert_eq!(
        verdict_after([0.0; 3], CpuDifficulty::Pro),
        Verdict::Continue
    );
    assert_eq!(
        verdict_after([limits.hold * 0.5, 0.0, 0.0], CpuDifficulty::Pro),
        Verdict::Continue
    );
    assert_eq!(
        verdict_after([limits.hold * 1.5, 0.0, 0.0], CpuDifficulty::Pro),
        Verdict::Adapt
    );
    assert_eq!(
        verdict_after([0.0, limits.adapt * 1.5, 0.0], CpuDifficulty::Pro),
        Verdict::Drop
    );
    // Novice holds on to what Pro adapts.
    assert_eq!(
        verdict_after([limits.hold * 1.5, 0.0, 0.0], CpuDifficulty::Novice),
        Verdict::Continue
    );
    let mut carrier_moved = game.state.clone();

    shift(&mut carrier_moved, own, [0.0, 0.0, limits.adapt * 2.0]);
    assert_eq!(
        compare(&game.content, &carrier_moved, &formed, CpuDifficulty::Pro),
        Verdict::Drop
    );
    let mut dead = game.state.clone();

    crate::access::bot_mut(&mut dead, enemy).unwrap().life = Life::Dead;
    assert_eq!(
        compare(&game.content, &dead, &formed, CpuDifficulty::Pro),
        Verdict::Drop
    );
    let mut later = game.state.clone();

    later.turn.turn_num = formed.formed_turn + limits.max_turns;
    assert_eq!(
        compare(&game.content, &later, &formed, CpuDifficulty::Pro),
        Verdict::Continue
    );
    later.turn.turn_num += 1;
    assert_eq!(
        compare(&game.content, &later, &formed, CpuDifficulty::Pro),
        Verdict::Drop
    );
    let point = form(
        &game.content,
        &game.state,
        CpuIntentionKind::ReachPoint,
        CpuSubject::Point {
            position: [1.0, 2.0, 3.0],
        },
        own,
        20,
    )
    .unwrap();

    assert_eq!(point.record.subject_position, [1.0, 2.0, 3.0]);
    assert!(
        form(&game.content, &dead, kind, subject, own, 20).is_none(),
        "no intention about a dead bot"
    );
}

/// A health pack resting at `position`.
pub(super) fn care_package(
    id: u32,
    position: [f32; 3],
) -> botzin_game_schema::state::FieldItemState {
    botzin_game_schema::state::FieldItemState {
        id,
        created_at_ms: 0,
        item: "HealthPack".to_owned(),
        position,
        velocity: [0.0; 3],
        at_rest: true,
        at_rest_counter: 0,
        picked: false,
        delete_at_ms: None,
    }
}

#[test]
/// Spec "Care packages": the blackboard lists the packages that can still be picked with each own bot's walking
/// distance; an intention to reach one drops once it is taken.
fn care_packages_are_blackboard_facts() {
    use botzin_game_schema::state::{CpuIntentionKind, CpuSubject};

    use super::intention::{Verdict, compare, form};

    let (mut game, own, _) = intention_match(CpuDifficulty::Advanced);
    let at = crate::access::bot(&game.state, own).unwrap().position;

    game.state
        .items
        .push(care_package(900, [at[0] + 3.0, at[1] + 4.0, at[2]]));
    let mut taken = care_package(901, [at[0], at[1] + 1.0, at[2]]);

    taken.picked = true;
    game.state.items.push(taken);
    let cpu = game.state.cpus[0];
    let mut board = Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        cpu,
        game.state.tick,
    );
    let items = board.field_items();

    assert_eq!(items.len(), 1, "a picked package is not listed");
    assert_eq!(items[0].id, 900);
    assert!((items[0].walk[0] - 5.0).abs() < 1e-4, "{:?}", items[0].walk);
    let reach = form(
        &game.content,
        &game.state,
        CpuIntentionKind::ReachItem,
        CpuSubject::Item { id: 900 },
        own,
        game.state.tick,
    )
    .unwrap();

    assert_eq!(
        compare(&game.content, &game.state, &reach, CpuDifficulty::Advanced),
        Verdict::Continue
    );
    game.state
        .items
        .iter_mut()
        .find(|item| item.id == 900)
        .unwrap()
        .picked = true;
    assert_eq!(
        compare(&game.content, &game.state, &reach, CpuDifficulty::Advanced),
        Verdict::Drop
    );
}

/// An action that forms an intention, then fails: a rejected branch.
fn intends_then_fails(brain: &mut Brain<'_>) -> Status {
    use botzin_game_schema::state::{CpuIntentionKind, CpuSubject};

    let carrier = brain.board.controlled_bot().map_or(0, |own| own.view.id);

    assert!(brain.set_intention(
        CpuIntentionKind::ReachPoint,
        CpuSubject::Point { position: [0.0; 3] },
        carrier,
    ));
    Status::Failure
}

/// An action that forms an intention about the nearest enemy and succeeds.
fn intends(brain: &mut Brain<'_>) -> Status {
    use botzin_game_schema::state::{CpuIntentionKind, CpuSubject};

    let carrier = brain.board.controlled_bot().map_or(0, |own| own.view.id);
    let Some(enemy) = brain.board.nearest_enemy() else {
        return Status::Failure;
    };

    if brain.set_intention(
        CpuIntentionKind::PushEnemy,
        CpuSubject::Bot { id: enemy.id },
        carrier,
    ) {
        Status::Success
    } else {
        Status::Failure
    }
}

#[test]
/// Spec "Intentions across turns": the tree sets an intention through the draft; a rejected branch's intention is
/// undone; a kept one is stored in the seat's memory and survives snapshot, serialisation, restore and new turns.
fn an_intention_lives_in_the_draft_and_survives_snapshots() {
    let (mut game, _, _) = intention_match(CpuDifficulty::Pro);
    let controlled = crate::players::controlled_bot(&game.state, 0);

    if controlled.is_none() {
        game.state.clients[0].player = game.state.clients[0].bots.first().copied();
    }
    let cpu = game.state.cpus[0];
    let tree = Tree::build(selector(
        "root",
        vec![
            sequence(
                "rejected",
                vec![brain::action("intends then fails", intends_then_fails)],
            ),
            brain::action("intends", intends),
        ],
    ))
    .unwrap();
    let mut decision = Brain::new(Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        cpu,
        game.state.tick,
    ));

    assert_eq!(
        bt::tick(&tree, &mut decision, &mut NoTrace),
        Status::Success
    );
    let intention = decision.draft.intention.unwrap();

    assert_eq!(
        intention.kind,
        botzin_game_schema::state::CpuIntentionKind::PushEnemy,
        "the rejected branch's intention was undone"
    );
    let mut seat = cpu;

    decision.draft.apply(&mut seat, game.state.tick);
    game.state.cpus[0] = seat;
    let snapshot = game.state.clone();
    let serialised: MatchState =
        serde_json::from_str(&serde_json::to_string(&game.state).unwrap()).unwrap();

    assert_eq!(serialised.cpus[0].intention, Some(intention));
    assert_eq!(serialised, snapshot);
    let straight = game.digests(800, false);

    // T-521: the trees re-check an intention at each turn and drop it when the world moved or a better opportunity
    // wins the choice; whatever they kept is still about the same goal.
    assert!(
        game.state.cpus[0]
            .intention
            .is_none_or(|kept| kept.kind == intention.kind
                && kept.subject == intention.subject
                && kept.formed_tick == intention.formed_tick),
        "an intention is kept, refreshed or dropped, never changed into another"
    );
    assert!(game.state.turn.turn_num > snapshot.turn.turn_num);
    for restored in [snapshot, serialised] {
        let mut copy = Match::new(&[(1, Some(CpuDifficulty::Pro)), (2, None)], [91, 92]);

        copy.state = restored;
        assert_eq!(copy.digests(800, false), straight);
    }
}

#[test]
/// Spec "Turn time": each plan step's estimate comes from the simulation's own values: the search budget, the bot's
/// forward speed and `DXMod`, the image's `activate` time and power rate, and the executor's turn law.
fn plan_steps_have_duration_estimates() {
    use super::executor::tuning;
    use super::plan::{
        charge_ticks, equip_ticks, plan_ticks, think_ticks, turn_ticks, walk_speed, walk_ticks,
    };

    let (game, own, _) = intention_match(CpuDifficulty::Pro);
    let content = &game.content;
    let cannon = &content.weapons["SingleCannon"];
    let found = crate::access::bot(&game.state, own).unwrap();
    let forward = content.bots[&found.def_id].armor.max_forward_speed;
    let dx_mod = f32::from(game.state.clients[0].base_attributes.dx) / 100.0;
    let speed = walk_speed(content, &game.state, found);

    assert!((speed - forward * dx_mod * 0.032).abs() < 1e-5, "{speed}");
    assert_eq!(walk_ticks(10.0, 0.5), 20);
    assert_eq!(walk_ticks(0.0, 0.5), 0);
    assert_eq!(walk_ticks(1.0, 0.0), u32::MAX);
    // `activateMs` 600 at 32 ms: 19 ticks, after the equip tick.
    assert_eq!(
        equip_ticks(cannon, 32),
        1 + cannon.image.activate_ms.div_ceil(32)
    );
    // `powerRate` 0.3333 per second: 0.8 of a charge takes 75 ticks of holding, then the release.
    let per_tick = cannon.image.power_rate * 0.032;
    let holding = f32::from(u16::try_from(charge_ticks(0.8, cannon, 32) - 1).unwrap());

    assert!(
        holding * per_tick >= 0.8 && (holding - 1.0) * per_tick < 0.8,
        "{holding}"
    );
    let pro = tuning(CpuDifficulty::Pro);
    let novice = tuning(CpuDifficulty::Novice);

    assert_eq!(
        think_ticks(30, &pro, 100, 105),
        5,
        "the think time when it is longer"
    );
    assert_eq!(
        think_ticks(95, &pro, 100, 101),
        10,
        "the search when it is longer"
    );
    assert_eq!(turn_ticks((0.0, 0.0), (0.0, 0.0), &pro), 0);
    let quick = turn_ticks((0.0, 0.0), (1.0, 0.5), &pro);

    assert!(
        f32::from(u16::try_from(quick).unwrap()) * pro.turn_rate >= 1.0 && quick < 80,
        "{quick}"
    );
    assert!(
        turn_ticks((0.0, 0.0), (1.0, 0.5), &novice) > quick,
        "Novice turns slower"
    );
    let cpu = game.state.cpus[0];
    let now = game.state.tick;

    assert_eq!(
        plan_ticks(content, &game.state, &cpu, CpuPlan::Idle, now),
        0
    );
    assert_eq!(
        plan_ticks(
            content,
            &game.state,
            &cpu,
            CpuPlan::Wait {
                until_tick: now + 12
            },
            now
        ),
        12
    );
    assert_eq!(
        plan_ticks(content, &game.state, &cpu, CpuPlan::SwitchBot, now),
        1
    );
}

#[test]
/// Spec "Turn time": the blackboard gives the turn's full length and, while the clock runs, the ticks left.
fn the_blackboard_knows_the_turn_clock() {
    let mut game = Match::new(&DUEL, [93, 94]);

    while game.state.turn.phase != botzin_game_schema::state::TurnPhase::Active {
        game.step(false);
    }
    game.step(false);
    let cpu = game.state.cpus[0];
    let board = Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        cpu,
        game.state.tick,
    );
    let left = board.turn_ticks_left().unwrap();

    assert_eq!(board.turn_length_ms(), 15_000);
    assert!(left > 0 && left < 15_000 / 32, "{left}");
    assert_eq!(left, board.turn_time_left_ms().unwrap() / 32);
}
