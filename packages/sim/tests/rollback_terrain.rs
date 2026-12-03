//! T-111: the 10 000-tick rollback and determinism test with the explosion impulse on, over `TerrainWorld`.
//!
//! `sync.rs` runs its real-stepper match on `FlatWorld` with the push off (T-106): `FlatWorld` has no collision
//! model, so a pushed bot would never be integrated or damped there. `TerrainWorld` has one, so the push moves a
//! bot, `update_move` slows it, and the `Moving` image state toggles. This test asserts that, with the impulse on,
//! rolling back one tick every tick keeps every hash equal to a run that never rolled back (INV-NET-002), and that
//! two runs of the same inputs agree (INV-DATA-001).
//!
//! It reads `work/assets/data/missions/world_1.ter` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging), so it runs
//! on the host only and is `#[ignore]`d in a clean checkout. Run it with
//! `cargo test -p botzin-sim --test rollback_terrain -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

mod tick_support;

use tick_support::tick_with;

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{MatchSettings, MatchState, TurnPhase};
use botzin_sim::access::turn_client_id;
use botzin_sim::events::{TickEvent, TickEventKind};
use botzin_sim::flight::BallisticFlight;
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::terrain_world::TerrainWorld;

/// The MVP content pack.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Ticks of the match.
const TICKS: u32 = 10_000;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// One recorded run: the inputs, the hash after every tick, the events and what the push did.
struct Run {
    /// The state at tick 0.
    initial: MatchState,
    /// The inputs of every tick.
    inputs: Vec<TickInputs>,
    /// The hash after every tick.
    hashes: Vec<u64>,
    /// Every event.
    events: Vec<TickEvent>,
    /// Ticks at which some bot had a non-zero velocity.
    ticks_moving: u32,
    /// Ticks at which a bot's `Moving` image flag was set.
    moving_flag_ticks: u32,
}

/// Plays [`TICKS`] ticks: the active client holds the trigger for 12 ticks starting 2 ticks into its turn, and
/// aims a little differently every turn (pitch and yaw from the turn number) so shells land at varied distances.
fn play(content: &ContentPack, world: &TerrainWorld, seed: [u32; 2]) -> Check<Run> {
    let clients: Vec<ClientSetup> = (0_u8..2)
        .map(|id| ClientSetup {
            id,
            team: id + 1,
            is_admin: id == 0,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
            cpu: None,
        })
        .collect();
    let config = MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed,
    };
    let (initial, mut events) = start_match(content, world, &config, &clients)?;
    let mut state = initial.clone();
    let mut inputs = Vec::new();
    let mut hashes = Vec::new();
    let mut active_since: Option<u32> = None;
    let mut ticks_moving = 0;
    let mut moving_flag_ticks = 0;

    for _ in 0..TICKS {
        let tick = state.tick + 1;
        let yaw = f32::from(u8::try_from(state.turn.turn_num % 7)?) * 0.9;
        let pitch = 0.2 + f32::from(u8::try_from(state.turn.turn_num % 5)?) * 0.15;
        let active = turn_client_id(&state);
        let firing = match (state.turn.phase, active_since, active) {
            (TurnPhase::Active, Some(since), Some(id))
                if (since + 2..since + 14).contains(&tick) =>
            {
                Some(id)
            }
            _ => None,
        };
        let input = TickInputs {
            tick,
            inputs: state
                .clients
                .iter()
                .map(|client| ClientInput {
                    client_id: client.id,
                    axes: [0.0; 3],
                    yaw,
                    pitch,
                    fire: firing == Some(client.id),
                    jump: false,
                    // Nothing is mounted at spawn: the turn client presses tray key 1 (`EquipItem`) every turn.
                    first_person: false,
                    free_look: false,
                    equip_slot: (matches!(
                        state.turn.phase,
                        TurnPhase::Starting | TurnPhase::Active
                    ) && botzin_sim::tick::active_client(&state) == Some(client.id))
                    .then_some(0),
                })
                .collect(),
        };
        let reported = tick_with(content, &mut state, &input, world, &BallisticFlight)?;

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
        ticks_moving += u32::from(
            state
                .bots
                .iter()
                .any(|bot| bot.velocity.iter().any(|axis| axis.abs() > 0.0)),
        );
        moving_flag_ticks += u32::from(state.bots.iter().any(|bot| bot.image.moving));
        hashes.push(state_hash(&state));
        inputs.push(input);
    }
    Ok(Run {
        initial,
        inputs,
        hashes,
        events,
        ticks_moving,
        moving_flag_ticks,
    })
}

