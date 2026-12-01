//! The C-ABI session of T-059: a whole match driven through the surface the shell uses, with the snapshots read
//! back by the reference reader of `botzin-snapshot`. Scenario times are the exact simulation milliseconds of
//! `research/game-rules.md`; the projectile is the real [`crate::flight::BallisticFlight`] (T-047).

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::{EntityKind, RenderSnapshot};
use botzin_game_schema::state::{ImageStateName, TurnPhase};
use botzin_input_codec::encode_tick_inputs;
use botzin_snapshot::{ContentIndex, read};
use botzin_terrain::CELLS;

use super::harness::TICK_MS;
use crate::ffi::{
    Session, botzin_sim_alloc, botzin_sim_create, botzin_sim_dealloc, botzin_sim_error,
    botzin_sim_free, botzin_sim_snapshot, botzin_sim_snapshot_len, botzin_sim_snapshot_ptr,
    botzin_sim_state_hash, botzin_sim_step, botzin_sim_tick, botzin_sim_tick_ms,
};

/// The MVP content document.
const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");

/// Two clients on opposite teams, `Bot01Shape` with `SingleCannon`, the default 15 s clock.
const SETUP: &str = r#"{"mapId":"world_1","seed":[1,2],"settings":{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true},"clients":[{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]},{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}]}"#;

/// A flat `.ter` v3 file, the same synthetic one as `botzin-terrain`'s tests: every height 0, one material.
fn flat_terrain() -> Vec<u8> {
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, CELLS * 2));
    bytes.extend(std::iter::repeat_n(0x80, CELLS));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, CELLS));
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// A session over the fixture content and the flat terrain.
fn session() -> Session {
    let created = Session::create(CONTENT.as_bytes(), &flat_terrain(), SETUP.as_bytes());

    assert_eq!(created.error(), 0);
    created
}

/// A session and the reader state that follows its snapshots.
struct Drive {
    /// The match.
    session: Session,
    /// Content key positions.
    index: ContentIndex,
    /// The last decoded snapshot.
    last: Option<RenderSnapshot>,
}

impl Drive {
    /// A fresh drive.
    fn new() -> Self {
        Self {
            session: session(),
            index: ContentIndex::from_content_json(CONTENT).unwrap(),
            last: None,
        }
    }

