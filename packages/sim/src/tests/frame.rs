//! T-165: the frame export ([`crate::frame`]) carries the same snapshot as the layout-v5 export. Two sessions of one
//! setup step through the same inputs (the simulation is deterministic); one is read through `botzin_sim_snapshot` and
//! the reference reader of `botzin-snapshot`, the other through `botzin_sim_frame` and the decoder below. Every
//! decoded snapshot, and every state hash, must be equal, over a match with turns, shots, explosions and damage.

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::{
    ClientScoreView, CombatFeedback, EventView, GameEvent, HudView, RenderSnapshot, TrayView,
};
use botzin_game_schema::state::{DamageKind, TurnPhase};
use botzin_input_codec::encode_tick_inputs;
use botzin_snapshot::{ContentIndex, read};
use botzin_terrain::CELLS;

use crate::ffi::Session;
use crate::frame::{
    CLIENT_STRIDE, EVENT_STRIDE, FLAG_TAIL, HEADER_LEN, HUD_LEN, MAGIC, NONE_U8, NONE_U32,
    TRAY_STRIDE, VERSION,
};

/// The MVP content document.
const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");

/// Two clients on opposite teams, `Bot01Shape` with `SingleCannon`, the default 15 s clock.
const SETUP: &str = r#"{"mapId":"world_1","seed":[1,2],"settings":{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true},"clients":[{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]},{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}]}"#;

/// A flat `.ter` v3 file, the same synthetic one as `botzin-terrain`'s tests.
fn flat_terrain() -> Vec<u8> {
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, CELLS * 2));
    bytes.extend(std::iter::repeat_n(0x80, CELLS));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, CELLS));
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// A started session.
fn session() -> Session {
    let created = Session::create(CONTENT.as_bytes(), &flat_terrain(), SETUP.as_bytes());

    assert_eq!(created.error(), 0);
    created
}

/// Little-endian reads over the frame bytes.
struct Bytes<'a>(&'a [u8]);

impl Bytes<'_> {
    /// The bytes `start..end`; an empty slice (which fails the caller's conversion) when they are out of range.
    fn slice(&self, start: usize, end: usize) -> &[u8] {
        self.0.get(start..end).unwrap_or(&[])
    }

    /// Four bytes at `at`.
    fn four(&self, at: usize) -> [u8; 4] {
        self.slice(at, at + 4).try_into().unwrap()
    }

    /// A `u8`.
    fn u8(&self, at: usize) -> u8 {
        self.slice(at, at + 1).first().copied().unwrap()
    }

    /// A `u16`.
    fn u16(&self, at: usize) -> u16 {
        u16::from_le_bytes(self.slice(at, at + 2).try_into().unwrap())
    }

    /// A `u32`.
    fn u32(&self, at: usize) -> u32 {
        u32::from_le_bytes(self.four(at))
    }

    /// An `i32`.
    fn i32(&self, at: usize) -> i32 {
        i32::from_le_bytes(self.four(at))
    }

    /// An `f32`.
    fn f32(&self, at: usize) -> f32 {
        f32::from_le_bytes(self.four(at))
    }

    /// Three `f32`.
    fn vec3(&self, at: usize) -> [f32; 3] {
        [self.f32(at), self.f32(at + 4), self.f32(at + 8)]
    }

    /// A pool string from the `(offset, length)` pair at `at`.
    fn text(&self, at: usize, pool: usize) -> String {
        let start = pool + usize::try_from(self.u32(at)).unwrap();
        let end = start + usize::try_from(self.u32(at + 4)).unwrap();

        String::from_utf8(self.slice(start, end).to_vec()).unwrap()
    }
}

/// The turn phase of a code.
fn phase(code: u8) -> TurnPhase {
    [
        TurnPhase::Pending,
        TurnPhase::Starting,
        TurnPhase::Active,
        TurnPhase::Releasing,
        TurnPhase::Flying,
        TurnPhase::Ending,
        TurnPhase::Over,
    ]
    .get(usize::from(code))
    .copied()
    .unwrap()
}

