//! T-047 oracle: the golden shots replayed through the simulation's own `tick_with` and `BallisticFlight`.
//!
//! Each of the eight recorded shots (T-042 golden-1a shots 1-3, T-054 golden-2 shots 1-5, see
//! `docs/research/physics.md` "Golden traces") becomes a match: two clients, the recorded bots at their recorded
//! positions and damage levels, the recorded wind, the shooter's aim as yaw 0 and the pitch of the recorded muzzle
//! vector. The trigger is held for the number of ticks that gives the recorded released power bit for bit (the
//! traces record the power, not the hold time). The only value the sim does not compute is the muzzle point,
//! which the original reads from the animated shape's mount node (`bin:0x4c53c9`, not recovered): the test
//! overwrites the launch position with the recorded `launch` record after `BallisticFlight::fire` and checks the
//! sim's own muzzle estimate and launch velocity against it. Everything after the launch is the sim's: charge,
//! integration, the `MissionArea` counter clamp, the terrain cast, the impact placement, `radiusDamage`, the
//! armour step, the level and the push.
//!
//! Needs `work/` (git-ignored, INV-ORIGINALS-001), so it runs on the host only and is `#[ignore]`d in a clean
//! checkout: `cargo test -p botzin-sim --test flight_golden -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

mod tick_support;

use tick_support::tick_with;

use std::cell::Cell;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::{Attributes, SimMs, Vec3};
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{Life, MatchSettings, MatchState, TurnPhase, WindState};
use botzin_sim::access::{bot, turn_client_id};
use botzin_sim::error::SimError;
use botzin_sim::flight::{BallisticFlight, muzzle_point};
use botzin_sim::projectile::{ProjectileStep, RemovedProjectile, Shot};
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::tick::Ctx;
use botzin_sim::{TickEventKind, world::WorldQuery};

/// The MVP content pack, whose `maps.world_1` carries the terrain placement.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Impact position tolerance in world units (T-071's oracle, `physics.md` "Terrain collision").
const IMPACT_TOLERANCE: f32 = 0.001;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A `0x...` word as an `f32`.
fn float(word: &str) -> Check<f32> {
    Ok(f32::from_bits(word_u32(word)?))
}

/// A `0x...` word as an integer.
fn word_u32(word: &str) -> Check<u32> {
    Ok(u32::from_str_radix(word.trim_start_matches("0x"), 16)?)
}

/// The three floats at `words[at..at + 3]`.
fn vec3(words: &[&str], at: usize) -> Check<Vec3> {
    let word = |i: usize| words.get(i).copied().ok_or("short trace record");

    Ok([
        float(word(at)?)?,
        float(word(at + 1)?)?,
        float(word(at + 2)?)?,
    ])
}

/// One recorded `applyDamage` (the `damage` record).
struct Damage {
    /// The shape's address, naming the bot.
    address: String,
    /// Level before.
    before: f32,
    /// The amount argument.
    amount: f32,
    /// Level after.
    after: f32,
    /// The shape's position at the call.
    position: Vec3,
}

/// One `bot` record: a player read at the first player tick after the fire path.
struct Recorded {
    /// The shape's address.
    address: String,
    /// Position.
    position: Vec3,
    /// Damage level.
    level: f32,
}

/// One recorded shot.
struct Trace {
    /// `trace/shot-n`, for messages.
    name: String,
    /// The shooter's address.
    shooter: String,
    /// The environment wind vector.
    wind: Vec3,
    /// The muzzle vector.
    aim: Vec3,
    /// The released power.
    power: f32,
    /// `bot` records.
    bots: Vec<Recorded>,
    /// `damage` records in call order.
    damages: Vec<Damage>,
    /// Player positions at coverage time.
    coverage: Vec<(String, Vec3)>,
    /// Launch position of the server projectile.
    launch_position: Vec3,
    /// Launch velocity.
    launch_velocity: Vec3,
    /// The dispatched impact position.
    impact: Vec3,
    /// The projectile counter at the impact.
    impact_counter: u32,
}

