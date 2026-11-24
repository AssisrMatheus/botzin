//! The replay recorder (T-134; ADR 0020, Decision 4): what a ranked match must carry so a validator can
//! re-simulate it without the peers.
//!
//! The session feeds the recorder the *confirmed* ticks, in order, once each: every input in them is real and
//! final, so both peers record the same bytes whatever rollbacks and delays they went through. The recorder keeps
//!
//! - **input change runs**, per client: `(tick, input)` written only when the input differs from the previous
//!   confirmed tick's (a held button or a still stick costs nothing);
//! - **chunks**, one per [`CHUNK_TICKS`] confirmed ticks, and a final one at the last tick when it is not a multiple: the tick, the state hash, and each client's running
//!   `SHA-256` over every input confirmed so far, in a fixed encoding ([`digest_input`]).
//!
//! Recording is allocation-free after [`Recorder::new`]: both buffers are reserved up front from [`ReplayLimits`],
//! and a match that outgrows them stops recording (see [`Recorder::capped_at`]) instead of growing. Export
//! ([`Recorder::export`]) runs once, off the tick, and writes odinlite `MessagePack` through `botzin-codec-rs`
//! (INV-NET-001/004):
//!
//! ```text
//! { format, version,
//!   header: { build: { sim, content, terrain, shapes },
//!             versions: { sim, client, assets },   // opaque release ids (versions.md, "Carrying the versions")
//!             start: { setup, seed: [a, b], tickMs, clients: [id, id] },
//!             end: { tick, reason, capped } },
//!   signatures: nil,                    // row E (ADR 0020) fills this
//!   inputs: [ [run ...], [run ...] ],   // per client, ascending id; run = [tick, x, y, z, yaw, pitch, flags, equip | nil]
//!   chunks: [ [tick, hash, [digest, digest], nil] ... ] }  // the last slot is the chunk signature, row E
//! ```
//!
//! `flags` is `fire | jump << 1`. A client's input before its first run is neutral.

use botzin_codec_rs::{Value, encode};
use botzin_game_schema::input::ClientInput;
use rmpv::Value as Wire;
use sha2::{Digest, Sha256};

use super::error::NetError;
use super::session::HASH_EVERY;

/// The replay format name.
pub const FORMAT: &str = "botzin-replay";
/// The replay format version. Version 2 added `header.versions`; version 1 replays are refused, never read with a
/// default (versions.md, "Carrying the versions").
// spec: docs/specs/release/versions.md#carrying-the-versions
pub const VERSION: u32 = 2;
/// Confirmed ticks per chunk (the checkpoint interval of ADR 0006).
pub const CHUNK_TICKS: u32 = HASH_EVERY;

/// The sim release, client and assets versions the match ran on (versions.md, "The three versions"). Opaque strings:
/// they are carried and compared for equality, never parsed, so their form can change without a format change.
// spec: docs/specs/release/versions.md#carrying-the-versions
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplayVersions {
    /// The sim release id the match was played on.
    pub sim_release: String,
    /// The client version every peer ran.
    pub client: String,
    /// The assets version that client pins.
    pub assets: String,
}

impl ReplayVersions {
    /// Whether all three versions are named: a replay that names no sim, client or assets cannot be opened with its
    /// own sim and client (versions.md, "Carrying the versions").
    #[must_use]
    pub const fn complete(&self) -> bool {
        !self.sim_release.is_empty() && !self.client.is_empty() && !self.assets.is_empty()
    }
}

/// The facts about the match a validator needs and the session cannot know: which build and documents played it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplayHeader {
    /// Hash of the sim build (`.wasm`) that played the match.
    pub sim_build: String,
    /// `SHA-256` of the content document.
    pub content_sha256: String,
    /// `SHA-256` of the terrain document.
    pub terrain_sha256: String,
    /// `SHA-256` of the shape blob.
    pub shapes_sha256: String,
    /// The versions the match ran on.
    pub versions: ReplayVersions,
    /// The match setup document, as the peers started it.
    pub setup: String,
    /// The match seed, which is also inside `setup`.
    pub seed: [u32; 2],
    /// Milliseconds per tick.
    pub tick_ms: u32,
}

/// The size the recorder reserves; a match that needs more stops recording.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReplayLimits {
    /// The most ticks recorded.
    pub max_ticks: u32,
    /// The most input runs recorded per client.
    pub max_runs: usize,
}

/// One input change.
#[derive(Clone, Copy, Debug)]
struct Run {
    /// The first tick the input applies to.
    tick: u32,
    /// The input from then on.
    input: ClientInput,
}

/// One checkpoint.
#[derive(Clone, Copy, Debug)]
struct Chunk {
    /// The confirmed tick.
    tick: u32,
    /// The state hash after it.
    hash: u64,
    /// Each client's running input digest, in client order.
    digests: [[u8; 32]; super::session::MAX_ROOM_CLIENTS],
}

/// A float with `-0` folded into `0`, because `MessagePack` writes both as the integer `0`.
const fn plain(number: f32) -> f32 {
    if number == 0.0 { 0.0 } else { number }
}