    /// A fresh local sandbox drive for the debug commands.
    fn sandbox() -> Self {
        let setup = SETUP.replacen('{', r#"{"type":"sandbox","#, 1);
        let created = Session::create(CONTENT.as_bytes(), &flat_terrain(), setup.as_bytes());

        assert_eq!(created.error(), 0);
        Self {
            session: created,
            index: ContentIndex::from_content_json(CONTENT).unwrap(),
            last: None,
        }
    }

    /// Writes and decodes the snapshot of the current tick.
    fn snapshot(&mut self, alpha: f32) -> RenderSnapshot {
        assert_eq!(self.session.snapshot(alpha), 0);
        let decoded = read(
            self.session.snapshot_bytes(),
            &self.index,
            self.last.as_ref(),
        )
        .unwrap();

        self.last = Some(decoded.clone());
        decoded
    }

    /// Steps one tick with `fire` held by every client (the simulation counts only the active client's).
    fn step(&mut self, fire: bool) {
        let tick = self.session.state().unwrap().tick + 1;
        let inputs = TickInputs {
            tick,
            inputs: (0..2)
                .map(|client_id| ClientInput {
                    client_id,
                    axes: [0.0; 3],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire,
                    jump: false,
                    // `Player::equipItem` runs for the turn client while it controls its bot; nothing is mounted at
                    // spawn (`script:base/server/weapon.cs:53`).
                    first_person: false,
                    free_look: false,
                    equip_slot: self
                        .last
                        .as_ref()
                        .filter(|snapshot| {
                            matches!(snapshot.hud.phase, TurnPhase::Starting | TurnPhase::Active)
                        })
                        .map(|_| 0),
                })
                .collect(),
        };

        assert_eq!(self.session.step(&encode_tick_inputs(&inputs).unwrap()), 0);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A match through the session: `Pending` at tick 0, `Starting` when `nextTurn` runs at 4000 ms
/// (`script:base/server/game.cs:396`), `Active` at 6000 ms (`game.cs:273`), the clock counting down from the
/// turn time, and the first snapshot carrying two bots on the ground of the terrain.
fn session_reaches_the_active_phase_at_the_exact_milliseconds() {
    let mut drive = Drive::new();
    let first = drive.snapshot(0.0);

    assert_eq!((first.tick, first.sim_ms), (0, 0));
    assert_eq!(first.hud.phase, TurnPhase::Pending);
    assert_eq!(first.entities.len(), 2);
    assert!(first.entities.iter().all(|entity| {
        entity.kind == EntityKind::Bot
            && entity.def_id == "Bot01Shape"
            && entity.mounted_weapon.is_none()
    }));
    let mut starting = None;
    let mut active = None;

    for _ in 0..400 {
        drive.step(false);
        let snapshot = drive.snapshot(0.0);

        if snapshot.hud.phase == TurnPhase::Starting && starting.is_none() {
            starting = Some(snapshot.sim_ms);
        }
        if snapshot.hud.phase == TurnPhase::Active && active.is_none() {
            active = Some(snapshot.clone());
        }
    }
    let active = active.unwrap();

    assert_eq!(starting, Some(4000));
    assert_eq!(active.sim_ms, 6016, "first tick at or after 6000 ms");
    assert_eq!(active.hud.turn_num, 1);
    assert_eq!(active.hud.round_num, 1);
    assert!(active.hud.turn_client.is_some());
    // The turn clock ends at 4000 + 15000 + 2000 (`game.cs:234`), so 14 984 ms are left at 6016 ms.
    assert_eq!(active.hud.clock_remaining_ms, Some(21_000 - 6016));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// One `SingleCannon` shot, scripted: hold the trigger in `Active`, release it. The image goes
/// `Ready` -> `Power` -> `StartFire`; the turn leaves `Active` for `Releasing` (`onStartFire`), `Flying`
/// (`onFire`) with the projectile entity in the snapshot and the ammunition down by one, then `Ending`, and the
/// next `Starting` belongs to the other client (`game.cs:338`). The shell falls to the flat ground and explodes there.
fn one_scripted_shot_advances_the_turn() {
    let mut drive = Drive::new();
    let mut phases = Vec::new();
    let mut shooter = None;
    let mut held = 0;
    let mut projectile_seen = false;
    let mut states = Vec::new();

    for _ in 0..1200 {
        let fire = held < 10
            && drive
                .last
                .as_ref()
                .is_some_and(|snapshot| snapshot.hud.phase == TurnPhase::Active);

        if fire {
            held += 1;
        }
        drive.step(fire);
        let snapshot = drive.snapshot(0.25);

        if phases.last() != Some(&snapshot.hud.phase) {
            phases.push(snapshot.hud.phase);
        }
        if shooter.is_none() && snapshot.hud.phase == TurnPhase::Active {
            shooter = snapshot.hud.turn_client;
            assert_eq!(snapshot.hud.ammo, Some(5));
        }
        if let Some(bot) = snapshot
            .entities
            .iter()
            .find(|entity| entity.kind == EntityKind::Bot && entity.team.is_some())
            && states.last() != Some(&bot.image_state)
        {
            states.push(bot.image_state);
        }
        if snapshot
            .entities
            .iter()
            .any(|entity| entity.kind == EntityKind::Projectile)
        {
            projectile_seen = true;
            assert_eq!(snapshot.hud.phase, TurnPhase::Flying);
        }
        if phases.len() >= 7 {
            let second = snapshot;

            assert_eq!(second.hud.turn_num, 2);
            assert_ne!(second.hud.turn_client, shooter);
            // Its weapon is mounted by its own `EquipItem` command, sent from this tick on.
            assert_eq!(second.hud.ammo, None, "the other bot has not equipped yet");
            break;
        }
    }
    assert_eq!(
        phases,
        [
            TurnPhase::Pending,
            TurnPhase::Starting,
            TurnPhase::Active,
            TurnPhase::Releasing,
            TurnPhase::Flying,
            TurnPhase::Ending,
            TurnPhase::Starting,
        ]
    );
    assert!(projectile_seen, "the shot is in the snapshot");
    assert!(
        states.contains(&Some(ImageStateName::Power))
            && states.contains(&Some(ImageStateName::StartFire))
            && states.contains(&Some(ImageStateName::Fire)),
        "image states seen: {states:?}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The snapshot is the interpolation input of ADR 0006/0010: `curr` is the latest tick and `prev` the tick
/// before it, `alpha` is the shell's value, and a second snapshot of the same tick carries no tail (the reader
/// keeps the HUD and events) and is otherwise equal.
fn snapshots_carry_prev_curr_alpha_and_skip_the_repeated_tail() {
    let mut drive = Drive::new();

    for _ in 0..3 {
        drive.step(false);
    }
    let first = drive.snapshot(0.0);
    let full = drive.session.snapshot_bytes().len();
    let second = drive.snapshot(0.5);
    let skipped = drive.session.snapshot_bytes().len();

    assert!(skipped < full, "{skipped} < {full}");
    assert_eq!((first.tick, second.tick), (3, 3));
    assert!((second.alpha - 0.5).abs() < f32::EPSILON);
    assert_eq!(first.entities, second.entities);
    assert_eq!(first.hud, second.hud);
    assert_eq!(first.events, second.events);
    // The bots spawn above the flat terrain and fall (T-049): prev and curr differ, and the fall is downward.
    assert!(
        first
            .entities
            .iter()
            .all(|e| e.curr.position[2] < e.prev.position[2])
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A neutral step (length 0) and an encoded empty `TickInputs` give the same match; two sessions with the same
/// inputs write identical bytes (INV-NET-002).
fn same_inputs_give_the_same_bytes() {
    let mut a = session();
    let mut b = session();

    for tick in 1..=200_u32 {
        let bytes = encode_tick_inputs(&TickInputs {
            tick,
            inputs: Vec::new(),
        })
        .unwrap();

        assert_eq!(a.step(&bytes), 0);
        assert_eq!(b.step(&[]), 0);
    }
    assert_eq!(a.snapshot(0.0), 0);
    assert_eq!(b.snapshot(0.0), 0);
    assert_eq!(a.snapshot_bytes(), b.snapshot_bytes());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every failure has its code and none panics: damaged documents, a refused setup, damaged inputs, inputs for
/// the wrong tick, and a step on a session that never started.
fn failures_report_their_codes() {
    let terrain = flat_terrain();

    assert_eq!(Session::create(b"{", &terrain, SETUP.as_bytes()).error(), 1);
    assert_eq!(
        Session::create(CONTENT.as_bytes(), b"nope", SETUP.as_bytes()).error(),
        3
    );
    assert_eq!(
        Session::create(CONTENT.as_bytes(), &terrain, b"[]").error(),
        4
    );
    let unknown = SETUP.replace("world_1", "nowhere");

    assert_eq!(
        Session::create(CONTENT.as_bytes(), &terrain, unknown.as_bytes()).error(),
        5
    );
    let mut dead = Session::create(b"{", &terrain, SETUP.as_bytes());

    assert_eq!(dead.step(&[]), 9);
    assert_eq!(dead.snapshot(0.0), 9);
    assert_eq!(dead.tick_ms(), 0);
    let mut live = session();

    assert_eq!(live.step(&[0xc1]), 6, "0xc1 is not MessagePack");
    let late = encode_tick_inputs(&TickInputs {
        tick: 5,
        inputs: Vec::new(),
    })
    .unwrap();

    assert_eq!(live.step(&late), 7);
    assert_eq!(
        live.state().unwrap().tick,
        0,
        "a failed step changes nothing"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    unsafe_code,
    reason = "the test drives the unsafe C ABI the way the shell does"
)]
/// The exports themselves: buffers through `botzin_sim_alloc`, a handle that is never null, the snapshot and
/// health read through pointers, and the handle released.
fn the_c_abi_round_trips() {
    let terrain = flat_terrain();
    let copy = |bytes: &[u8]| {
        let buffer = botzin_sim_alloc(bytes.len());

        // SAFETY: `buffer` has `bytes.len()` bytes from `botzin_sim_alloc`.
        unsafe { core::ptr::copy_nonoverlapping(bytes.as_ptr(), buffer, bytes.len()) };
        buffer
    };
    let content = copy(CONTENT.as_bytes());
    let ter = copy(&terrain);
    let setup = copy(SETUP.as_bytes());
    // SAFETY: each pointer addresses its length of initialised bytes.
    let handle = unsafe {
        botzin_sim_create(
            content,
            CONTENT.len(),
            ter,
            terrain.len(),
            setup,
            SETUP.len(),
        )
    };

    // SAFETY: the buffer came from `botzin_sim_alloc` with that length and is not used again.
    unsafe { botzin_sim_dealloc(content, CONTENT.len()) };
    // SAFETY: as above.
    unsafe { botzin_sim_dealloc(ter, terrain.len()) };
    // SAFETY: as above.
    unsafe { botzin_sim_dealloc(setup, SETUP.len()) };
    assert!(!handle.is_null());
    // SAFETY: `handle` is live until `botzin_sim_free` below.
    assert_eq!(unsafe { botzin_sim_error(handle) }, 0);
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_sim_tick_ms(handle) }, TICK_MS);
    // SAFETY: a null pointer with length 0 is the neutral step.
    assert_eq!(unsafe { botzin_sim_step(handle, core::ptr::null(), 0) }, 0);
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_sim_tick(handle) }, 1);
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_sim_snapshot(handle, 0.5) }, 0);
    // SAFETY: as above.
    let ptr = unsafe { botzin_sim_snapshot_ptr(handle) };
    // SAFETY: as above.
    let len = unsafe { botzin_sim_snapshot_len(handle) };

    assert!(!ptr.is_null() && len > 48);
    // SAFETY: `ptr` addresses `len` bytes owned by the live session.
    let bytes = unsafe { core::slice::from_raw_parts(ptr, len) };
    let index = ContentIndex::from_content_json(CONTENT).unwrap();
    let decoded = read(bytes, &index, None).unwrap();

    assert_eq!((decoded.tick, decoded.entities.len()), (1, 2));
    assert!(
        decoded
            .entities
            .iter()
            .all(|entity| (entity.health - 100.0).abs() < f32::EPSILON
                && (entity.max_health - 100.0).abs() < f32::EPSILON),
        "both bots start at full health in the snapshot"
    );
    // SAFETY: `handle` is live and not used afterwards.
    unsafe { botzin_sim_free(handle) };
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    unsafe_code,
    reason = "the test drives the unsafe C ABI the way the shell does"
)]
/// T-135: `botzin_sim_state_hash` is the state's desync hash, a null handle reads 0, and the re-simulator's in-place
/// step (`Session::replay_step`) reaches the same state and hash as the shell's `step` with the same inputs.
fn the_state_hash_export_matches_both_steps() {
    let mut shell = session();
    let mut replay = session();
    let handle = Box::into_raw(Box::new(session()));

    for tick in 1..=40_u32 {
        let inputs = TickInputs {
            tick,
            inputs: vec![
                ClientInput {
                    client_id: 0,
                    axes: [0.0, if tick % 7 < 3 { 1.0 } else { 0.0 }, 0.0],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: tick % 5 == 0,
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: None,
                },
                ClientInput {
                    client_id: 1,
                    axes: [0.0; 3],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: false,
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: None,
                },
            ],
        };

        assert_eq!(
            shell.step(&encode_tick_inputs(&inputs).unwrap()),
            0,
            "tick {tick}"
        );
        assert_eq!(replay.replay_step(&inputs), 0, "tick {tick}");
        assert_eq!(replay.state_hash(), shell.state_hash(), "tick {tick}");
    }
    assert_eq!(shell.state(), replay.state());
    // SAFETY: a null handle is allowed and reads 0.
    assert_eq!(unsafe { botzin_sim_state_hash(core::ptr::null_mut()) }, 0);
    // SAFETY: `handle` is a live `Session` made above; the pointer is cast to the opaque handle the exports take.
    let fresh = unsafe { botzin_sim_state_hash(handle.cast()) };

    assert_eq!(fresh, session().state_hash());
    assert_ne!(fresh, shell.state_hash());
    // SAFETY: `handle` came from `Box::into_raw` above and is not used again.
    drop(unsafe { Box::from_raw(handle) });
}

#[test]
#[expect(
    unsafe_code,
    reason = "the test drives the unsafe C ABI the way the shell does"
)]
/// T-151: `botzin_sim_cast_ray` reports the fraction of the first terrain crossing (the flat terrain is at height 0,
/// so a vertical segment from 10 to -10 crosses at `t = 0.5`), `-1` for a miss, and `-1` for a null handle.
fn the_cast_ray_export_hits_the_terrain_and_misses_the_sky() {
    use crate::ffi::{botzin_sim_cast_ray, botzin_sim_cast_ray_normal};

    let handle = Box::into_raw(Box::new(session()));
    // SAFETY: `handle` is a live session made above and freed once below.
    let hit = unsafe { botzin_sim_cast_ray(handle.cast(), 0.0, 0.0, 10.0, 0.0, 0.0, -10.0) };
    // SAFETY: as above.
    let miss = unsafe { botzin_sim_cast_ray(handle.cast(), 0.0, 0.0, 10.0, 0.0, 0.0, 20.0) };
    // SAFETY: a null handle is allowed.
    let null =
        unsafe { botzin_sim_cast_ray(core::ptr::null_mut(), 0.0, 0.0, 10.0, 0.0, 0.0, -10.0) };
    // SAFETY: `handle` is still the live session.
    let up =
        unsafe { botzin_sim_cast_ray_normal(handle.cast(), 0.0, 0.0, 10.0, 0.0, 0.0, -10.0, 2) };

    assert!((hit - 0.5).abs() < 1.0e-5, "hit fraction {hit}");
    assert!((miss + 1.0).abs() < f32::EPSILON, "miss {miss}");
    assert!((null + 1.0).abs() < f32::EPSILON, "null {null}");
    assert!((up - 1.0).abs() < 1.0e-5, "terrain normal z {up}");
    // SAFETY: the handle came from `Box::into_raw` above and is not used afterwards.
    drop(unsafe { Box::from_raw(handle) });
}