/// Parses `<trace>/shot-<n>.txt`.
fn trace(dir: &str, n: u32) -> Check<Trace> {
    let path = root().join(format!("work/traces/{dir}/shot-{n}.txt"));
    let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    let mut shooter = None;
    let mut wind = None;
    let mut aim = None;
    let mut power = None;
    let mut bots = Vec::new();
    let mut damages = Vec::new();
    let mut coverage = Vec::new();
    let mut launch = None;
    let mut impact = None;

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        let at = |i: usize| words.get(i).copied().ok_or("short trace record");

        match words.first().copied() {
            Some("shooter") => shooter = Some(at(1)?.to_owned()),
            Some("wind") => wind = Some(vec3(&words, 1)?),
            Some("aim") => aim = Some(vec3(&words, 1)?),
            Some("power") => power = Some(float(at(1)?)?),
            Some("bot") => bots.push(Recorded {
                address: at(1)?.to_owned(),
                position: vec3(&words, 2)?,
                level: float(at(6)?)?,
            }),
            Some("damage") => damages.push(Damage {
                address: at(1)?.to_owned(),
                before: float(at(2)?)?,
                amount: float(at(5)?)?,
                after: float(at(6)?)?,
                position: vec3(&words, 7)?,
            }),
            Some("coverage") => coverage.push((at(1)?.to_owned(), vec3(&words, 2)?)),
            Some("launch") => launch = Some((vec3(&words, 3)?, vec3(&words, 6)?)),
            Some("impact") => impact = Some((vec3(&words, 3)?, word_u32(at(2)?)?)),
            _ => {}
        }
    }
    let (launch_position, launch_velocity) = launch.ok_or("no launch record")?;
    let (impact, impact_counter) = impact.ok_or("no impact record")?;

    Ok(Trace {
        name: format!("{dir}/shot-{n}"),
        shooter: shooter.ok_or("no shooter record")?,
        wind: wind.ok_or("no wind record")?,
        aim: aim.ok_or("no aim record")?,
        power: power.ok_or("no power record")?,
        bots,
        damages,
        coverage,
        launch_position,
        launch_velocity,
        impact,
        impact_counter,
    })
}

/// `world_1`'s terrain placed from the content alone.
fn terrain(pack: &ContentPack) -> Check<TerrainWorld> {
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let parsed = botzin_terrain::parse(&bytes)?;
    let map = pack.maps.get("world_1").ok_or("no world_1 in content")?;

    Ok(TerrainWorld::from_content(&parsed, map)?)
}

/// `BallisticFlight` with the launch position replaced by the recorded one, remembering what the sim computed.
struct RecordedLaunch {
    /// The recorded launch position.
    position: Vec3,
    /// Optional launch velocity read at `onAdd` (golden-3 records the shooter velocity and launch words).
    recorded_velocity: Option<Vec3>,
    /// The launch velocity the sim computed, noted for the comparison (a test probe; the sim holds no such cell).
    velocity: Cell<Vec3>,
}

impl ProjectileStep for RecordedLaunch {
    /// Launches as the sim does, then puts the shell at the recorded position.
    fn fire(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        shot: &Shot,
        now: SimMs,
    ) -> Result<(), SimError> {
        BallisticFlight.fire(ctx, state, shot, now)?;
        for projectile in &mut state.projectiles {
            projectile.position = self.position;
            self.velocity.set(projectile.velocity);
            if let Some(velocity) = self.recorded_velocity {
                projectile.velocity = velocity;
            }
        }
        Ok(())
    }

    /// The sim's own step.
    fn step(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        now: SimMs,
    ) -> Result<Vec<RemovedProjectile>, SimError> {
        BallisticFlight.step(ctx, state, now)
    }
}

/// Inputs for the next tick: only `client` holds the trigger when `fire`.
fn inputs(state: &MatchState, client: u8, fire: bool) -> TickInputs {
    TickInputs {
        tick: state.tick + 1,
        inputs: state
            .clients
            .iter()
            .map(|other| ClientInput {
                client_id: other.id,
                axes: [0.0; 3],
                yaw: 0.0,
                pitch: 0.0,
                fire: fire && other.id == client,
                jump: false,
                // Nothing is mounted at spawn: the turn client presses tray key 1 (`EquipItem`) every turn.
                first_person: false,
                free_look: false,
                equip_slot: (matches!(state.turn.phase, TurnPhase::Starting | TurnPhase::Active)
                    && botzin_sim::tick::active_client(state) == Some(other.id))
                .then_some(0),
            })
            .collect(),
    }
}

/// Two clients with `Bot01Shape` and `SingleCannon`.
fn setups() -> Vec<ClientSetup> {
    (0..2_u8)
        .map(|id| ClientSetup {
            id,
            team: id + 1,
            is_admin: id == 0,
            base_attributes: Attributes {
                st: 0,
                dx: 0,
                iq: 0,
                ht: 0,
            },
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
        })
        .collect()
}