/// `None` for the "no value" byte.
fn optional_u8(value: u8) -> Option<u8> {
    (value != NONE_U8).then_some(value)
}

/// One event record.
fn event(bytes: &Bytes<'_>, at: usize, pool: usize) -> EventView {
    let small = bytes.u8(at + 10);
    let first = bytes.u32(at + 12);
    let text = bytes.text(at + 48, pool);
    let position = bytes.vec3(at + 24);
    let event = match bytes.u8(at + 8) {
        0 => GameEvent::TurnStarted {
            turn_num: first,
            turn_time_ms: bytes.u32(at + 16),
            client_id: small,
        },
        1 => GameEvent::ClockWarning,
        2 => GameEvent::ShotFired {
            bot_id: first,
            weapon_id: text,
        },
        3 => GameEvent::Explosion {
            normal: bytes.vec3(at + 36),
            position,
            weapon_id: text,
        },
        4 => GameEvent::BoobyTrapExploded {
            item_id: first,
            position,
        },
        5 => GameEvent::WeaponEquipped {
            bot_id: first,
            weapon_id: text,
        },
        6 => GameEvent::Damaged {
            bot_id: first,
            amount: bytes.f32(at + 20),
            damage_type: text,
            damage_kind: match bytes.u8(at + 11) {
                0 => DamageKind::Direct,
                1 => DamageKind::Radius,
                2 => DamageKind::Impact,
                3 => DamageKind::Environment,
                other => panic!("unknown damage kind {other}"),
            },
        },
        7 => GameEvent::Killed {
            bot_id: first,
            killer_client: optional_u8(small),
            victim_client: optional_u8(bytes.u8(at + 11)),
        },
        8 => GameEvent::Spawned {
            bot_id: first,
            position,
        },
        9 => GameEvent::WindChanged { speed: small },
        10 => GameEvent::GameOver { winner_team: small },
        11 => GameEvent::GestureStarted {
            bot_id: first,
            number: small,
        },
        12 => GameEvent::Destroyed {
            bot_id: first,
            position,
        },
        13 => GameEvent::CombatFeedback {
            bot_id: first,
            position,
            amount: bytes.u32(at + 16),
            feedback: match small {
                0 => CombatFeedback::Damage,
                1 => CombatFeedback::Heal,
                2 => CombatFeedback::BoobyTrap,
                3 => CombatFeedback::DoubleDamage,
                4 => CombatFeedback::HealthPack,
                other => panic!("unknown combat feedback {other}"),
            },
        },
        14 => GameEvent::TeleportEffect { position },
        other => panic!("unknown event code {other}"),
    };

    EventView {
        id: bytes.u32(at),
        tick: bytes.u32(at + 4),
        confirmed: bytes.u8(at + 9) == 1,
        event,
    }
}

