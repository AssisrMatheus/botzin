//! Determinism and rollback: `tick` is a function of its arguments (INV-DATA-001), the state hash covers the
//! whole state, and rolling back one tick every tick keeps the hashes equal for 10 000 ticks (INV-NET-002).

use std::cell::Cell;

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{DamageKind, MatchState, RunStage, TurnPhase};

use super::LOG_TEST_LOCK;
use super::harness::{Sim, config, content, setups};
use crate::access::{bot, client, turn_client_id};
use crate::damage::apply_damage;
use crate::error::SimError;
use crate::events::{TickEvent, TickEventKind};
use crate::flight::BallisticFlight;
use crate::hash::state_hash;
use crate::projectile::{FixedFlight, ProjectileStep, RemovedProjectile, Shot};
use crate::rollback::{SnapshotRing, sync_test};
use crate::setup::start_match;
use crate::tests::tick_with_compat as tick_with;
use crate::tick::Ctx;
use crate::world::{FlatWorld, MissionAreaWorld, WorldQuery};

/// The state hash after 10 000 ticks of [`recorded_match`]. Pinned from this implementation, not from the
/// original: it changes when the rules change, and it must be the same on the host and under WebAssembly,
/// which is the cross-platform determinism check. Repinned by T-049, which added the movement fields of
/// `BotState` (they are part of the hash); the world of this match has no collision model, so no bot moves.
/// Repinned by T-005: `SimSet::shuffle` is the engine's walk, not a Fisher-Yates (so the playing order of the
/// seeded match differs), and scheduled events run after the object ticks of their tick, not before (so every turn
/// edge lands one tick later in the objects' view).
/// Repinned by T-086: the wind direction is the `%g`-rounded unit vector `updateWind` produces (it is part of the state,
/// so the hash covers it), the wind vector of a shell is `VectorScale`'s `%g` result, the muzzle point is the shapes'
/// `Mount0` and `muzzlepoint` nodes instead of a fit (so every launch position differs), and an explosion sees the
/// yawed box of a turned bot.
/// Repinned by T-086 attempt 3: `BotState` gained `action` (the action thread's pose and tick count, hashed), and every launch
/// takes its muzzle from the thread's position (ticks since spawn) instead of the constant key 93.
/// Repinned by T-101: rollback state now includes action playback and the retained muzzle sample.
/// Repinned by T-106: the state gained `ImageState.moving`, `ActionPlayback.idleCountdown` and `pendingMoving` (hashed). The
/// scripted match has no moving bot, so the image states are unchanged (the same hash with the moving flag disabled).
/// Repinned by T-114: `ClientState.nameBase` and `BotState.name` are hashed (a length-prefixed string each). Checked
/// by running the scripted match with both fields `skip_serializing`: it gives the previous hash `0xe592_d88a_0c8e_9601`
/// again, so no simulated value changed.
/// Repinned by T-144: `ClientState.player` and `playerNum`, `BotState.slot`, `inLiquid` and `liquidDamageAtMs` are hashed,
/// and a bot is unarmed at spawn: the scripted clients press tray key 1 (`equip_slot` 0) while their turn is starting,
/// so the weapon mounts (and its `Activate` timer starts) at turn start instead of tick 0.
/// Repinned by T-145: `MatchState.items`, `RngState.items` and `BotState.repairReserve` are hashed (the same match
/// with `fieldItems.maxItems` 0, so no item spawns, gives `0xd2c8_f244_0573_b2b6`, not the T-144 hash: the new fields alone move
/// it), and `respawnItems` now adds an item at the end of every turn until four exist, so the final state holds items
/// too. No bot touches an item in this match (they never move), so no damage or score changed.
/// Repinned by T-156: `MatchSettings.missionType` (the room, one byte, 1 in this match) is hashed. Checked by running the
/// scripted match with the field `skip_serializing`: it gives the previous hash `0x9fda_a816_110a_a2fe` again, so no
/// simulated value changed.
/// Both bots hold their reload socket at tick 10,000. Clearing just those two flags recovers
/// the previous checksum `0x5bf8_9b9f_ea8e_e463`. Native and WASM independently reproduce this value.
/// Repinned for player-owned attributes (owner, 2026-11-28, `docs/specs/game/player-attributes.md#budget`): the
/// harness clients now hold `Attributes::DEFAULT` (100 each, hashed in `ClientState.baseAttributes`) instead of 0.
const GOLDEN_HASH_10000: u64 = 0x5791_e810_3971_6f43;