#[test]
#[expect(
    unsafe_code,
    reason = "the test drives the unsafe C ABI the way the shell does"
)]
/// T-340: the ray block exports give the same fraction and normal bits as the by-value exports, for both modes, a miss
/// and a null handle.
fn the_cast_ray_block_matches_the_by_value_exports() {
    use crate::ffi::{
        botzin_sim_cast_block_ptr, botzin_sim_cast_ray, botzin_sim_cast_ray_into,
        botzin_sim_cast_ray_normal, botzin_sim_cast_terrain_ray,
        botzin_sim_cast_terrain_ray_normal,
    };

    let handle = Box::into_raw(Box::new(session())).cast::<core::ffi::c_void>();
    // SAFETY: `handle` is a live session made above and freed once below.
    let block = unsafe { botzin_sim_cast_block_ptr(handle) };
    assert!(!block.is_null());
    // SAFETY: a null handle is allowed.
    assert!(unsafe { botzin_sim_cast_block_ptr(core::ptr::null_mut()) }.is_null());
    // SAFETY: a null handle is allowed and does nothing.
    unsafe { botzin_sim_cast_ray_into(core::ptr::null_mut(), 0) };

    for (segment, terrain_only) in [
        ([0.0_f32, 0.0, 10.0, 0.0, 0.0, -10.0], 0_u32),
        ([0.0, 0.0, 10.0, 0.0, 0.0, 20.0], 0),
        ([3.5, -2.25, 7.0, 1.0, 2.0, -4.0], 1),
        ([0.0, 0.0, 10.0, 0.0, 0.0, 20.0], 1),
    ] {
        // SAFETY: `block` points at 10 floats of the live session's run.
        let cells = unsafe { core::slice::from_raw_parts_mut(block, 10) };
        cells[..6].copy_from_slice(&segment);
        // SAFETY: the live session.
        unsafe { botzin_sim_cast_ray_into(handle, terrain_only) };
        let [x0, y0, z0, x1, y1, z1] = segment;
        let (t, normal) = if terrain_only == 0 {
            (
                // SAFETY: the live session.
                unsafe { botzin_sim_cast_ray(handle, x0, y0, z0, x1, y1, z1) },
                [0, 1, 2].map(|axis| {
                    // SAFETY: the live session.
                    unsafe { botzin_sim_cast_ray_normal(handle, x0, y0, z0, x1, y1, z1, axis) }
                }),
            )
        } else {
            (
                // SAFETY: the live session.
                unsafe { botzin_sim_cast_terrain_ray(handle, x0, y0, z0, x1, y1, z1) },
                [0, 1, 2].map(|axis| {
                    // SAFETY: the live session.
                    unsafe {
                        botzin_sim_cast_terrain_ray_normal(handle, x0, y0, z0, x1, y1, z1, axis)
                    }
                }),
            )
        };

        assert_eq!(cells[6].to_bits(), t.to_bits(), "t of {segment:?}");

        for axis in 0..3 {
            assert_eq!(
                cells[7 + axis].to_bits(),
                normal[axis].to_bits(),
                "normal {axis} of {segment:?}"
            );
        }
    }
    // SAFETY: the handle came from `Box::into_raw` above and is not used afterwards.
    drop(unsafe { Box::from_raw(handle.cast::<Session>()) });
}

