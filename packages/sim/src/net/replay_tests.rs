//! Oracle tests for T-134 (ADR 0020, Decision 7, row B): two rollback peers over a bad link each export a
//! replay, the input and hash sections are byte-equal, a re-simulation from the exported runs alone reproduces
//! every chunk hash and digest, and recording allocates nothing per tick.

use botzin_codec_rs::{Value, decode};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{MatchState, TurnPhase};
use rmpv::Value as Wire;
use sha2::{Digest, Sha256};

use super::replay::{CHUNK_TICKS, ReplayHeader, ReplayVersions, digest_input, neutral};
use super::tests::{FLIGHT, Fixture, TICK_MS, Wire as Link, fixture, run_with};
use crate::hash::state_hash;
use crate::tests::tick_with_compat as tick_with;
use crate::tick::active_client;

/// A header like the shell's (the documents are not hashed in these tests).
pub(super) fn header() -> ReplayHeader {
    ReplayHeader {
        sim_build: "test-build".to_owned(),
        content_sha256: "c".repeat(64),
        terrain_sha256: "t".repeat(64),
        shapes_sha256: "s".repeat(64),
        versions: ReplayVersions {
            sim_release: "sim-rel".to_owned(),
            client: "client-1".to_owned(),
            assets: "assets-1".to_owned(),
        },
        setup: "{}".to_owned(),
        seed: [2, 3],
        tick_ms: TICK_MS,
    }
}

/// The field `name` of an odinlite object.
fn field<'a>(value: &'a Value, name: &str) -> &'a Value {
    let Value::Object(entries) = value else {
        panic!("not an object");
    };

    entries
        .iter()
        .find(|(key, _)| matches!(key, Value::Plain(Wire::String(text)) if text.as_str() == Some(name)))
        .map_or_else(|| panic!("no field {name}"), |(_, value)| value)
}

/// The items of an array value.
fn items(value: &Value) -> &[Value] {
    let Value::Array(list) = value else {
        panic!("not an array");
    };

    list
}

/// An unsigned integer value.
fn uint(value: &Value) -> u64 {
    let Value::Plain(wire) = value else {
        panic!("not plain");
    };

    wire.as_u64().unwrap()
}

/// A number written as a float or as the integer the codec shrinks it to.
fn number(value: &Value) -> f32 {
    let Value::Plain(wire) = value else {
        panic!("not plain");
    };
    let value_f64 = wire
        .as_f64()
        .or_else(|| {
            wire.as_i64()
                .map(|integer| f64::from(i32::try_from(integer).unwrap()))
        })
        .unwrap();

    #[expect(clippy::cast_possible_truncation, reason = "the runs hold f32 values")]
    let narrow = value_f64 as f32;

    narrow
}

/// The inputs of client `index` for ticks `1..=end`, rebuilt from its runs alone.
fn expand(runs: &Value, id: u8, end: u32) -> Vec<ClientInput> {
    let mut runs = items(runs).iter().peekable();
    let mut current = neutral(id);
    let mut all = Vec::new();

    for tick in 1..=end {
        if let Some(run) = runs.next_if(|run| uint(&items(run)[0]) == u64::from(tick)) {
            let run = items(run);
            let flags = uint(&run[6]);

            current = ClientInput {
                client_id: id,
                axes: [number(&run[1]), number(&run[2]), number(&run[3])],
                yaw: number(&run[4]),
                pitch: number(&run[5]),
                fire: flags & 1 != 0,
                jump: flags & 2 != 0,
                first_person: flags & 4 != 0,
                free_look: flags & 8 != 0,
                equip_slot: match &run[7] {
                    Value::Plain(Wire::Nil) => None,
                    other => Some(u8::try_from(uint(other)).unwrap()),
                },
            };
        }
        all.push(current);
    }

    all
}

/// The scripted player of the T-127 spike, after `createFireScript`: leaves its first own turn to the clock, then
/// on each own turn aims, walks on every third turn, and holds the trigger for ten ticks.
struct Script {
    /// The client.
    local: u8,
    /// Own turns seen.
    episodes: u32,
    /// Inside an own turn.
    in_active: bool,
    /// Ticks into the turn.
    k: u32,
    /// Shots fired.
    fired: u32,
}

impl Script {
    /// A script for `local`.
    const fn new(local: u8) -> Self {
        Self {
            local,
            episodes: 0,
            in_active: false,
            k: 0,
            fired: 0,
        }
    }