/// A stepper that, on chosen turns, kills the other client's bot when the shot lands: the stand-in for T-047's
/// damage, deterministic and stateless.
struct KillOnTurns {
    /// The stub flight.
    inner: FixedFlight,
    /// Turn numbers whose shot kills.
    turns: &'static [u32],
}

impl ProjectileStep for KillOnTurns {
    /// Delegates to the stub.
    fn fire(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        shot: &Shot,
        now: u32,
    ) -> Result<(), SimError> {
        self.inner.fire(ctx, state, shot, now)
    }

    /// Delegates, then kills on the listed turns.
    fn step(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        now: u32,
    ) -> Result<Vec<RemovedProjectile>, SimError> {
        let removed = self.inner.step(ctx, state, now)?;

        for projectile in removed.iter().filter(|projectile| projectile.follow) {
            if !self.turns.contains(&state.turn.turn_num) {
                continue;
            }
            let victim = state
                .clients
                .iter()
                .filter(|other| other.id != projectile.owner_client)
                .find_map(|other| other.bots.first().copied());

            if let Some(victim) = victim {
                apply_damage(
                    state,
                    ctx,
                    now,
                    victim,
                    Some(projectile.owner_client),
                    1000.0,
                    "SingleCannonProjectile",
                    DamageKind::Direct,
                )?;
            }
        }
        Ok(removed)
    }
}

/// The result of running a scripted match without any rollback.
struct Recorded {
    /// The state at tick 0.
    initial: MatchState,
    /// The inputs of every tick, as peers would exchange them.
    inputs: Vec<TickInputs>,
    /// The hash after every tick.
    hashes: Vec<u64>,
    /// The state after the last tick.
    last: MatchState,
    /// Every event.
    events: Vec<TickEvent>,
}

/// Plays `ticks` ticks of a two-client match: the active client holds the trigger for 12 ticks starting 2
/// ticks into its turn, then releases it.
fn recorded_match(
    content: &ContentPack,
    world: &dyn WorldQuery,
    stepper: &dyn ProjectileStep,
    ticks: u32,
    seed: [u32; 2],
) -> Recorded {
    let (initial, mut events) =
        start_match(content, world, &config(seed), &setups(&[1, 2])).unwrap();
    let mut state = initial.clone();
    let mut inputs = Vec::new();
    let mut hashes = Vec::new();
    let mut active_since: Option<u32> = None;

    for _ in 0..ticks {
        let tick = state.tick + 1;
        let firing = match (state.turn.phase, active_since, turn_client_id(&state)) {
            (TurnPhase::Active, Some(since), Some(id))
                if (since + 2..since + 14).contains(&tick) =>
            {
                vec![id]
            }
            _ => Vec::new(),
        };
        let input = TickInputs {
            tick,
            inputs: state
                .clients
                .iter()
                .map(|client| botzin_game_schema::input::ClientInput {
                    client_id: client.id,
                    axes: [0.0; 3],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: firing.contains(&client.id),
                    jump: false,
                    // Nothing is mounted at spawn: the turn client presses tray key 1 while it controls its bot
                    // (`script:base/server/weapon.cs:53`); pressing it again changes nothing.
                    first_person: false,
                    free_look: false,
                    equip_slot: (matches!(
                        state.turn.phase,
                        TurnPhase::Starting | TurnPhase::Active
                    ) && turn_client_id(&state) == Some(client.id))
                    .then_some(0),
                })
                .collect(),
        };
        let reported = tick_with(content, &mut state, &input, world, stepper).unwrap();

        for event in &reported {
            if matches!(
                &event.kind,
                TickEventKind::Phase {
                    to: TurnPhase::Active,
                    ..
                }
            ) {
                active_since = Some(event.tick);
            }
        }
        events.extend(reported);
        hashes.push(state_hash(&state));
        inputs.push(input);
    }
    Recorded {
        initial,
        inputs,
        hashes,
        last: state,
        events,
    }
}