#[test]
#[expect(
    unsafe_code,
    reason = "the test drives the unsafe C ABI the way the shell does"
)]
/// T-185: `botzin_sim_cast_terrain_ray` reports the first terrain crossing like `botzin_sim_cast_ray` on terrain (the flat
/// terrain is at height 0, so a vertical segment from 0.01 down 2.0 crosses at `t = 0.01 / 2.01`), `-1` for a miss and for
/// a null handle, and its normal is straight up.
fn the_terrain_ray_export_hits_the_terrain_and_misses_the_sky() {
    use crate::ffi::{botzin_sim_cast_terrain_ray, botzin_sim_cast_terrain_ray_normal};

    let handle = Box::into_raw(Box::new(session()));
    // SAFETY: `handle` is a live session made above and freed once below.
    let hit = unsafe { botzin_sim_cast_terrain_ray(handle.cast(), 0.0, 0.0, 0.01, 0.0, 0.0, -2.0) };
    // SAFETY: as above.
    let miss =
        unsafe { botzin_sim_cast_terrain_ray(handle.cast(), 0.0, 0.0, 10.0, 0.0, 0.0, 20.0) };
    // SAFETY: a null handle is allowed.
    let null = unsafe {
        botzin_sim_cast_terrain_ray(core::ptr::null_mut(), 0.0, 0.0, 0.01, 0.0, 0.0, -2.0)
    };
    // SAFETY: `handle` is still the live session.
    let up = unsafe {
        botzin_sim_cast_terrain_ray_normal(handle.cast(), 0.0, 0.0, 0.01, 0.0, 0.0, -2.0, 2)
    };

    assert!((hit - 0.01 / 2.01).abs() < 1.0e-5, "hit fraction {hit}");
    assert!((miss + 1.0).abs() < f32::EPSILON, "miss {miss}");
    assert!((null + 1.0).abs() < f32::EPSILON, "null {null}");
    assert!((up - 1.0).abs() < 1.0e-5, "terrain normal z {up}");
    // SAFETY: the handle came from `Box::into_raw` above and is not used afterwards.
    drop(unsafe { Box::from_raw(handle) });
}