/// How many events `pick` accepts.
fn count(events: &[TickEvent], pick: fn(&GameEvent) -> bool) -> usize {
    events
        .iter()
        .filter(|event| matches!(&event.kind, TickEventKind::Game(game) if pick(game)))
        .count()
}

/// The terrain of `world_1`, placed from the content.
fn terrain(content: &ContentPack) -> Check<TerrainWorld> {
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let parsed = botzin_terrain::parse(&bytes)?;
    let map = content.maps.get("world_1").ok_or("no world_1")?;

    Ok(TerrainWorld::from_content(&parsed, map)?)
}

/// INV-NET-002 and INV-DATA-001 with the explosion impulse on: a rolled-back run, a run that never rolled back and
/// a second run of the same inputs all produce the same 10 000 hashes.
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "The test asserts parity and prints what the scenario exercised"
)]
fn rollback_with_the_explosion_push_on_over_terrain_is_deterministic() -> Check<()> {
    let mut content: ContentPack = serde_json::from_str(CONTENT)?;
    let weapon = content
        .weapons
        .get_mut("SingleCannon")
        .ok_or("no SingleCannon")?;

    // `rich_content` of `sync.rs`: the scripts never refill the 5 rounds a bot starts with.
    weapon.ammo.initial = 100;
    assert!(
        weapon.projectile.radius_impulse > 0.0,
        "the explosion impulse is on: {}",
        weapon.projectile.radius_impulse
    );
    let world = terrain(&content)?;
    let reference = play(&content, &world, [31, 32])?;

    // The scenario means something: explosions hurt and push bots, and a bot is `Moving` for a while.
    let explosions = count(&reference.events, |event| {
        matches!(event, GameEvent::Explosion { .. })
    });
    let damaged = count(&reference.events, |event| {
        matches!(event, GameEvent::Damaged { .. })
    });

    println!(
        "explosions={explosions} damaged={damaged} ticks_moving={} moving_flag_ticks={}",
        reference.ticks_moving, reference.moving_flag_ticks
    );
    assert!(explosions >= 10, "explosions {explosions}");
    assert!(damaged >= 1, "damaged {damaged}");
    assert!(reference.ticks_moving > 0, "no bot ever had a velocity");
    assert!(reference.moving_flag_ticks > 0, "no bot was ever `Moving`");

    // The push is what this run adds: with the impulse off the same inputs give other hashes.
    let mut no_push = content.clone();

    no_push
        .weapons
        .get_mut("SingleCannon")
        .ok_or("no SingleCannon")?
        .projectile
        .radius_impulse = 0.0;
    let quiet = play(&no_push, &world, [31, 32])?;

    assert_ne!(
        quiet.hashes, reference.hashes,
        "the impulse changed nothing"
    );

    let report = sync_test(
        &content,
        &reference.initial,
        &reference.inputs,
        1,
        &world,
        &BallisticFlight,
    )?;

    assert_eq!(report.resimulated_ticks, u64::from(TICKS));
    assert_eq!(report.hashes, reference.hashes, "rollback changed a hash");

    let again = play(&content, &world, [31, 32])?;

    assert_eq!(again.hashes, reference.hashes, "two runs differ");
    assert_eq!(again.events, reference.events, "two runs' events differ");
    assert_eq!(state_hash(&reference.initial), state_hash(&again.initial));
    Ok(())
}