/// A match run to the first `Active` turn, with the shooter's and the other bot's ids and the shooter's client.
struct Start {
    /// The state.
    state: MatchState,
    /// The active client.
    client: u8,
    /// Its bot.
    shooter: u32,
    /// The other client's bot.
    other: u32,
}

/// Starts the match and runs it to the first `Active` phase.
fn start(content: &ContentPack, world: &dyn WorldQuery) -> Check<Start> {
    let config = MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed: [7, 9],
    };
    let (mut state, _) = start_match(content, world, &config, &setups())?;

    while state.turn.phase != TurnPhase::Active {
        let input = inputs(&state, 0, false);

        let _events = tick_with(content, &mut state, &input, world, &BallisticFlight)?;
        if state.tick >= 2000 {
            return Err("no turn started".into());
        }
    }
    let client = turn_client_id(&state).ok_or("no active client")?;
    let owned = |id: u8| {
        state
            .clients
            .iter()
            .find(|other| other.id == id)
            .and_then(|other| other.bots.first().copied())
    };
    let shooter = owned(client).ok_or("no shooter bot")?;
    let other = owned(1 - client).ok_or("no other bot")?;

    Ok(Start {
        state,
        client,
        shooter,
        other,
    })
}

/// Puts the recorded situation into `start`'s state: bot positions and levels, aim, wind.
fn arrange(content: &ContentPack, begin: &mut Start, trace: &Trace) -> Check<()> {
    let max = content
        .bots
        .get("Bot01Shape")
        .ok_or("no Bot01Shape")?
        .max_damage;
    // The position the shape had when the explosion read it is the damage record's; the `bot` record is read
    // earlier and is stale for a bot that an earlier shot pushed.
    let known = |address: &str| -> Option<(Vec3, f32)> {
        trace
            .damages
            .iter()
            .find(|damage| damage.address == address)
            .map(|damage| (damage.position, damage.before))
            .or_else(|| {
                trace
                    .bots
                    .iter()
                    .find(|recorded| recorded.address == address)
                    .map(|recorded| (recorded.position, recorded.level))
            })
    };
    let others: Vec<&str> = trace
        .bots
        .iter()
        .map(|recorded| recorded.address.as_str())
        .chain(trace.damages.iter().map(|damage| damage.address.as_str()))
        .filter(|address| *address != trace.shooter)
        .collect();
    let other_known = others.first().and_then(|address| known(address));
    // Far from every recorded impact when the trace holds no second bot.
    let (other_position, other_level) = other_known.unwrap_or(([0.0, 0.0, 400.0], 0.0));
    let (shooter_position, shooter_level) = known(&trace.shooter).ok_or("shooter not recorded")?;
    let [_, aim_y, aim_z] = trace.aim;
    let wind_length = botzin_sim::dmath::hypotf(trace.wind[0], trace.wind[1]);
    // The wind vector is a whole speed times a unit direction (`WindState`).
    let speed = (0..=u8::MAX)
        .find(|candidate| (f32::from(*candidate) - wind_length).abs() < 0.01)
        .filter(|speed| *speed != 0)
        .unwrap_or(1);
    let scale = f32::from(speed);

    for (id, position, level) in [
        (begin.shooter, shooter_position, shooter_level),
        (begin.other, other_position, other_level),
    ] {
        let target = bot_mut(&mut begin.state, id).ok_or("bot vanished")?;

        target.position = position;
        target.velocity = [0.0; 3];
        target.damage = level;
        target.yaw = 0.0;
        target.pitch = botzin_sim::dmath::atan2f(aim_z, aim_y);
        if level >= max {
            target.life = Life::Dead;
        }
    }
    // The recorded wind vector is a whole speed times a unit direction.
    begin.state.wind = WindState {
        direction: [trace.wind[0] / scale, trace.wind[1] / scale, 0.0],
        speed,
    };
    begin.state.schedules.wind_change = None;
    Ok(())
}

/// A bot, mutably.
fn bot_mut(state: &mut MatchState, id: u32) -> Option<&mut botzin_game_schema::state::BotState> {
    state.bots.iter_mut().find(|candidate| candidate.id == id)
}