/// Feeds one confirmed input into a running digest: tick, client, axes, yaw, pitch, flags and equip slot, as
/// fixed-size little-endian fields (27 bytes), so a validator can recompute it from a replay's runs.
pub fn digest_input(digest: &mut Sha256, tick: u32, input: &ClientInput) {
    digest.update(tick.to_le_bytes());
    digest.update([input.client_id]);
    for axis in input.axes {
        digest.update(plain(axis).to_le_bytes());
    }
    digest.update(plain(input.yaw).to_le_bytes());
    digest.update(plain(input.pitch).to_le_bytes());
    digest.update([
        u8::from(input.fire)
            | u8::from(input.jump) << 1
            | u8::from(input.equip_slot.is_some()) << 2
            | u8::from(input.first_person) << 3
            | u8::from(input.free_look) << 4,
        input.equip_slot.unwrap_or(0),
    ]);
}

/// A neutral input for `client_id`: what a client has before its first run.
#[must_use]
pub const fn neutral(client_id: u8) -> ClientInput {
    ClientInput {
        client_id,
        axes: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        fire: false,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    }
}

/// Records the confirmed ticks of a two-client match.
#[derive(Debug)]
pub struct Recorder {
    /// What to write in the header.
    header: ReplayHeader,
    /// The two client ids, ascending.
    ids: Vec<u8>,
    /// The limits the buffers were reserved for.
    limits: ReplayLimits,
    /// Input change runs per client.
    runs: Vec<Vec<Run>>,
    /// The previous confirmed input per client.
    last: Vec<ClientInput>,
    /// Running digest per client.
    digests: Vec<Sha256>,
    /// One entry per chunk.
    chunks: Vec<Chunk>,
    /// The last tick recorded.
    recorded: u32,
    /// The state hash after the last tick recorded.
    last_hash: u64,
    /// The tick that did not fit, once recording stopped.
    capped: Option<u32>,
}

impl Recorder {
    /// A recorder for clients `ids`, with every buffer reserved for `limits`.
    #[must_use]
    pub fn new(header: ReplayHeader, ids: impl AsRef<[u8]>, limits: ReplayLimits) -> Self {
        let chunks = usize::try_from(limits.max_ticks / CHUNK_TICKS).unwrap_or(0) + 1;
        let ids = ids.as_ref();

        Self {
            header,
            ids: ids.to_vec(),
            limits,
            runs: ids
                .iter()
                .map(|_| Vec::with_capacity(limits.max_runs))
                .collect(),
            last: ids.iter().copied().map(neutral).collect(),
            digests: ids.iter().map(|_| Sha256::new()).collect(),
            chunks: Vec::with_capacity(chunks),
            recorded: 0,
            last_hash: 0,
            capped: None,
        }
    }

    /// The last tick recorded.
    #[must_use]
    pub const fn recorded_tick(&self) -> u32 {
        self.recorded
    }

    /// The first tick that did not fit the limits, if recording stopped.
    #[must_use]
    pub const fn capped_at(&self) -> Option<u32> {
        self.capped
    }

    /// Records confirmed tick `tick` (one more than the last), its state hash and its inputs in client order.
    /// Allocates nothing; a tick that does not fit stops recording for good.
    pub fn record(&mut self, tick: u32, hash: u64, used: &[ClientInput]) {
        if self.capped.is_some() {
            return;
        }
        let inputs_ok = used.len() == self.ids.len()
            && used
                .iter()
                .zip(self.ids.iter().copied())
                .all(|(input, id)| input.client_id == id);
        let runs_fit = self
            .runs
            .iter()
            .zip(used.iter().zip(&self.last))
            .all(|(runs, (input, last))| input == last || runs.len() < self.limits.max_runs);
        let chunk_fits =
            !tick.is_multiple_of(CHUNK_TICKS) || self.chunks.len() < self.chunks.capacity();

        if !inputs_ok
            || tick != self.recorded + 1
            || tick > self.limits.max_ticks
            || !runs_fit
            || !chunk_fits
        {
            self.capped = Some(tick);
            return;
        }
        for (((runs, last), digest), input) in self
            .runs
            .iter_mut()
            .zip(&mut self.last)
            .zip(&mut self.digests)
            .zip(used)
        {
            if input != last {
                runs.push(Run {
                    tick,
                    input: *input,
                });
                *last = *input;
            }
            digest_input(digest, tick, input);
        }
        if tick.is_multiple_of(CHUNK_TICKS) {
            self.chunks.push(self.checkpoint(tick, hash));
        }
        self.recorded = tick;
        self.last_hash = hash;
    }

    /// Captures the running digest of each player at a confirmed tick.
    fn checkpoint(&self, tick: u32, hash: u64) -> Chunk {
        let mut digests = [[0; 32]; super::session::MAX_ROOM_CLIENTS];
        for (slot, digest) in digests.iter_mut().zip(&self.digests) {
            *slot = digest.clone().finalize().into();
        }
        Chunk {
            tick,
            hash,
            digests,
        }
    }