/// Counts the events `pick` accepts.
fn count(events: &[TickEvent], pick: impl Fn(&TickEventKind) -> bool) -> usize {
    events.iter().filter(|event| pick(&event.kind)).count()
}

/// A single-field edit of a state.
type Change = Box<dyn Fn(&mut MatchState)>;

/// The MVP content with a hundred rounds of ammunition: `SingleCannon` bots start with 5 and no script
/// refills them (`script:base/server/weapons/singlecannon.cs:242`), so after ten turns the scripted match
/// below would only watch the clock run out.
fn rich_content() -> ContentPack {
    let mut content = content();

    content
        .weapons
        .get_mut("SingleCannon")
        .unwrap()
        .ammo
        .initial = 100;
    content
}

/// The MVP world of `content`.
fn world_of(content: &ContentPack) -> MissionAreaWorld {
    MissionAreaWorld::new(content.maps["world_1"].mission_area)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// INV-NET-002, T-045 oracle: a 10 000-tick sync test. After every tick the state is rolled back one tick and
/// the tick is re-simulated; the state, its hash and its events equal the first run's, and the whole run's
/// hashes equal those of a run that never rolled back. The match covers turns, shots, two kills (scores,
/// death timers, both respawn paths) and wind rolls.
fn inv_net_002_rolling_back_one_tick_every_tick_keeps_the_hashes_equal_for_10000_ticks() {
    let content = rich_content();
    let world = world_of(&content);
    let stepper = KillOnTurns {
        inner: FixedFlight { flight_ms: 0 },
        turns: &[5, 14],
    };
    let reference = recorded_match(&content, &world, &stepper, 10_000, [11, 12]);

    // The scenario is rich enough to mean something.
    assert_eq!(reference.last.tick, 10_000);
    assert_eq!(
        reference.last.run_stage,
        RunStage::Running,
        "the match is still on after 10 000 ticks"
    );
    assert!(
        reference.last.turn.turn_num >= 20,
        "turn {}",
        reference.last.turn.turn_num
    );
    assert_eq!(
        count(&reference.events, |kind| matches!(
            kind,
            TickEventKind::Game(GameEvent::Killed { .. })
        )),
        2
    );
    assert!(
        count(&reference.events, |kind| matches!(
            kind,
            TickEventKind::Game(GameEvent::ShotFired { .. })
        )) >= 25
    );
    assert!(
        count(&reference.events, |kind| matches!(
            kind,
            TickEventKind::Game(GameEvent::Spawned { .. })
        )) >= 4,
        "two at the start and a respawn for each kill"
    );

    let report = sync_test(
        &content,
        &reference.initial,
        &reference.inputs,
        1,
        &world,
        &stepper,
    )
    .unwrap();

    assert_eq!(report.hashes, reference.hashes);
    assert_eq!(report.resimulated_ticks, 10_000);
    assert_eq!(*report.hashes.last().unwrap(), GOLDEN_HASH_10000);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// INV-NET-002, T-047: the 10 000-tick sync test with the real projectile stepper. Shells launch from the
/// muzzle, fall onto a flat ground plane, explode, hurt the bots near them (the shooter included), push them
/// and kill; rolling back one tick every tick keeps every hash equal, so the stepper holds no hidden state.
fn inv_net_002_the_ballistic_stepper_holds_no_hidden_state_for_10000_ticks() {
    let mut content = rich_content();

    // T-106: a pushed bot is `Moving` and cannot fire (`stateTransitionOnMoving`). On this flat plane nothing slows a
    // pushed bot (its velocity stays at about 13 u/s for the rest of the run), so with the push on, the first explosion
    // would leave both bots `Moving` for good and the match would stop shooting. The push is off here; damage, kills
    // and the stepper's state are what this test is about (the push has its own tests in `flight.rs`/`damage.rs`).
    content
        .weapons
        .get_mut("SingleCannon")
        .unwrap()
        .projectile
        .radius_impulse = 0.0;
    let area = content.maps["world_1"].mission_area;
    let world = FlatWorld::new(area, 60.0);
    let reference = recorded_match(&content, &world, &BallisticFlight, 10_000, [31, 32]);
    let seen = |pick: fn(&GameEvent) -> bool| {
        count(
            &reference.events,
            |kind| matches!(kind, TickEventKind::Game(game) if pick(game)),
        )
    };

    assert!(seen(|event| matches!(event, GameEvent::Explosion { .. })) >= 10);
    assert!(seen(|event| matches!(event, GameEvent::Damaged { .. })) >= 10);
    assert!(seen(|event| matches!(event, GameEvent::Killed { .. })) >= 1);
    let report = sync_test(
        &content,
        &reference.initial,
        &reference.inputs,
        1,
        &world,
        &BallisticFlight,
    )
    .unwrap();

    assert_eq!(report.hashes, reference.hashes);
    assert_eq!(report.resimulated_ticks, 10_000);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// INV-NET-002: a deeper rollback (7 ticks, the ring of `window + 1` slots of ADR 0006) over a match that
/// reaches the verdict, `endMission` and the next game also re-simulates identically.
fn inv_net_002_deep_rollback_through_the_verdict_and_the_next_game() {
    let content = rich_content();
    let world = world_of(&content);
    let stepper = KillOnTurns {
        inner: FixedFlight { flight_ms: 0 },
        turns: &[3, 6, 9],
    };
    let reference = recorded_match(&content, &world, &stepper, 3500, [21, 22]);

    assert_eq!(reference.last.run_stage, RunStage::Running);
    assert_eq!(
        count(&reference.events, |kind| matches!(
            kind,
            TickEventKind::MissionEnded
        )),
        1
    );
    assert_eq!(
        count(&reference.events, |kind| matches!(
            kind,
            TickEventKind::Game(GameEvent::GameOver { .. })
        )),
        1
    );
    let report = sync_test(
        &content,
        &reference.initial,
        &reference.inputs,
        7,
        &world,
        &stepper,
    )
    .unwrap();

    assert_eq!(report.hashes, reference.hashes);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The sync test bites: a stepper that keeps hidden state (a counter outside `MatchState`) is caught as a
/// desync at the first tick that reads it.
fn the_sync_test_catches_state_kept_outside_the_match_state() {
    /// A stepper that breaks the rule: its flight time depends on how often it was called.
    struct Impure(Cell<u32>);

    impl ProjectileStep for Impure {
        /// Spawns with a velocity that depends on the call count.
        fn fire(
            &self,
            ctx: &mut Ctx<'_>,
            state: &mut MatchState,
            shot: &Shot,
            now: u32,
        ) -> Result<(), SimError> {
            FixedFlight { flight_ms: 0 }.fire(ctx, state, shot, now)?;
            self.0.set(self.0.get() + 1);
            if let Some(projectile) = state.projectiles.last_mut() {
                projectile.velocity[0] = f32::from(u16::try_from(self.0.get()).unwrap_or(u16::MAX));
            }
            Ok(())
        }

        /// Keeps projectiles for one tick so the velocity reaches the hash.
        fn step(
            &self,
            ctx: &mut Ctx<'_>,
            state: &mut MatchState,
            now: u32,
        ) -> Result<Vec<RemovedProjectile>, SimError> {
            FixedFlight { flight_ms: 33 }.step(ctx, state, now)
        }
    }

    let content = content();
    let world = world_of(&content);
    let reference = recorded_match(
        &content,
        &world,
        &FixedFlight { flight_ms: 33 },
        1200,
        [31, 32],
    );
    let error = sync_test(
        &content,
        &reference.initial,
        &reference.inputs,
        1,
        &world,
        &Impure(Cell::new(0)),
    )
    .unwrap_err();

    assert!(matches!(error, SimError::Desync { .. }), "{error:?}");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// INV-DATA-001: `tick` is a function of `(content, state, inputs)` and the stateless world and stepper: two
/// runs from clones of the same state, with the same inputs, end in equal states and report equal events;
/// another seed does not.
fn inv_data_001_tick_is_a_function_of_content_state_and_inputs() {
    let content = content();
    let world = world_of(&content);
    let stepper = FixedFlight { flight_ms: 0 };
    let first = recorded_match(&content, &world, &stepper, 1500, [41, 42]);
    let second = recorded_match(&content, &world, &stepper, 1500, [41, 42]);
    let other = recorded_match(&content, &world, &stepper, 1500, [41, 43]);

    assert_eq!(first.last, second.last);
    assert_eq!(first.events, second.events);
    assert_eq!(first.hashes, second.hashes);
    assert_ne!(first.hashes.last(), other.hashes.last());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The hash covers every field: it is equal for equal states and changes for each single-field change
/// (including a float's sign bit, a counter and a schedule).
fn the_state_hash_covers_every_field() {
    let sim = Sim::new(&[1, 2], [1, 2]);
    let base = state_hash(&sim.state);

    assert_eq!(base, state_hash(&sim.state.clone()));
    let changes: Vec<(&str, Change)> = vec![
        (
            "first person",
            Box::new(|state| state.bots[0].first_person = true),
        ),
        (
            "head angles",
            Box::new(|state| state.bots[0].eye_angles = Some([0.1, 0.2])),
        ),
        (
            "reload socket",
            Box::new(|state| state.bots[0].image.at_reload_socket = true),
        ),
        ("tick", Box::new(|state| state.tick += 1)),
        ("rng counter", Box::new(|state| state.rng.wind += 1)),
        ("score", Box::new(|state| state.clients[1].score -= 1)),
        (
            "position bits",
            Box::new(|state| {
                state.bots[0].position[2] = f32::from_bits(state.bots[0].position[2].to_bits() ^ 1);
            }),
        ),
        (
            "sign of zero",
            Box::new(|state| state.bots[0].velocity[0] = -0.0),
        ),
        (
            "schedule",
            Box::new(|state| state.schedules.next_turn = Some(4001)),
        ),
        (
            "phase",
            Box::new(|state| state.turn.phase = TurnPhase::Over),
        ),
        (
            "inventory",
            Box::new(|state| state.bots[1].inventory[1].count -= 1),
        ),
        (
            "content version",
            Box::new(|state| state.content_version.push('x')),
        ),
        ("order", Box::new(|state| state.playing_order.reverse())),
        ("option", Box::new(|state| state.winner_team = Some(1))),
    ];

    for (name, change) in &changes {
        let mut state = sim.state.clone();

        change(&mut state);
        assert_ne!(
            state_hash(&state),
            base,
            "changing `{name}` must change the hash"
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// ADR 0006 / ADR 0011: the ring saves with `clone_from` into `window + 1` preallocated slots and restores
/// exactly; a tick older than the window is refused rather than answered wrongly.
fn the_snapshot_ring_restores_exact_states_and_refuses_old_ones() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let mut ring = SnapshotRing::new(3, &sim.state);
    let mut saved = vec![sim.state.clone()];

    ring.save(&sim.state);
    for _ in 0..5 {
        sim.step(&[]);
        ring.save(&sim.state);
        saved.push(sim.state.clone());
    }
    let mut target = sim.state.clone();

    for (tick, expected) in saved.iter().enumerate().skip(2) {
        ring.restore(u32::try_from(tick).unwrap(), &mut target)
            .unwrap();
        assert_eq!(&target, expected);
    }
    assert_eq!(
        ring.restore(1, &mut target),
        Err(SimError::SnapshotMissing(1))
    );
    assert_eq!(
        ring.restore(9, &mut target),
        Err(SimError::SnapshotMissing(9))
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Never lets the helpers above go unused if the scenario shrinks: the client lookup works on the last
/// state of a recorded match.
fn recorded_matches_end_with_consistent_clients() {
    let content = content();
    let world = world_of(&content);
    let reference = recorded_match(&content, &world, &FixedFlight { flight_ms: 0 }, 600, [1, 2]);

    for id in 0..2_u8 {
        let owner = client(&reference.last, id).unwrap();

        assert!(
            owner
                .bots
                .iter()
                .all(|bot_id| bot(&reference.last, *bot_id).is_some())
        );
    }
}

/// A log sink that keeps every line.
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
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `docs/architecture/logging.md`: diagnostics go through `botzin-log`, scope `sim.*`, stamped with the
/// simulation millisecond (here read as epoch milliseconds) and never with a wall clock: the first turn's
/// `Starting` is logged at 4000 ms.
fn diagnostics_go_through_botzin_log_stamped_with_simulation_time() {
    let _log_guard = LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let sink = std::sync::Arc::new(Capture(std::sync::Mutex::new(Vec::new())));

    botzin_log::logger::set_color_mode(botzin_log::ColorMode::None);
    botzin_log::logger::set_sink(sink.clone());
    botzin_log::logger::configure("sim.turn:debug");
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(4000);
    botzin_log::logger::configure("error");
    let lines = sink
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();

    assert!(
        lines.iter().any(|line| line
            .starts_with("1970-01-01T00:00:04.000Z [debug] [sim.turn] phase")
            && line.contains("to: \"Starting\"")),
        "{lines:?}"
    );
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// T-125: count all allocations made by the golden match's ticks on the current thread.
#[expect(
    clippy::print_stdout,
    reason = "the oracle requires the allocation count in test output"
)]
fn golden_match_tick_allocations() {
    let _log_guard = LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let content = rich_content();
    let world = world_of(&content);
    let stepper = KillOnTurns {
        inner: FixedFlight { flight_ms: 0 },
        turns: &[5, 14],
    };
    let reference = recorded_match(&content, &world, &stepper, 10_000, [11, 12]);
    let mut warm = reference.initial.clone();
    for input in &reference.inputs {
        drop(tick_with(&content, &mut warm, input, &world, &stepper).unwrap());
    }
    let mut state = reference.initial.clone();
    let mut buffers = crate::tick::TickBuffers::new(256, 256, 128);
    state.projectiles.reserve(32);
    state.items.reserve(4);
    for client in &mut state.clients {
        client.parked_bots.reserve(client.bots.len());
    }
    let mut allocations = 0;
    for input in &reference.inputs {
        let measured = allocation_counter::measure(|| {
            crate::tick::tick_with(&content, &mut state, input, &world, &stepper, &mut buffers)
                .unwrap();
        });
        allocations += measured.count_total;
    }
    println!("golden match: {allocations} allocations over 10000 ticks after warm-up");
    assert_eq!(state_hash(&state), GOLDEN_HASH_10000);
    assert_eq!(allocations, 0);
}

#[test]
/// ADR 0020 row A: report off-lattice input but not a decoded angle on the lattice.
fn off_lattice_input_reports_a_clamp_event() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let mut input = sim.inputs(&[]);
    input.inputs[0].axes[1] = 5.0;
    let mut buffers = crate::tick::TickBuffers::new(32, 64, 32);
    crate::tick::tick_with(
        &sim.content,
        &mut sim.state,
        &input,
        &sim.world,
        &FixedFlight { flight_ms: 0 },
        &mut buffers,
    )
    .unwrap();
    assert!(
        buffers
            .events
            .iter()
            .any(|event| matches!(event.kind, TickEventKind::InputClamped { client_id: 0 }))
    );
    input.tick += 1;
    input.inputs[0].axes[1] = 1.0;
    input.inputs[0].yaw = crate::collide::store(13.0 * 0.000_095_873_799_242_852_57);
    crate::tick::tick_with(
        &sim.content,
        &mut sim.state,
        &input,
        &sim.world,
        &FixedFlight { flight_ms: 0 },
        &mut buffers,
    )
    .unwrap();
    assert!(
        !buffers
            .events
            .iter()
            .any(|event| matches!(event.kind, TickEventKind::InputClamped { .. }))
    );
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// ADR 0020 row A: reporting an off-lattice input uses the caller's storage without allocation.
fn clamp_event_does_not_allocate() {
    let _log_guard = LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let mut input = sim.inputs(&[]);
    input.inputs[0].axes[1] = 5.0;
    let mut buffers = crate::tick::TickBuffers::new(32, 64, 32);
    let measured = allocation_counter::measure(|| {
        crate::tick::tick_with(
            &sim.content,
            &mut sim.state,
            &input,
            &sim.world,
            &FixedFlight { flight_ms: 0 },
            &mut buffers,
        )
        .unwrap();
    });
    assert_eq!(measured.count_total, 0);
    assert!(
        buffers
            .events
            .iter()
            .any(|event| matches!(event.kind, TickEventKind::InputClamped { client_id: 0 }))
    );
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// Ballistic shots and impacts reuse caller-provided scratch as well as the golden tick path.
fn ballistic_match_tick_allocations() {
    let _log_guard = LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut content = rich_content();
    content
        .weapons
        .get_mut("SingleCannon")
        .unwrap()
        .projectile
        .radius_impulse = 0.0;
    let area = content.maps["world_1"].mission_area;
    let world = FlatWorld::new(area, 60.0);
    let reference = recorded_match(&content, &world, &BallisticFlight, 10_000, [31, 32]);
    let mut state = reference.initial.clone();
    state.projectiles.reserve(256);
    state.items.reserve(4);
    for client in &mut state.clients {
        client.parked_bots.reserve(client.bots.len());
    }
    let mut buffers = crate::tick::TickBuffers::new(256, 256, 128);
    let mut allocations = 0;
    for input in &reference.inputs {
        let measured = allocation_counter::measure(|| {
            crate::tick::tick_with(
                &content,
                &mut state,
                input,
                &world,
                &BallisticFlight,
                &mut buffers,
            )
            .unwrap();
        });
        allocations += measured.count_total;
    }
    assert_eq!(state, reference.last);
    assert_eq!(allocations, 0);
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// Terrain contact and swept movement use caller-provided collision scratch.
fn terrain_movement_ticks_do_not_allocate() {
    let _log_guard = LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let content = rich_content();
    let world = super::statics::terrain(&content.maps["world_1"]);
    let (mut state, _) =
        start_match(&content, &world, &config([11, 12]), &setups(&[1, 2])).unwrap();
    let mut buffers = crate::tick::TickBuffers::new(256, 256, 128);
    let mut input = TickInputs {
        tick: 0,
        inputs: state
            .clients
            .iter()
            .map(|client| botzin_game_schema::input::ClientInput {
                client_id: client.id,
                axes: [0.0, 1.0, 0.0],
                yaw: 0.0,
                pitch: 0.0,
                fire: false,
                jump: false,
                first_person: false,
                free_look: false,
                equip_slot: None,
            })
            .collect(),
    };
    let mut allocations = 0;
    for tick in 1..=1000 {
        input.tick = tick;
        let measured = allocation_counter::measure(|| {
            crate::tick::tick_with(
                &content,
                &mut state,
                &input,
                &world,
                &BallisticFlight,
                &mut buffers,
            )
            .unwrap();
        });
        allocations += measured.count_total;
    }
    assert_eq!(allocations, 0);
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// Movement against static shape faces uses the same reusable collision storage.
fn static_movement_ticks_do_not_allocate() {
    let _log_guard = LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let content = super::statics::slab_content();
    let world = super::statics::slab_world(&content);
    let (mut state, _) =
        start_match(&content, &world, &config([11, 12]), &setups(&[1, 2])).unwrap();
    let mut buffers = crate::tick::TickBuffers::new(256, 256, 128);
    let mut input = TickInputs {
        tick: 0,
        inputs: state
            .clients
            .iter()
            .map(|client| botzin_game_schema::input::ClientInput {
                client_id: client.id,
                axes: [0.0, 1.0, 0.0],
                yaw: 0.0,
                pitch: 0.0,
                fire: false,
                jump: false,
                first_person: false,
                free_look: false,
                equip_slot: None,
            })
            .collect(),
    };
    let mut allocations = 0;
    for tick in 1..=1000 {
        input.tick = tick;
        let measured = allocation_counter::measure(|| {
            crate::tick::tick_with(
                &content,
                &mut state,
                &input,
                &world,
                &BallisticFlight,
                &mut buffers,
            )
            .unwrap();
        });
        allocations += measured.count_total;
    }
    assert_eq!(allocations, 0);
}

#[test]
/// Repeated matches return transient text buffers to the caller after the mission restart.
fn text_pool_returns_to_baseline_after_restart() {
    let content = rich_content();
    let world = world_of(&content);
    let stepper = KillOnTurns {
        inner: FixedFlight { flight_ms: 0 },
        turns: &[3, 6, 9],
    };
    let reference = recorded_match(&content, &world, &stepper, 3500, [21, 22]);
    let mut state = reference.initial.clone();
    let mut buffers = crate::tick::TickBuffers::new(256, 256, 128);
    let baseline = buffers.free_strings();
    let mut ended = false;
    for input in &reference.inputs {
        crate::tick::tick_with(&content, &mut state, input, &world, &stepper, &mut buffers)
            .unwrap();
        if ended {
            assert_eq!(buffers.free_strings(), baseline);
            return;
        }
        ended = buffers
            .events
            .iter()
            .any(|event| event.kind == TickEventKind::MissionEnded);
    }
    panic!("the fixture did not reach a mission restart");
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// T-305: `SnapshotRing::save` and `restore` copy into storage that already holds a state, so once every slot and the
/// restore target have held the golden match's states (a first pass), a second pass over the same 10 000 ticks
/// allocates nothing. Each tick saves its state and restores the one saved `WINDOW` ticks earlier, as a rollback session
/// does.
#[expect(
    clippy::print_stdout,
    reason = "the oracle requires the allocation count in test output"
)]
fn snapshot_ring_save_and_restore_allocate_nothing_once_warm() {
    let _log_guard = LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let content = rich_content();
    let world = world_of(&content);
    let stepper = KillOnTurns {
        inner: FixedFlight { flight_ms: 0 },
        turns: &[5, 14],
    };
    let reference = recorded_match(&content, &world, &stepper, 10_000, [11, 12]);
    let window = crate::net::delay::WINDOW;
    let mut ring = SnapshotRing::new(usize::try_from(window).unwrap(), &reference.initial);
    let mut target = reference.initial.clone();
    let mut buffers = crate::tick::TickBuffers::new(256, 256, 128);
    let mut counts = [0_u64; 2];
    let mut busy_ticks = 0_u32;

    for pass in 0..2 {
        let mut state = reference.initial.clone();

        ring.save(&state);
        counts = [0, 0];
        busy_ticks = 0;
        for input in &reference.inputs {
            crate::tick::tick_with(&content, &mut state, input, &world, &stepper, &mut buffers)
                .unwrap();
            let back = state.tick.saturating_sub(window);
            let save = allocation_counter::measure(|| ring.save(&state));
            let restore = allocation_counter::measure(|| ring.restore(back, &mut target).unwrap());

            counts[0] += save.count_total;
            counts[1] += restore.count_total;
            busy_ticks += u32::from(save.count_total + restore.count_total > 0);
            if pass == 1 {
                assert_eq!(target.tick, back);
            }
        }
        assert_eq!(state, reference.last);
    }
    println!(
        "snapshot ring over 10000 ticks after warm-up: save {} allocations, restore {} allocations, {busy_ticks} ticks with any",
        counts[0], counts[1]
    );
    assert_eq!(counts, [0, 0]);
}