/// What a replay produced.
struct Outcome {
    /// The shooter's released power.
    power: f32,
    /// The sim's own launch position (before the recorded one replaced it) and velocity.
    muzzle: Vec3,
    /// Launch velocity.
    velocity: Vec3,
    /// Where the shell exploded.
    explosion: Vec3,
    /// The shell's counter at the explosion.
    counter: u32,
    /// `Damaged` events in order: bot id and amount.
    damaged: Vec<(u32, f32)>,
    /// Final state.
    state: MatchState,
}

/// Holds the trigger for `hold` ticks, then releases it, and runs until the shell explodes. With `stop_at_fire`,
/// returns as soon as the shell exists (to read the released power).
fn run(
    content: &ContentPack,
    world: &dyn WorldQuery,
    begin: &Start,
    hold: u32,
    launch: Vec3,
    stop_at_fire: bool,
    recorded_velocity: Option<Vec3>,
) -> Check<Option<Outcome>> {
    let mut state = begin.state.clone();
    let stepper = RecordedLaunch {
        position: launch,
        recorded_velocity,
        velocity: Cell::new([0.0; 3]),
    };
    let mut muzzle = None;
    let mut damaged = Vec::new();

    for tick in 0..2000_u32 {
        let input = inputs(&state, begin.client, tick < hold);
        let events = tick_with(content, &mut state, &input, world, &stepper)?;
        let power = bot(&state, begin.shooter)
            .ok_or("bot vanished")?
            .image
            .last_power;

        if muzzle.is_none()
            && let Some(_first) = state.projectiles.first()
        {
            let shooter = bot(&state, begin.shooter).ok_or("bot vanished")?;

            // What the sim computed before the recorded position replaced it.
            muzzle = Some(muzzle_point(shooter.position, shooter.yaw, shooter.pitch));
            if stop_at_fire {
                return Ok(Some(Outcome {
                    power,
                    muzzle: muzzle.unwrap_or_default(),
                    velocity: stepper.velocity.get(),
                    explosion: [0.0; 3],
                    counter: 0,
                    damaged,
                    state,
                }));
            }
        }
        let mut explosion = None;

        for event in events {
            match event.kind {
                TickEventKind::Game(GameEvent::Explosion { position, .. }) => {
                    explosion = Some(position);
                }
                TickEventKind::Game(GameEvent::Damaged { bot_id, amount, .. }) => {
                    damaged.push((bot_id, amount));
                }
                _ => {}
            }
        }
        if let Some(position) = explosion {
            let counter = state.projectiles.first().map_or(0, |shell| shell.counter);

            return Ok(Some(Outcome {
                power,
                muzzle: muzzle.unwrap_or_default(),
                velocity: stepper.velocity.get(),
                explosion: position,
                counter,
                damaged,
                state,
            }));
        }
    }
    Ok(None)
}

/// Euclidean distance.
fn distance(a: Vec3, b: Vec3) -> f32 {
    a.iter()
        .zip(b)
        .map(|(p, q)| (p - q) * (p - q))
        .sum::<f32>()
        .sqrt()
}