/// Decodes a frame: the v5 head through the reference reader, the tail with the layout of [`crate::frame`].
fn decode(frame: &[u8], index: &ContentIndex, previous: Option<&RenderSnapshot>) -> RenderSnapshot {
    let bytes = Bytes(frame);

    assert_eq!(bytes.u32(0), MAGIC);
    assert_eq!(bytes.u16(4), VERSION);

    let flags = bytes.u16(6);
    let head_at = usize::try_from(bytes.u32(8)).unwrap();
    let head_len = usize::try_from(bytes.u32(12)).unwrap();
    let tail = usize::try_from(bytes.u32(16)).unwrap();
    let tail_len = usize::try_from(bytes.u32(20)).unwrap();

    assert_eq!(head_at, HEADER_LEN);
    assert_eq!(tail, head_at + head_len);
    assert_eq!(tail + tail_len, frame.len());

    // The head's own tail is always skipped, so the reference reader needs a previous snapshot for its HUD; the frame's
    // tail replaces it below.
    let filler = previous.cloned().unwrap_or_else(|| empty(index));
    let mut snapshot = read(Bytes(frame).slice(head_at, tail), index, Some(&filler)).unwrap();

    if flags & FLAG_TAIL == 0 {
        assert_eq!(tail_len, 0);
        return snapshot;
    }

    let clients = usize::from(bytes.u16(tail + 56));
    let events = usize::from(bytes.u16(tail + 58));
    let cancelled = usize::from(bytes.u16(tail + 60));
    let client_at = tail + HUD_LEN;
    let trays = usize::from(bytes.u16(tail + 62));
    let tray_at = client_at + clients * CLIENT_STRIDE;
    let event_at = tray_at + trays * TRAY_STRIDE;
    let cancelled_at = event_at + events * EVENT_STRIDE;
    let pool = cancelled_at + cancelled * 4;
    let clock = bytes.u32(tail + 20);
    let ammo = bytes.u32(tail + 44);

    snapshot.hud = HudView {
        phase: phase(bytes.u8(tail)),
        turn_num: bytes.u32(tail + 4),
        round_num: bytes.u32(tail + 8),
        round_limit: bytes.u32(tail + 12),
        score_limit: bytes.i32(tail + 16),
        turn_client: optional_u8(bytes.u8(tail + 1)),
        clock_remaining_ms: (clock != NONE_U32).then_some(clock),
        wind_speed: bytes.u8(tail + 2),
        wind_direction: bytes.vec3(tail + 24),
        power: bytes.f32(tail + 36),
        max_trajectory: bytes.f32(tail + 40),
        ammo: (ammo != NONE_U32).then(|| u16::try_from(ammo).unwrap()),
        clients: (0..clients)
            .map(|n| {
                let at = client_at + n * CLIENT_STRIDE;
                let flags = bytes.u8(at + 3);

                ClientScoreView {
                    id: bytes.u8(at),
                    team: bytes.u8(at + 1),
                    score: bytes.i32(at + 4),
                    kills: bytes.u32(at + 8),
                    name: bytes.text(at + 16, pool),
                    num_players: bytes.u8(at + 2),
                    order: bytes.i32(at + 12),
                    is_admin: flags & 1 != 0,
                    connected: flags & 2 != 0,
                }
            })
            .collect(),
        tray: (0..trays)
            .map(|n| {
                let at = tray_at + n * TRAY_STRIDE;

                TrayView {
                    mounted: bytes.u8(at) == 1,
                    item: bytes.text(at + 4, pool),
                    ammo: bytes.u16(at + 2),
                }
            })
            .collect(),
        team_scores: [bytes.i32(tail + 48), bytes.i32(tail + 52)],
        winner_team: optional_u8(bytes.u8(tail + 3)),
    };
    snapshot.events = (0..events)
        .map(|n| event(&bytes, event_at + n * EVENT_STRIDE, pool))
        .collect();
    snapshot.cancelled_events = (0..cancelled)
        .map(|n| bytes.u32(cancelled_at + n * 4))
        .collect();
    snapshot
}

/// A placeholder previous snapshot for the very first frame (its HUD is overwritten by the frame's tail).
fn empty(index: &ContentIndex) -> RenderSnapshot {
    // Any decodable v5 snapshot works as the placeholder: write one from a twin session with its tail.
    let mut twin = session();

    assert_eq!(twin.snapshot(0.0), 0);
    read(twin.snapshot_bytes(), index, None).unwrap()
}