    /// The input for the next tick.
    fn next(&mut self, state: &MatchState) -> ClientInput {
        let mut input = neutral(self.local);

        if state.turn.phase != TurnPhase::Active || active_client(state) != Some(self.local) {
            self.in_active = false;
            return input;
        }
        if !self.in_active {
            self.in_active = true;
            self.episodes += 1;
            self.k = 0;
        }
        let k = self.k;

        self.k += 1;
        if self.episodes <= 1 || self.fired >= 40 {
            return input;
        }
        let sign = if self.episodes.is_multiple_of(2) {
            1.0
        } else {
            -1.0
        };
        let (fire_from, special) = if self.episodes.is_multiple_of(3) {
            (60, true)
        } else {
            (0, false)
        };

        if special && k < 8 {
            input.yaw = 0.015 * sign;
            input.pitch = -0.01;
        } else if special && (8..20).contains(&k) {
            input.axes = [0.0, 1.0, 0.0];
        } else if (fire_from..fire_from + 10).contains(&k) {
            input.fire = true;
            input.first_person = true;
            input.free_look = true;
        } else if k == fire_from + 10 {
            self.fired += 1;
        }

        input
    }
}

/// Plays `target` ticks over a lossy 60 ms link with `scripted` players, then checks every row-B property.
/// Returns the replay size in bytes.
fn check_match(fixture: &Fixture, target: u32, scripted: bool, equip: bool) -> usize {
    let mut link = Link::new(60, 20, 20);
    let mut scripts = [Script::new(0), Script::new(1)];
    let run = run_with(
        fixture,
        &mut link,
        target,
        [0, 7],
        &mut |index, client, state| {
            if scripted {
                scripts[index].next(state)
            } else {
                let next = state.tick + 1;
                let mine =
                    active_client(state) == Some(client) && state.turn.phase == TurnPhase::Active;

                ClientInput {
                    axes: [
                        f32::from(u8::try_from(next / 7 % 3).unwrap()) - 1.0,
                        0.0,
                        0.0,
                    ],
                    fire: mine && next % 40 < 10,
                    equip_slot: (equip && next.is_multiple_of(53)).then_some(1),
                    ..neutral(client)
                }
            }
        },
    );
    let [a, b] = &run.peers;

    assert_eq!(a.confirmed_tick(), target);
    assert_eq!(b.confirmed_tick(), target);
    assert!(
        a.stats().rollbacks + b.stats().rollbacks > 0,
        "no rollback happened"
    );
    let bytes_a = a.export_replay(target, "limit").unwrap();
    let bytes_b = b.export_replay(target, "limit").unwrap();
    let (root_a, root_b) = (decode(&bytes_a).unwrap(), decode(&bytes_b).unwrap());

    // The input and hash sections are equal, and so is the whole file.
    assert_eq!(field(&root_a, "inputs"), field(&root_b, "inputs"));
    assert_eq!(field(&root_a, "chunks"), field(&root_b, "chunks"));
    assert_eq!(bytes_a, bytes_b, "the two peers exported different bytes");

    // The replay alone is enough to re-simulate: rebuild the inputs from the runs, run the plain tick, and
    // reproduce every chunk hash and every input digest.
    let runs = items(field(&root_a, "inputs"));
    let per_client = [expand(&runs[0], 0, target), expand(&runs[1], 1, target)];
    let mut state = fixture.initial.clone();
    let mut digests = [Sha256::new(), Sha256::new()];
    let mut hashes = Vec::new();
    let mut chunk_hashes = Vec::new();

    for tick in 1..=target {
        let index = usize::try_from(tick - 1).unwrap();
        let inputs: Vec<ClientInput> = per_client.iter().map(|list| list[index]).collect();

        for (digest, input) in digests.iter_mut().zip(&inputs) {
            digest_input(digest, tick, input);
        }
        let _ = tick_with(
            &fixture.content,
            &mut state,
            &TickInputs { tick, inputs },
            &fixture.world,
            &FLIGHT,
        )
        .unwrap();
        hashes.push((tick, state_hash(&state)));
        if tick % CHUNK_TICKS == 0 {
            let digest = |sha: &Sha256| Value::ArrayBuffer(sha.clone().finalize().to_vec());

            chunk_hashes.push(Value::Array(vec![
                Value::Plain(Wire::from(u64::from(tick))),
                Value::Plain(Wire::from(state_hash(&state))),
                Value::Array(vec![digest(&digests[0]), digest(&digests[1])]),
                Value::Plain(Wire::Nil),
            ]));
        }
    }
    assert_eq!(a.hashes(), hashes.as_slice());
    assert_eq!(field(&root_a, "chunks"), &Value::Array(chunk_hashes));
    assert_eq!(
        items(field(&root_a, "chunks")).len(),
        usize::try_from(target / CHUNK_TICKS).unwrap()
    );
    assert_eq!(*field(&root_a, "signatures"), Value::Plain(Wire::Nil));
    bytes_a.len()
}

#[test]
/// Row B, quick: a synthetic stick and trigger pattern with equip edges.
#[expect(clippy::print_stdout, reason = "the test reports the measured size")]
fn two_peers_export_byte_equal_replays() {
    let fixture = fixture();
    let size = check_match(&fixture, 1_500, false, true);

    println!("synthetic pattern: {size} B for 1500 ticks");
}