/// The ticks that give `power`: the number of `p = min(p + f32(0.3333) * f32(0.032), 1)` steps from 0
/// (`docs/research/physics.md`, "Charge rate"), or `None` for the cap.
fn charge_ticks(power: f32) -> Option<u32> {
    let step = 0.3333_f32 * 0.032_f32;
    let mut current = 0.0_f32;

    for count in 1..=200 {
        current = (current + step).min(1.0);
        if current.to_bits() == power.to_bits() {
            return Some(count);
        }
    }
    None
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
#[expect(
    clippy::print_stderr,
    reason = "the per-shot errors are the oracle's measurement; `cargo test -- --nocapture` shows them"
)]
#[expect(
    clippy::too_many_lines,
    reason = "one scenario: the eight recorded shots, replayed and compared in order"
)]
/// T-047 oracle: all eight golden shots through `tick_with`. The released power equals the recorded one bit for
/// bit; the impact lies within 0.001 of the recorded dispatch point at the recorded counter; the `Damaged`
/// events are the recorded `applyDamage` calls in order, with bit-exact amounts and resulting levels, and the
/// dead target is not hit.
fn golden_shots_replay_through_the_sim_tick() {
    let content: ContentPack = serde_json::from_str(CONTENT).unwrap();
    let world = terrain(&content).unwrap();
    let mut hits = 0;

    for (dir, count) in [("t-042-golden-1a", 3), ("t-054-golden-2", 5)] {
        for n in 1..=count {
            let trace = trace(dir, n).unwrap();
            let mut begin = start(&content, &world).unwrap();

            arrange(&content, &mut begin, &trace).unwrap();
            // The trigger hold is the one input the traces lack: take the hold that gives the recorded power.
            let hold = if let Some(ticks) = charge_ticks(trace.power) {
                (1..=ticks + 2)
                    .find(|hold| {
                        run(
                            &content,
                            &world,
                            &begin,
                            *hold,
                            trace.launch_position,
                            true,
                            None,
                        )
                        .unwrap()
                        .is_some_and(|fired| fired.power.to_bits() == trace.power.to_bits())
                    })
                    .unwrap_or_else(|| {
                        panic!("{}: no hold gives power {}", trace.name, trace.power)
                    })
            } else {
                assert_eq!(trace.power.to_bits(), 1.0_f32.to_bits(), "{}", trace.name);
                120
            };
            if let Some(ticks) = charge_ticks(trace.power) {
                assert!(
                    hold == ticks || hold == ticks + 1,
                    "{}: held {hold} ticks for {ticks} charge ticks",
                    trace.name
                );
            }
            let out = run(
                &content,
                &world,
                &begin,
                hold,
                trace.launch_position,
                false,
                None,
            )
            .unwrap()
            .unwrap_or_else(|| panic!("{}: the shell never exploded", trace.name));
            let impact_error = distance(out.explosion, trace.impact);
            let launch_error = distance(out.velocity, trace.launch_velocity);
            let muzzle_error = distance(out.muzzle, trace.launch_position);

            eprintln!(
                "{}: hold {hold}, power {:#010x}, impact error {impact_error:.6}, counter {} (recorded {}), \
                 launch velocity error {launch_error:.6}, muzzle estimate off by {muzzle_error:.4}",
                trace.name,
                out.power.to_bits(),
                out.counter,
                trace.impact_counter
            );
            assert_eq!(out.power.to_bits(), trace.power.to_bits(), "{}", trace.name);
            assert!(
                launch_error < 1e-3,
                "{}: launch velocity {launch_error}",
                trace.name
            );
            // The muzzle estimate is a fit (`flight::muzzle_point`, `HYPOTHESIS`): within 0.15 units of the
            // recorded launch wherever the shooter's position is trustworthy (not golden-2 shot 5, where
            // the shooter's pushed position was not recorded).
            if trace.name != "t-054-golden-2/shot-5" {
                assert!(
                    muzzle_error < 0.15,
                    "{}: muzzle estimate {muzzle_error}",
                    trace.name
                );
            }
            assert!(
                impact_error <= IMPACT_TOLERANCE,
                "{}: impact error {impact_error}",
                trace.name
            );
            assert_eq!(out.counter, trace.impact_counter, "{}: counter", trace.name);
            // Damage: the recorded calls, in order, by bot role.
            let role = |address: &str| {
                if address == trace.shooter {
                    begin.shooter
                } else {
                    begin.other
                }
            };
            let expected: Vec<(u32, f32, f32)> = trace
                .damages
                .iter()
                .map(|damage| (role(&damage.address), damage.amount, damage.after))
                .collect();

            assert_eq!(
                out.damaged.len(),
                expected.len(),
                "{}: damaged {:?}, recorded {} hits",
                trace.name,
                out.damaged,
                expected.len()
            );
            for ((id, amount), (recorded_id, recorded_amount, recorded_after)) in
                out.damaged.iter().zip(&expected)
            {
                let after = bot(&out.state, *id).unwrap().damage;

                eprintln!(
                    "    bot {id}: amount {amount} (recorded {recorded_amount}), level {after} (recorded {recorded_after})"
                );
                assert_eq!(id, recorded_id, "{}: order of hits", trace.name);
                assert_eq!(
                    amount.to_bits(),
                    recorded_amount.to_bits(),
                    "{}: amount",
                    trace.name
                );
                assert_eq!(
                    after.to_bits(),
                    recorded_after.to_bits(),
                    "{}: level",
                    trace.name
                );
                hits += 1;
            }
            // A target already dead (level at the maximum) takes nothing: the sim lists it and `Armor::Damage`
            // ignores it, so the recorded trace has no call for it and neither does the sim.
            if let Some(dead) =
                bot(&begin.state, begin.other).filter(|other| other.life == Life::Dead)
            {
                assert!(
                    out.damaged.iter().all(|(id, _)| *id != dead.id),
                    "{}: the dead bot was damaged",
                    trace.name
                );
            }
            // The push: every damaged bot with an explosion in range was pushed and credits the shooter.
            for (id, _) in &out.damaged {
                let pushed = bot(&out.state, *id).unwrap();

                assert_eq!(
                    pushed.last_impulse_client,
                    Some(begin.client),
                    "{}",
                    trace.name
                );
                assert!(
                    pushed.velocity.iter().any(|axis| *axis != 0.0),
                    "{}",
                    trace.name
                );
            }
        }
    }
    assert_eq!(hits, 8);
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
#[expect(
    clippy::print_stderr,
    reason = "the per-shot oracle reports the recorded comparison"
)]
/// Golden-3: all recorded damage calls through the actual sim tick, including direct and blocked hits.
#[expect(
    clippy::too_many_lines,
    reason = "one six-shot parity scenario with each recorded damage call"
)]
fn golden_three_damage_replays_through_tick() {
    let content: ContentPack = serde_json::from_str(CONTENT).unwrap();
    let terrain = terrain(&content).unwrap();
    let map = content
        .maps
        .get("world_1")
        .unwrap_or_else(|| panic!("no world_1"));
    let mut keys: Vec<&str> = map.statics.iter().map(|s| s.shape.as_str()).collect();
    keys.sort_unstable();
    keys.dedup();
    let files: Vec<_> = keys
        .iter()
        .map(|key| {
            (
                *key,
                fs::read(root().join("work/assets/data/shapes").join(key)).unwrap(),
            )
        })
        .collect();
    let library =
        ShapeLibrary::parse(files.iter().map(|(key, bytes)| (*key, bytes.as_slice()))).unwrap();
    let world = StaticsWorld::from_content(terrain, map, &library).unwrap();
    let mut count = 0;
    for n in 1..=6 {
        let trace = trace("t-072-golden-3", n).unwrap();
        let mut begin = start(&content, &world).unwrap();
        let arrangement = trace;
        arrange(&content, &mut begin, &arrangement).unwrap();
        // Coverage reads are taken at the explosion, unlike the earlier bot reads.
        for (address, position) in &arrangement.coverage {
            let id = if *address == arrangement.shooter {
                begin.shooter
            } else if arrangement.bots.iter().any(|b| b.address == *address) {
                begin.other
            } else {
                continue;
            };
            bot_mut(&mut begin.state, id).unwrap().position = *position;
        }
        let out = run(
            &content,
            &world,
            &begin,
            120,
            arrangement.launch_position,
            false,
            Some(arrangement.launch_velocity),
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            out.counter, arrangement.impact_counter,
            "{}",
            arrangement.name
        );
        assert!(
            distance(out.explosion, arrangement.impact) <= IMPACT_TOLERANCE,
            "{}: impact {:?} vs {:?}",
            arrangement.name,
            out.explosion,
            arrangement.impact
        );
        let expected: Vec<_> = arrangement
            .damages
            .iter()
            .map(|d| {
                (
                    if d.address == arrangement.shooter {
                        begin.shooter
                    } else {
                        begin.other
                    },
                    d.amount,
                )
            })
            .collect();
        assert_eq!(
            out.damaged.len(),
            expected.len(),
            "{}: {:?} vs {:?}",
            arrangement.name,
            out.damaged,
            expected
        );
        for ((id, amount), (expected_id, expected_amount)) in out.damaged.iter().zip(&expected) {
            assert_eq!(
                (*id, amount.to_bits()),
                (*expected_id, expected_amount.to_bits()),
                "{}",
                arrangement.name
            );
            count += 1;
        }
        for damage in &arrangement.damages {
            let id = if damage.address == arrangement.shooter {
                begin.shooter
            } else {
                begin.other
            };
            if arrangement
                .damages
                .iter()
                .rev()
                .find(|last| last.address == damage.address)
                .is_some_and(|last| std::ptr::eq(last, damage))
            {
                assert_eq!(
                    bot(&out.state, id).unwrap().damage.to_bits(),
                    damage.after.to_bits(),
                    "{}: final level",
                    arrangement.name
                );
            }
        }
        eprintln!("{}: {} damage calls", arrangement.name, expected.len());
    }
    assert_eq!(count, 6);
}