/// The inputs of `tick`: every client holds fire in the first half of each 3.2 s and equips slot 0 while it may.
fn inputs(tick: u32, last: &RenderSnapshot) -> Vec<u8> {
    let fire = tick % 100 < 50;
    let equip = matches!(last.hud.phase, TurnPhase::Starting | TurnPhase::Active).then_some(0);

    encode_tick_inputs(&TickInputs {
        tick,
        inputs: (0..2)
            .map(|client_id| ClientInput {
                client_id,
                axes: [0.0; 3],
                yaw: 0.0,
                pitch: 0.0,
                fire,
                jump: false,
                first_person: false,
                free_look: false,
                equip_slot: equip,
            })
            .collect(),
    })
    .unwrap()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Over 3000 ticks (96 s: turns, shots, explosions, damage), every frame decodes to the v5 snapshot of the same tick,
/// a second frame of the same tick carries no tail, and both sessions keep equal state hashes.
fn frame_carries_the_v5_snapshot() {
    let index = ContentIndex::from_content_json(CONTENT).unwrap();
    let mut reference = session();
    let mut framed = session();
    let mut last_reference: Option<RenderSnapshot> = None;
    let mut last_frame: Option<RenderSnapshot> = None;
    let mut kinds = std::collections::BTreeSet::new();

    for _ in 0..3000 {
        assert_eq!(reference.snapshot(0.25), 0);
        assert_eq!(framed.frame(0.25), 0);

        let expected = read(reference.snapshot_bytes(), &index, last_reference.as_ref()).unwrap();
        let got = decode(framed.frame_bytes(), &index, last_frame.as_ref());

        assert_eq!(got, expected);
        kinds.extend(
            got.events
                .iter()
                .map(|view| crate::frame::event_code(&view.event)),
        );

        // A second frame of the same tick: no tail, the same snapshot apart from alpha.
        assert_eq!(framed.frame(0.75), 0);
        assert_eq!(Bytes(framed.frame_bytes()).u16(6) & FLAG_TAIL, 0);
        let again = decode(framed.frame_bytes(), &index, Some(&got));

        assert_eq!(again.tick, got.tick);
        assert_eq!(again.entities, got.entities);
        assert!((again.alpha - 0.75).abs() < f32::EPSILON);

        let next = expected.tick + 1;

        assert_eq!(reference.step(&inputs(next, &expected)), 0);
        assert_eq!(framed.step(&inputs(next, &got)), 0);
        assert_eq!(reference.state_hash(), framed.state_hash());
        last_reference = Some(expected);
        last_frame = Some(got);
    }

    // The run covers the events a match makes: turns, shots and explosions at least.
    for code in [0, 2, 3] {
        assert!(kinds.contains(&code), "no event of code {code}: {kinds:?}");
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The tick fraction a frame carries stays in `[0, 1)`: an alpha in `[1 - 2^-24, 1]` (what a double above `1 - 2^-25`
/// becomes in an `f32` parameter) reads back below 1; below 0 and NaN read back 0; 0.5 is unchanged.
// spec: docs/specs/game/shell.md#simulation-loop
// T-375
fn the_frame_alpha_stays_below_one() {
    let index = ContentIndex::from_content_json(CONTENT).unwrap();
    let mut framed = session();

    for (sent, expected) in [
        (1.0 - f32::EPSILON / 2.0, None),
        (1.0, None),
        (2.0, None),
        (f32::INFINITY, None),
        (0.5, Some(0.5)),
        (-1.0, Some(0.0)),
        (f32::NAN, Some(0.0)),
    ] {
        assert_eq!(framed.frame(sent), 0);
        let alpha = decode(framed.frame_bytes(), &index, None).alpha;

        assert!(alpha < 1.0, "sent {sent}: {alpha}");
        if let Some(value) = expected {
            assert!((alpha - value).abs() < f32::EPSILON, "sent {sent}: {alpha}");
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-183: the two blow-up events survive the byte record: `Destroyed` carries the bot id and the box centre, and
/// `BoobyTrapExploded` carries the item id (event codes 12 and 4).
fn the_blow_up_events_round_trip_through_the_event_record() {
    for (sent, code) in [
        (
            GameEvent::Destroyed {
                bot_id: 7,
                position: [1.5, -2.25, 3.75],
            },
            12,
        ),
        (
            GameEvent::BoobyTrapExploded {
                item_id: 900,
                position: [4.0, 5.0, 6.5],
            },
            4,
        ),
    ] {
        let view = EventView {
            id: 3,
            tick: 42,
            confirmed: true,
            event: sent,
        };
        let (mut out, mut pool) = (Vec::new(), Vec::new());

        crate::frame::put_event(&mut out, &mut pool, &view).unwrap();
        assert_eq!(out.len(), EVENT_STRIDE);
        assert_eq!(crate::frame::event_code(&view.event), code);
        let pool_at = out.len();

        out.extend_from_slice(&pool);
        assert_eq!(event(&Bytes(&out), 0, pool_at), view);
    }
}