#[test]
/// Row B, full length: the T-127 scripted match, 600 s of play. Reports the replay size per minute.
#[expect(clippy::print_stdout, reason = "the test reports the measured size")]
fn a_ten_minute_match_reports_its_replay_size() {
    let fixture = fixture();
    let ticks = 18_750;
    let size = check_match(&fixture, ticks, true, false);
    let minutes = f64::from(ticks) * f64::from(TICK_MS) / 60_000.0;

    println!(
        "scripted match: {size} B for {ticks} ticks, {:.0} B per minute",
        f64::from(u32::try_from(size).unwrap()) / minutes
    );
    assert!(size < 200_000, "a 10-minute replay grew to {size} B");
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// Recording a confirmed tick makes no heap allocation, including chunk digests and the runs that change, and a
/// full recorder stops recording without allocating either.
#[expect(clippy::print_stdout, reason = "the test reports the measured size")]
fn recording_a_tick_allocates_nothing() {
    use super::replay::{Recorder, ReplayLimits};

    let ticks = 10_000_u32;
    let limits = ReplayLimits {
        max_ticks: ticks,
        max_runs: 12_000,
    };
    let mut recorder = Recorder::new(header(), [0, 1], limits);
    let mut allocations = 0;

    for tick in 1..=ticks {
        let wobble = f32::from(u8::try_from(tick % 5).unwrap());
        let inputs = [
            ClientInput {
                axes: [0.0, wobble, 0.0],
                fire: tick % 40 < 10,
                ..neutral(0)
            },
            ClientInput {
                yaw: if tick % 7 == 0 { 0.015 } else { 0.0 },
                equip_slot: (tick % 53 == 0).then_some(2),
                ..neutral(1)
            },
        ];
        let measured =
            allocation_counter::measure(|| recorder.record(tick, u64::from(tick), &inputs));

        allocations += measured.count_total;
    }
    println!("recorder: {allocations} allocations over {ticks} ticks");
    assert_eq!(recorder.recorded_tick(), ticks);
    assert_eq!(recorder.capped_at(), None);
    assert_eq!(allocations, 0);

    // A recorder that is too small stops, and stays quiet.
    let mut small = Recorder::new(
        header(),
        [0, 1],
        ReplayLimits {
            max_ticks: 100,
            max_runs: 10,
        },
    );
    let mut allocations = 0;

    for tick in 1..=100_u32 {
        let wobble = f32::from(u8::try_from(tick % 5).unwrap());
        let inputs = [
            ClientInput {
                axes: [0.0, wobble, 0.0],
                ..neutral(0)
            },
            neutral(1),
        ];
        let measured = allocation_counter::measure(|| small.record(tick, 0, &inputs));

        allocations += measured.count_total;
    }
    assert_eq!(allocations, 0);
    assert_eq!(small.capped_at(), Some(11));
    assert_eq!(small.recorded_tick(), 10);
    let root = decode(&small.export(100, "capped").unwrap()).unwrap();

    assert_eq!(
        *field(field(field(&root, "header"), "end"), "tick"),
        Value::Plain(Wire::from(10_u64))
    );
    assert_eq!(
        *field(field(field(&root, "header"), "end"), "capped"),
        Value::Plain(Wire::Boolean(true))
    );
}

/// The versions in the export header, and the format version that introduced them.
// spec: docs/specs/release/versions.md#carrying-the-versions
#[test]
fn the_header_carries_the_three_versions_as_the_caller_named_them() {
    let fixture = fixture();
    let mut link = Link::new(0, 0, 0);
    let run = run_with(&fixture, &mut link, 60, [0, 1], &mut |_, client, _| {
        neutral(client)
    });
    let root = decode(&run.peers[0].export_replay(60, "limit").unwrap()).unwrap();
    let versions = field(field(&root, "header"), "versions");
    let text = |name: &str| field(versions, name).clone();

    assert_eq!(text("sim"), Value::Plain(Wire::from("sim-rel")));
    assert_eq!(text("client"), Value::Plain(Wire::from("client-1")));
    assert_eq!(text("assets"), Value::Plain(Wire::from("assets-1")));
    assert_eq!(*field(&root, "version"), Value::Plain(Wire::from(2_u64)));
    assert_eq!(super::replay::VERSION, 2);
}

/// A header that leaves any of the three versions empty is refused when recording starts.
// spec: docs/specs/release/versions.md#carrying-the-versions
#[test]
fn recording_refuses_a_header_that_names_no_version() {
    let fixture = fixture();
    let limits = super::replay::ReplayLimits {
        max_ticks: 10,
        max_runs: 10,
    };

    for blank in 0..3 {
        let mut header = header();
        let field = match blank {
            0 => &mut header.versions.sim_release,
            1 => &mut header.versions.client,
            _ => &mut header.versions.assets,
        };

        field.clear();
        let mut peer = super::session::NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();

        assert!(peer.start_recording(header, limits).is_err(), "{blank}");
        assert!(peer.recorder().is_none());
    }
}