/// The ids of the two bots, in snapshot order.
fn bot_ids(snapshot: &RenderSnapshot) -> Vec<u32> {
    snapshot
        .entities
        .iter()
        .filter(|entity| entity.kind == EntityKind::Bot)
        .map(|entity| entity.id)
        .collect()
}

/// Runs `ticks` neutral ticks of a drive.
fn run(drive: &mut Drive, ticks: u32) {
    for _ in 0..ticks {
        drive.step(false);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-183: the debug commands reach the real rule code. `placeBot` and `spawnItem` change the state at once after the next
/// tick; `kill` runs `Armor::Damage` (a `killed` event, the bot `Dead`) and the real 1000 ms timer then reports `destroyed`
/// at the box centre; `kill` with `destroy` reports it on the next tick; the log keeps every command with its tick.
fn debug_commands_place_spawn_and_kill_through_the_rules() {
    use botzin_game_schema::snapshot::GameEvent;
    use botzin_game_schema::state::Life;

    let mut drive = Drive::sandbox();
    let first = drive.session.state().unwrap().tick;

    run(&mut drive, 3);
    let ids = bot_ids(&drive.snapshot(0.0));
    let (victim, other) = (ids[0], ids[1]);

    assert_eq!(
        drive.session.debug_command(
            format!(r#"{{"kind":"placeBot","botId":{victim},"position":[10.0,20.0,300.0]}}"#)
                .as_bytes()
        ),
        0
    );
    assert_eq!(
        drive.session.debug_command(
            br#"{"kind":"spawnItem","item":"BoobyTrap","position":[11.0,20.0,300.0]}"#
        ),
        0
    );
    run(&mut drive, 1);
    let snapshot = drive.snapshot(0.0);
    let placed = snapshot.entities.iter().find(|e| e.id == victim).unwrap();

    assert_eq!(placed.curr.position, [10.0, 20.0, 300.0]);
    assert!(
        snapshot
            .entities
            .iter()
            .any(|e| e.kind == EntityKind::Item && e.def_id == "BoobyTrap"),
        "the item exists"
    );
    assert_eq!(drive.session.debug_log().len(), 2);
    assert!(
        drive
            .session
            .debug_log()
            .iter()
            .all(|(tick, _)| *tick == first + 4)
    );

    // Kill: the real death path, then the real destroy timer.
    assert_eq!(
        drive.session.debug_command(
            format!(r#"{{"kind":"kill","botId":{victim},"destroy":false}}"#).as_bytes()
        ),
        0
    );
    run(&mut drive, 1);
    let killed = drive.snapshot(0.0);

    assert!(
        killed
            .events
            .iter()
            .any(|v| matches!(v.event, GameEvent::Killed { bot_id, .. } if bot_id == victim))
    );
    assert_eq!(
        drive
            .session
            .state()
            .unwrap()
            .bots
            .iter()
            .find(|b| b.id == victim)
            .unwrap()
            .life,
        Life::Dead
    );
    let mut destroyed_at = None;

    for _ in 0..40 {
        run(&mut drive, 1);
        let seen = drive.snapshot(0.0);

        if let Some(view) = seen
            .events
            .iter()
            .find(|v| matches!(v.event, GameEvent::Destroyed { bot_id, .. } if bot_id == victim))
        {
            destroyed_at = Some(view.tick);
            break;
        }
    }
    assert!(
        destroyed_at.is_some(),
        "`destroyed` follows the kill by the 1000 ms timer"
    );

    // The other bot: kill with destroy, reported on the next tick.
    assert_eq!(
        drive.session.debug_command(
            format!(r#"{{"kind":"kill","botId":{other},"destroy":true}}"#).as_bytes()
        ),
        0
    );
    run(&mut drive, 2);
    let state = drive.session.state().unwrap();

    assert_eq!(
        state.bots.iter().find(|b| b.id == other).unwrap().life,
        Life::Destroyed
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-183: equal command logs give equal hashes (INV-NET-002 for a local debug match), a command that does not parse is
/// refused with code 6, and a command naming a missing bot changes nothing.
#[expect(
    unsafe_code,
    reason = "exercises the command outcome pointer and byte count at the C boundary"
)]
fn debug_commands_are_deterministic_and_refuse_nonsense() {
    /// Reads an outcome field of a live local session.
    fn outcome(session: &mut Session, field: u32) -> usize {
        // SAFETY: the session lives for the call.
        unsafe { crate::ffi::botzin_sim_debug_outcome(core::ptr::from_mut(session).cast(), field) }
    }
    let mut a = Drive::sandbox();
    let mut b = Drive::sandbox();

    for drive in [&mut a, &mut b] {
        run(drive, 2);
        let ids = bot_ids(&drive.snapshot(0.0));

        assert_eq!(
            drive.session.debug_command(
                format!(r#"{{"kind":"kill","botId":{},"destroy":true}}"#, ids[0]).as_bytes(),
            ),
            0
        );
        run(drive, 5);
    }
    assert_eq!(a.session.state_hash(), b.session.state_hash());
    assert_eq!(a.session.debug_command(b"{\"kind\":\"nope\"}"), 6);
    assert_eq!(a.session.debug_command(b"x"), 6);

    let completed = outcome(&mut a.session, 0);
    assert!(completed > 0);
    assert_eq!(outcome(&mut a.session, 2), 0);

    // A command naming a missing bot is queued, fails inside the tick's rules without a panic, and the match goes on.
    assert_eq!(
        a.session
            .debug_command(br#"{"kind":"placeBot","botId":999,"position":[0.0,0.0,0.0]}"#),
        0
    );
    assert_eq!(outcome(&mut a.session, 0), completed);
    a.step(false);
    assert_eq!(outcome(&mut a.session, 0), completed + 1);
    let len = outcome(&mut a.session, 2);
    let ptr = core::ptr::with_exposed_provenance::<u8>(outcome(&mut a.session, 1));
    // SAFETY: the export returned this UTF-8 buffer of `len` bytes, and the session has not stepped again.
    let message = unsafe { core::slice::from_raw_parts(ptr, len) };
    assert!(std::str::from_utf8(message).unwrap().contains("999"));
    assert_eq!(
        a.session.state().unwrap().tick,
        b.session.state().unwrap().tick + 1
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The sandbox startup guard: a setup without `type` (or `"normal"`) starts a normal match that refuses every
/// mutating debug command with code 15 before parsing it, leaving the debug log empty and the state hash equal to an
/// untouched match; only `"type": "sandbox"` accepts them; an unknown type is a setup error (4); a normal rollback
/// session refuses them (12), and a sandbox setup starts a rollback sandbox that queues them for both peers but
/// records no replay, so no ranked path can run one (INV-NET-006).
fn debug_commands_need_a_sandbox_session() {
    let mut normal = Drive::new();
    let mut untouched = Drive::new();
    let kill = br#"{"kind":"kill","botId":1,"destroy":true}"#;

    let mut net = Session::create_net(CONTENT.as_bytes(), &flat_terrain(), SETUP.as_bytes(), 0);
    assert_eq!(net.error(), 0);
    for command in [
        r#"{"kind":"addBot","team":1,"botDef":"Bot01Shape"}"#,
        r#"{"kind":"killBot","team":1,"botId":1}"#,
        r#"{"kind":"giveWeapon","botId":1,"weapon":"SingleCannon"}"#,
        r#"{"kind":"forceTurn","clientId":1}"#,
        r#"{"kind":"loopTurn","clientId":0}"#,
        r#"{"kind":"placeBot","botId":1,"position":[0,0,0]}"#,
        r#"{"kind":"spawnItem","item":"BoobyTrap","position":[0,0,0]}"#,
        r#"{"kind":"kill","botId":1,"destroy":true}"#,
    ] {
        assert_eq!(normal.session.debug_command(command.as_bytes()), 15);
        assert_eq!(net.debug_command(command.as_bytes()), 12);
    }
    assert_eq!(
        normal.session.debug_command(b"x"),
        15,
        "guarded before parsing"
    );
    run(&mut normal, 3);
    run(&mut untouched, 3);
    assert_eq!(normal.session.debug_log(), []);
    assert_eq!(normal.session.state_hash(), untouched.session.state_hash());

    let explicit = SETUP.replacen('{', r#"{"type":"normal","#, 1);
    let mut created = Session::create(CONTENT.as_bytes(), &flat_terrain(), explicit.as_bytes());

    assert_eq!(created.error(), 0);
    assert_eq!(created.debug_command(kill), 15);

    let unknown = SETUP.replacen('{', r#"{"type":"ranked","#, 1);

    assert_eq!(
        Session::create(CONTENT.as_bytes(), &flat_terrain(), unknown.as_bytes()).error(),
        4
    );
    let sandbox = SETUP.replacen('{', r#"{"type":"sandbox","#, 1);
    for local in [0, 1] {
        let mut shared = Session::create_net(
            CONTENT.as_bytes(),
            &flat_terrain(),
            sandbox.as_bytes(),
            local,
        );

        assert_eq!(shared.error(), 0);
        assert!(shared.net().is_some_and(crate::net::NetSession::is_sandbox));
        assert_eq!(shared.debug_command(kill), 0);
        assert_eq!(shared.debug_command(b"x"), 6, "parsed after the guard");
        assert_eq!(
            shared.net_start_replay(
                crate::net::replay::ReplayHeader {
                    sim_build: "test-build".to_owned(),
                    content_sha256: "c".repeat(64),
                    terrain_sha256: "t".repeat(64),
                    shapes_sha256: "s".repeat(64),
                    versions: crate::net::replay::ReplayVersions {
                        sim_release: "sim-rel".to_owned(),
                        client: "client-1".to_owned(),
                        assets: "assets-1".to_owned(),
                    },
                    setup: sandbox.clone(),
                    seed: [1, 2],
                    tick_ms: TICK_MS,
                    seats: Vec::new(),
                },
                crate::net::replay::ReplayLimits {
                    max_ticks: 10,
                    max_runs: 10,
                },
            ),
            13,
            "a sandbox records no replay"
        );
    }
    assert_eq!(Session::create(b"x", &[], &[]).debug_command(kill), 9);
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// T-305: the shell's tick (`Session::step`, the C ABI's `botzin_sim_step`) with a frame written after every tick, as the
/// shell does. Inputs move the active client's bot, fire on a pattern and press tray key 1 while its turn is starting or
/// active, so ticks carry shots and equip events. After 2 000 ticks of warm-up, the next 2 000 allocate nothing in the
/// tick wrapper; the input decoder (`botzin-input-codec`, outside this crate) is counted on its own.
#[expect(
    clippy::print_stdout,
    reason = "the oracle requires the allocation count in test output"
)]
fn the_shell_tick_allocates_nothing_once_warm() {
    /// Ticks before counting.
    const WARM: u32 = 2_000;
    /// Ticks counted.
    const MEASURED: u32 = 2_000;
    let mut session = session();
    let mut counted = [0_u64; 2];

    for tick in 1..=WARM + MEASURED {
        let state = session.state().unwrap();
        let turn = crate::access::turn_client_id(state);
        let playing = matches!(state.turn.phase, TurnPhase::Starting | TurnPhase::Active);
        let inputs = TickInputs {
            tick,
            inputs: (0..2)
                .map(|client_id| ClientInput {
                    client_id,
                    axes: [0.0, if tick % 50 < 20 { 1.0 } else { 0.0 }, 0.0],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: tick % 90 < 12,
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: (playing && turn == Some(client_id)).then_some(0),
                })
                .collect(),
        };
        let bytes = encode_tick_inputs(&inputs).unwrap();
        let mut code = 0;
        let step = allocation_counter::measure(|| code = session.step(&bytes));
        let decode = allocation_counter::measure(|| {
            drop(botzin_input_codec::decode_tick_inputs(&bytes).unwrap());
        });

        assert_eq!(code, 0, "tick {tick}");
        assert_eq!(session.frame(0.5), 0, "tick {tick}");
        if tick > WARM {
            counted[0] += step.count_total;
            counted[1] += decode.count_total;
        }
    }
    let wrapper = counted[0] - counted[1];

    println!(
        "shell tick over {MEASURED} ticks after warm-up: {} allocations, of which the input decoder {}; the wrapper {wrapper}",
        counted[0], counted[1]
    );
    assert_eq!(wrapper, 0);
}

#[test]
#[expect(
    unsafe_code,
    reason = "the test drives the unsafe C ABI the way the shell does"
)]
/// T-400: `botzin_sim_frame_at` (the fraction through its cell) writes the same frame bytes as `botzin_sim_frame` for the
/// same tick and fraction, 0 and just below 1 included, and refuses a null handle.
fn the_frame_at_cell_matches_the_by_value_frame() {
    use crate::ffi::{botzin_sim_frame, botzin_sim_frame_alpha_ptr, botzin_sim_frame_at};

    let mut by_value = session();
    let mut by_cell = session();

    for tick in 1..=3 {
        let bytes = encode_tick_inputs(&TickInputs {
            tick,
            inputs: Vec::new(),
        })
        .unwrap();

        assert_eq!(by_value.step(&bytes), 0);
        assert_eq!(by_cell.step(&bytes), 0);
    }

    let by_cell = Box::into_raw(Box::new(by_cell)).cast::<core::ffi::c_void>();
    let by_value = Box::into_raw(Box::new(by_value)).cast::<core::ffi::c_void>();
    // SAFETY: `by_cell` is a live session made above and freed once below.
    let cell = unsafe { botzin_sim_frame_alpha_ptr(by_cell) };
    assert!(!cell.is_null());
    // SAFETY: a null handle is allowed.
    assert!(unsafe { botzin_sim_frame_alpha_ptr(core::ptr::null_mut()) }.is_null());
    // SAFETY: a null handle is allowed.
    assert_eq!(unsafe { botzin_sim_frame_at(core::ptr::null_mut()) }, 9);

    for alpha in [
        0.0_f64,
        0.25,
        1.0 / 3.0,
        0.5,
        0.999_999_9,
        0.999_999_999_999,
    ] {
        // SAFETY: `cell` points at one double of the live session's run.
        unsafe { cell.write(alpha) };
        #[expect(clippy::cast_possible_truncation, reason = "the export takes an f32")]
        let single = alpha as f32;
        // SAFETY: the live session.
        let code_value = unsafe { botzin_sim_frame(by_value, single) };
        // SAFETY: the live session.
        let code_cell = unsafe { botzin_sim_frame_at(by_cell) };

        assert_eq!((code_value, code_cell), (0, 0), "alpha {alpha}");
        // SAFETY: the session is live; the reference ends with this statement.
        let a = unsafe { &*by_value.cast::<Session>() }
            .frame_bytes()
            .to_vec();
        // SAFETY: the session is live; the reference ends with this statement.
        let b = unsafe { &*by_cell.cast::<Session>() }
            .frame_bytes()
            .to_vec();

        assert_ne!(a.len(), 0);
        assert_eq!(a, b, "frame bytes at alpha {alpha}");
    }
    // SAFETY: the handle came from `Box::into_raw` above and is not used afterwards.
    drop(unsafe { Box::from_raw(by_value.cast::<Session>()) });
    // SAFETY: the handle came from `Box::into_raw` above and is not used afterwards.
    drop(unsafe { Box::from_raw(by_cell.cast::<Session>()) });
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-239: terrain maps reject empty terrain bytes (`TERRAIN` = 3); interior-only maps accept empty terrain bytes with
/// no fictitious terrain collision, reject non-empty terrain bytes (`TERRAIN` = 3), and report misses for terrain-only
/// ray casts.
fn interior_only_session_enforces_terrain_presence_and_has_no_fictitious_terrain() {
    let terrain = flat_terrain();
    let space_setup = SETUP.replace("world_1", "world_2");

    // Terrain map rejects empty terrain bytes.
    assert_eq!(
        Session::create(CONTENT.as_bytes(), b"", SETUP.as_bytes()).error(),
        3
    );
    // Interior-only map rejects non-empty terrain bytes (even a valid `.ter`).
    assert_eq!(
        Session::create(CONTENT.as_bytes(), &terrain, space_setup.as_bytes()).error(),
        3
    );
    // Interior-only map accepts empty terrain bytes with no fictitious terrain surface.
    let mut space = Session::create(CONTENT.as_bytes(), b"", space_setup.as_bytes());

    assert_eq!(space.error(), 0);
    assert!(
        (space.cast_terrain_ray([-480.0, 0.0, 200.0], [-480.0, 0.0, -200.0]) + 1.0).abs()
            < f32::EPSILON
    );
    assert!(
        space
            .cast_terrain_ray_normal([-480.0, 0.0, 200.0], [-480.0, 0.0, -200.0], 2)
            .abs()
            < f32::EPSILON
    );
    assert!(
        (space.cast_ray([-480.0, 0.0, 200.0], [-480.0, 0.0, -200.0]) + 1.0).abs() < f32::EPSILON,
        "without shapes blob or terrain there is no fictitious surface"
    );
    assert_eq!(space.step(&[]), 0);
    assert_eq!(space.snapshot(0.0), 0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A setup whose clients carry the room's `name` plays under those names: the snapshot's player list and the bots'
/// shape names read them (`script:base/server/game.cs:719`). Naming only one client is refused as a setup rule.
fn setup_names_reach_the_snapshot() {
    let named = SETUP
        .replacen(r#""id":0,"#, r#""id":0,"name":"Guest-54529e","#, 1)
        .replacen(r#""id":1,"#, r#""id":1,"name":"Visitante-2cc232","#, 1);
    let created = Session::create(CONTENT.as_bytes(), &flat_terrain(), named.as_bytes());

    assert_eq!(created.error(), 0);
    let mut drive = Drive {
        session: created,
        index: ContentIndex::from_content_json(CONTENT).unwrap(),
        last: None,
    };
    let snapshot = drive.snapshot(0.0);
    let lines: Vec<&str> = snapshot
        .hud
        .clients
        .iter()
        .map(|line| line.name.as_str())
        .collect();
    let mut bots: Vec<&str> = snapshot
        .entities
        .iter()
        .map(|entity| entity.name.as_str())
        .collect();

    bots.sort_unstable();
    assert_eq!(lines, ["Guest-54529e", "Visitante-2cc232"]);
    assert_eq!(bots, ["Guest-54529e (1)", "Visitante-2cc232 (1)"]);
    let one = SETUP.replacen(r#""id":0,"#, r#""id":0,"name":"Guest","#, 1);

    assert_ne!(
        Session::create(CONTENT.as_bytes(), &flat_terrain(), one.as_bytes()).error(),
        0
    );
}

/// Normal networked matches refuse dev scenario overrides before constructing the run.
#[test]
fn network_scenarios_require_sandbox() {
    let terrain = flat_terrain();
    let with_scenario = SETUP.replacen('{', r#"{"scenario":{},"#, 1);
    assert_eq!(
        Session::create_net(CONTENT.as_bytes(), &terrain, with_scenario.as_bytes(), 0).error(),
        5
    );
    assert_eq!(
        Session::create(CONTENT.as_bytes(), &terrain, with_scenario.as_bytes()).error(),
        0
    );
    let sandbox = with_scenario.replacen('{', r#"{"type":"sandbox","#, 1);
    assert_eq!(
        Session::create_net(CONTENT.as_bytes(), &terrain, sandbox.as_bytes(), 0).error(),
        0
    );
}

/// A local player's handover can promote a fresh session to an observer. Only the source exports solo frames.
#[test]
fn solo_history_can_hand_over_to_an_observer() {
    let mut source = session();
    let mut observer = session();
    assert_eq!(source.spectator_export_resume(), 0);
    assert_eq!(observer.spectator_resume(source.outgoing_bytes()), 0);
    assert_eq!(observer.spectator_export_frames(0, 0), 12);
    assert_eq!(source.spectator_export_frames(0, 0), 0);
    let mut peer = Session::create_net(CONTENT.as_bytes(), &flat_terrain(), SETUP.as_bytes(), 0);
    assert_eq!(peer.spectator_export_frames(0, 0), 12);
}