    /// The `header` object of the export.
    fn header_value(&self, end: u32, reason: &str) -> Value {
        let key = |name: &str| Value::Plain(Wire::from(name));
        let text = |value: &str| Value::Plain(Wire::from(value));
        let uint = |number: u64| Value::Plain(Wire::from(number));
        let header = &self.header;

        Value::Object(vec![
            (
                key("build"),
                Value::Object(vec![
                    (key("sim"), text(&header.sim_build)),
                    (key("content"), text(&header.content_sha256)),
                    (key("terrain"), text(&header.terrain_sha256)),
                    (key("shapes"), text(&header.shapes_sha256)),
                ]),
            ),
            (
                key("versions"),
                Value::Object(vec![
                    (key("sim"), text(&header.versions.sim_release)),
                    (key("client"), text(&header.versions.client)),
                    (key("assets"), text(&header.versions.assets)),
                ]),
            ),
            (
                key("start"),
                Value::Object(vec![
                    (key("setup"), text(&header.setup)),
                    (
                        key("seed"),
                        Value::Array(
                            header
                                .seed
                                .iter()
                                .map(|word| uint(u64::from(*word)))
                                .collect(),
                        ),
                    ),
                    (key("tickMs"), uint(u64::from(header.tick_ms))),
                    (
                        key("clients"),
                        Value::Array(self.ids.iter().map(|id| uint(u64::from(*id))).collect()),
                    ),
                ]),
            ),
            (
                key("end"),
                Value::Object(vec![
                    (key("tick"), uint(u64::from(end))),
                    (key("reason"), text(reason)),
                    (
                        key("capped"),
                        Value::Plain(Wire::Boolean(self.capped.is_some())),
                    ),
                ]),
            ),
        ])
    }

    /// Writes the replay up to `end_tick` (clamped to the last recorded tick) as odinlite `MessagePack`.
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when an input float is not finite or the value does not encode.
    pub fn export(&self, end_tick: u32, reason: &str) -> Result<Vec<u8>, NetError> {
        // A checkpoint attests inputs and state, so a replay ends on one: at the last recorded tick (a final
        // checkpoint is written for the partial chunk) or, when cut earlier, at the last whole chunk.
        let end = match end_tick.min(self.recorded) {
            at if at == self.recorded => at,
            at => at - at % CHUNK_TICKS,
        };
        let key = |name: &str| Value::Plain(Wire::from(name));
        let text = |value: &str| Value::Plain(Wire::from(value));
        let uint = |number: u64| Value::Plain(Wire::from(number));
        let float = |number: f32| -> Result<Value, NetError> {
            number
                .is_finite()
                .then(|| Value::Plain(Wire::F64(f64::from(plain(number)))))
                .ok_or(NetError::Message("replay input is not finite"))
        };
        let mut inputs = Vec::with_capacity(2);

        for runs in &self.runs {
            let mut list = Vec::with_capacity(runs.len());

            for run in runs.iter().take_while(|run| run.tick <= end) {
                let input = &run.input;
                let [x, y, z] = input.axes;

                list.push(Value::Array(vec![
                    uint(u64::from(run.tick)),
                    float(x)?,
                    float(y)?,
                    float(z)?,
                    float(input.yaw)?,
                    float(input.pitch)?,
                    uint(
                        u64::from(input.fire)
                            | u64::from(input.jump) << 1
                            | u64::from(input.first_person) << 2
                            | u64::from(input.free_look) << 3,
                    ),
                    input
                        .equip_slot
                        .map_or(Value::Plain(Wire::Nil), |slot| uint(u64::from(slot))),
                ]));
            }
            inputs.push(Value::Array(list));
        }
        let digest = |bytes: [u8; 32]| Value::ArrayBuffer(bytes.to_vec());
        let tail = (end == self.recorded && !end.is_multiple_of(CHUNK_TICKS))
            .then(|| self.checkpoint(end, self.last_hash));
        let chunks = self
            .chunks
            .iter()
            .take_while(|chunk| chunk.tick <= end)
            .chain(tail.as_ref())
            .map(|chunk| {
                Value::Array(vec![
                    uint(u64::from(chunk.tick)),
                    uint(chunk.hash),
                    Value::Array(
                        chunk
                            .digests
                            .iter()
                            .take(self.ids.len())
                            .copied()
                            .map(digest)
                            .collect(),
                    ),
                    Value::Plain(Wire::Nil),
                ])
            })
            .collect();
        let root = Value::Object(vec![
            (key("format"), text(FORMAT)),
            (key("version"), uint(u64::from(VERSION))),
            (key("header"), self.header_value(end, reason)),
            (key("signatures"), Value::Plain(Wire::Nil)),
            (key("inputs"), Value::Array(inputs)),
            (key("chunks"), Value::Array(chunks)),
        ]);

        encode(&root).map_err(|_| NetError::Message("replay does not encode"))
    }
}
