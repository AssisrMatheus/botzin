//! The re-simulation: checks a replay in the order ADR 0020 (Decision 4) gives, cheapest first, then replays its
//! inputs through an [`Engine`] and compares every checkpoint.
//!
//! 1. The file decodes ([`crate::replay`]); the recording did not hit a cap; it carries no signature this
//!    validator cannot check (signatures without seat keys).
//! 2. The sim build and the three documents it names are the ones this validator holds, and the held documents
//!    are intact ([`Manifest`]).
//! 3. The header agrees with the setup (the seed, the client ids) and with the sim (`tickMs`).
//! 4. The recorded runs and checkpoints are well formed.
//! 5. A signed replay (T-526; ADR 0020 Decision 4 steps 2 and 3, follow-ups E and F): every reveal hashes to its
//!    commitment and the seed is theirs (INV-NET-009); the seat keys are valid and distinct; the match id is the
//!    start record's; and every checkpoint carries each seat's Ed25519 signature of its recorded digest and the
//!    recorded state hash (INV-NET-007). The seed is checked first because it is cheaper than the signatures. A
//!    ranked validation ([`validate_ranked`]) refuses an unsigned replay.
//! 6. Tick by tick: apply the recorded inputs, step the sim, run the agreed departures that land on the tick (T-528:
//!    `leave_client` right after tick `last + 1`, as the rollback session does), extend each client's running digest,
//!    and at every checkpoint compare the digests (client order) and then the state hash. The first difference is the verdict
//!    and the checkpoint's tick: inputs and state are only attested at checkpoints, so a change is found at the
//!    first checkpoint at or after it.
//!
//! The loop allocates nothing: input cursors, the current inputs and the two running SHA-256 contexts live on
//! the stack, and a checkpoint finalises a copy of each context on the stack.
//!
//! [`Validation`] runs these steps in pieces of bounded work and writes its whole state between pieces, so a host with
//! a small CPU budget per call resumes it on a fresh instance (T-530).

use botzin_game_schema::input::ClientInput;
use botzin_sim::net::integrity::{
    SeedError, check_seed, chunk_message, key_is_valid, start_digest, verify,
};
use botzin_sim::net::replay::{CHUNK_TICKS, digest_input, neutral};
use serde::Deserialize;

use crate::docs::{Documents, HeldDocuments, Manifest, hex};
use crate::engine::Engine;
use crate::evidence::Evidence;
use crate::recovery;
use crate::releases::Release;
use crate::replay::{Chunk, Replay, Run, Signatures, decode_replay};
use crate::sha::ResumableSha256;
use crate::verdict::{DocKind, Reason, Verdict};

/// The seed and the client ids of a setup document, the only fields the header must agree with.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetupFacts {
    /// The match seed.
    seed: [u32; 2],
    /// Optional sandbox scenario override.
    #[serde(default)]
    scenario: Option<serde_json::Value>,
    /// The clients.
    clients: Vec<SetupClient>,
    /// The session type; a ranked replay never comes from a sandbox match (`botzin_sim::ffi::SessionType`).
    #[serde(default, rename = "type")]
    session_type: botzin_sim::ffi::SessionType,
}

/// A client of the setup.
#[derive(Deserialize)]
struct SetupClient {
    /// Client id.
    id: u8,
    /// A CPU seat's difficulty: the sim plays it, so it is not a replay client and signs nothing (ADR 0061).
    #[serde(default)]
    cpu: Option<serde_json::Value>,
}

/// How many ticks before its last stamped tick a departed seat may stop signing (T-528): its confirmed tick trails its
/// stamps by at most the input delay and the rollback window, and one more chunk covers the signature that was still
/// on its way when it left. Every earlier checkpoint must carry its signature like any other seat's.
// INV-NET-007
pub const DEPARTURE_GRACE: u32 = botzin_sim::net::recovery::DEPARTURE_GRACE;

/// A verdict that fails at `tick`.
const fn invalid(tick: u32, reason: Reason) -> Verdict {
    Verdict::Invalid { tick, reason }
}

/// The checks before the documents: the recording did not hit a cap, its signatures can be checked, and it names this
/// sim build; the first failure.
fn head_checks<E: Engine>(engine: &E, replay: &Replay) -> Result<(), Reason> {
    if replay.capped {
        return Err(Reason::Capped);
    }
    if replay.seats.is_empty()
        && (replay.signatures != Signatures::Absent
            || replay.chunks.iter().any(|chunk| chunk.signed)
            || replay.recovery.iter().any(|list| !list.is_empty()))
    {
        return Err(Reason::SignaturesUnverifiable);
    }
    if replay.sim_build != engine.build_id() {
        return Err(Reason::UnknownSimBuild);
    }
    Ok(())
}

/// The document the replay names for `kind` is the one the manifest holds.
fn named_check(manifest: &Manifest, replay: &Replay, kind: DocKind) -> Result<(), Reason> {
    let named = match kind {
        DocKind::Content => &replay.content,
        DocKind::Terrain => &replay.terrain,
        DocKind::Shapes => &replay.shapes,
    };

    if *named == manifest.entry(kind).source_sha256 {
        Ok(())
    } else {
        Err(Reason::UnknownDocument(kind))
    }
}

/// The header agrees with the setup: a normal match, the seed, the client ids.
fn setup_checks(replay: &Replay) -> Result<(), Reason> {
    let setup: SetupFacts = serde_json::from_str(&replay.setup)
        .map_err(|_| Reason::HeaderMismatch("setup is not a match setup"))?;

    if setup.session_type != botzin_sim::ffi::SessionType::Normal {
        return Err(Reason::HeaderMismatch("sandbox setup"));
    }
    if setup.scenario.is_some() {
        return Err(Reason::HeaderMismatch("scenario override"));
    }
    if setup.seed != replay.seed {
        return Err(Reason::HeaderMismatch("seed"));
    }
    let mut ids: Vec<u8> = setup
        .clients
        .iter()
        .filter(|client| client.cpu.as_ref().is_none_or(serde_json::Value::is_null))
        .map(|client| client.id)
        .collect();

    ids.sort_unstable();
    if ids != replay.clients {
        return Err(Reason::HeaderMismatch("clients"));
    }
    Ok(())
}

/// The recorded runs and checkpoints are what the recorder writes: runs ascending inside `1..=end`, checkpoints at
/// every [`CHUNK_TICKS`] up to the last whole one.
fn shape_checks(replay: &Replay) -> Result<(), Reason> {
    let end = replay.end_tick;

    for runs in &replay.runs {
        let mut previous = 0;

        for run in runs {
            if run.tick <= previous || run.tick > end {
                return Err(Reason::Malformed(
                    "input runs are not ascending inside the match",
                ));
            }
            previous = run.tick;
        }
    }
    // One checkpoint per whole chunk, and a final one at the last tick when it is not a multiple (the replay
    // ends on an attested tick).
    let whole = usize::try_from(end / CHUNK_TICKS).ok();
    let tail = !end.is_multiple_of(CHUNK_TICKS);
    let expected = whole.map(|count| count + usize::from(tail));

    if expected != Some(replay.chunks.len())
        || replay
            .chunks
            .iter()
            .zip(1_u32..)
            .any(|(chunk, number)| chunk.tick != number.saturating_mul(CHUNK_TICKS).min(end))
    {
        return Err(Reason::Malformed("checkpoints are not one per chunk"));
    }
    // Departures (T-528): one per recorded client at most, ascending, landing inside the replay; after its last tick a
    // departed client's input is neutral, as the session gave it.
    let mut previous = None;

    for (client, last) in &replay.departures {
        let Some(index) = replay.clients.iter().position(|id| id == client) else {
            return Err(Reason::Malformed("a departure names no client"));
        };
        if previous.is_some_and(|before| before >= *client)
            || last.checked_add(1).is_none_or(|lands| lands > end)
        {
            return Err(Reason::Malformed(
                "departures are not ascending inside the match",
            ));
        }
        let after = replay
            .runs
            .get(index)
            .into_iter()
            .flatten()
            .filter(|run| run.tick > *last);

        for run in after {
            if run.input != neutral(*client) {
                return Err(Reason::Malformed("a departed client still plays"));
            }
        }
        previous = Some(*client);
    }
    // Recovery (T-555): each absent seat's signing epochs are well formed.
    recovery::shape(replay)
}

/// Whether `client`'s signature of the checkpoint at `tick` may be missing: it left at `last` and the checkpoint is
/// within [`DEPARTURE_GRACE`] of it or after it (T-528), or it was absent and the checkpoint is within that grace of
/// its first absence or after it (T-555; its inputs are then attested by its receipts, [`recovery`]).
fn departed_by(replay: &Replay, client: u8, tick: u32) -> bool {
    replay
        .departures
        .iter()
        .any(|(id, last)| *id == client && tick > last.saturating_sub(DEPARTURE_GRACE))
        || recovery::excused_from(replay, client).is_some_and(|from| tick > from)
}

/// A signed replay's commit-reveal, keys and match id (INV-NET-007, INV-NET-009): the match id the chunk signatures
/// sign, `None` for an unsigned replay (whether it may count is the caller's, [`validate_ranked`]), else the first
/// failure at tick 0. The seed is checked first because it is cheaper than the signatures.
// INV-NET-007, INV-NET-009, ADR 0020
fn integrity_head(replay: &Replay) -> Result<Option<[u8; 32]>, Verdict> {
    let seats = &replay.seats;

    if seats.is_empty() {
        return Ok(None);
    }
    // Cheapest first: one SHA-256 per seat and one for the seed, before any signature.
    match check_seed(seats, replay.seed) {
        Ok(()) => {}
        Err(SeedError::Reveal(index)) => {
            let client = replay.clients.get(index).copied().unwrap_or(u8::MAX);

            return Err(invalid(0, Reason::CommitmentMismatch { client }));
        }
        Err(SeedError::Seed) => return Err(invalid(0, Reason::SeedMismatch)),
    }
    for (index, seat) in seats.iter().enumerate() {
        if !key_is_valid(&seat.key)
            || seats
                .iter()
                .skip(index + 1)
                .any(|other| other.key == seat.key)
        {
            return Err(invalid(0, Reason::HeaderMismatch("seat keys")));
        }
    }
    let match_id = start_digest(&replay.header(), &replay.clients);

    match replay.signatures {
        Signatures::Ed25519 { match_id: named } if named == match_id => Ok(Some(match_id)),
        Signatures::Ed25519 { .. } => Err(invalid(0, Reason::HeaderMismatch("match id"))),
        Signatures::Absent | Signatures::Unreadable => {
            Err(invalid(0, Reason::Malformed("signatures")))
        }
    }
}

/// Every seat's Ed25519 signature of checkpoint `chunk`: of its recorded digest and the recorded state hash, under
/// `match_id` (INV-NET-007); a departed seat may stop signing ([`DEPARTURE_GRACE`]). The failure at the checkpoint's
/// tick.
// INV-NET-007, ADR 0020
fn chunk_signatures(replay: &Replay, match_id: &[u8; 32], chunk: &Chunk) -> Result<(), Verdict> {
    let seats = &replay.seats;

    for (seat, ((client, digest), signature)) in replay
        .clients
        .iter()
        .zip(&chunk.digests)
        .zip(&chunk.signatures)
        .enumerate()
    {
        let Some(signature) = signature else {
            if departed_by(replay, *client, chunk.tick) {
                continue;
            }
            return Err(invalid(
                chunk.tick,
                Reason::MissingSignature { client: *client },
            ));
        };
        let message = chunk_message(match_id, chunk.tick, *client, digest, chunk.hash);
        let key = seats.get(seat).map_or([0; 32], |seat| seat.key);

        if verify(&key, &message, signature) {
            continue;
        }
        // Signed by another seat's key: over this seat's slot, or over the other seat's own digest moved here.
        let foreign = seats
            .iter()
            .zip(replay.clients.iter().zip(&chunk.digests))
            .filter(|(other, _)| other.key != key)
            .find(|(other, (signer, signer_digest))| {
                verify(&other.key, &message, signature)
                    || verify(
                        &other.key,
                        &chunk_message(match_id, chunk.tick, **signer, signer_digest, chunk.hash),
                        signature,
                    )
            });
        let reason = match foreign {
            Some((_, (signer, _))) => Reason::WrongSigner {
                client: *client,
                signer: *signer,
            },
            None => Reason::BadSignature { client: *client },
        };

        return Err(invalid(chunk.tick, reason));
    }
    Ok(())
}

/// One client's replay cursor: the index of its next run, the input in force and its running digest. It names the
/// runs by index so a [`Validation`] can own the replay it walks.
#[derive(Clone)]
struct Cursor {
    /// Index of the next run to apply.
    next: usize,
    /// The input in force.
    current: ClientInput,
    /// The running digest over every input so far; persisted between steps ([`ResumableSha256`]).
    digest: ResumableSha256,
    /// The digest of the current signing epoch from its first tick (epochs after an absence, T-555); persisted too.
    segment: ResumableSha256,
}

impl Cursor {
    /// A cursor before tick 1: the client is neutral.
    const fn new(client_id: u8) -> Self {
        Self {
            next: 0,
            current: neutral(client_id),
            digest: ResumableSha256::new(),
            segment: ResumableSha256::new(),
        }
    }

    /// Rule 5 of [`recovery`] at `tick` for client index `index`: mixes the tick's input into the epoch digest (an
    /// epoch after an absence restarts it at its first tick) and, at an epoch's last tick, verifies its receipt.
    fn receipts(
        &mut self,
        replay: &Replay,
        index: usize,
        tick: u32,
        match_id: &[u8; 32],
    ) -> Result<(), Verdict> {
        let Some(segment) = recovery::segment_at(replay, index, tick) else {
            return Ok(());
        };
        let client = replay.clients.get(index).copied().unwrap_or(0);

        if segment.epoch != 0 {
            if tick == segment.start {
                self.segment = ResumableSha256::new();
            }
            digest_input(&mut self.segment, tick, &self.current);
        }
        if tick != segment.end {
            return Ok(());
        }
        let digest = if segment.epoch == 0 {
            self.digest.digest()
        } else {
            self.segment.digest()
        };

        if recovery::receipt_verifies(match_id, client, segment, &digest) {
            Ok(())
        } else {
            Err(invalid(tick, Reason::BadReceipt { client }))
        }
    }

    /// Applies a run of `runs` starting at `tick`, if any, and mixes the tick's input into the digest.
    fn advance(&mut self, runs: &[Run], tick: u32) {
        if let Some(run) = runs.get(self.next).filter(|run| run.tick == tick) {
            self.current = run.input;
            self.next += 1;
        }
        digest_input(&mut self.digest, tick, &self.current);
    }

    /// Appends the run index and the digests; the input in force is the last run applied, so it is not written.
    fn write(&self, out: &mut Vec<u8>) {
        put_u32(out, u32::try_from(self.next).unwrap_or(u32::MAX));
        self.digest.write(out);
        self.segment.write(out);
    }

    /// Reads what [`Self::write`] wrote for client `client_id`, whose runs are `runs`.
    fn read(reader: &mut Reader<'_>, client_id: u8, runs: &[Run]) -> Option<Self> {
        let next = usize::try_from(reader.u32()?).ok()?;
        let (digest, rest) = ResumableSha256::read(reader.rest)?;
        let (segment, rest) = ResumableSha256::read(rest)?;

        reader.rest = rest;
        let current = match next.checked_sub(1) {
            None => neutral(client_id),
            Some(last) => runs.get(last)?.input,
        };

        Some(Self {
            next,
            current,
            digest,
            segment,
        })
    }
}

/// Where a re-simulation stands: both cursors, the next checkpoint and the last tick stepped.
#[derive(Clone)]
struct Progress {
    /// One cursor per client, in client order.
    cursors: [Cursor; 2],
    /// Index of the next checkpoint to compare.
    chunk: usize,
    /// The last tick stepped (0 before the first).
    tick: u32,
}

impl Progress {
    /// Before tick 1 of `replay`.
    const fn new(replay: &Replay) -> Self {
        let [first, second] = replay.clients;

        Self {
            cursors: [Cursor::new(first), Cursor::new(second)],
            chunk: 0,
            tick: 0,
        }
    }

    /// Steps `engine` through at most `budget` ticks of `replay`, comparing every checkpoint on the way and, under
    /// `match_id` (a signed replay), verifying every receipt of an absent seat's epochs (T-555): `Ok(true)` once the
    /// last tick reproduced, `Ok(false)` when ticks remain, else the failing verdict. Allocates nothing.
    fn advance<E: Engine>(
        &mut self,
        engine: &mut E,
        replay: &Replay,
        budget: u32,
        match_id: Option<&[u8; 32]>,
    ) -> Result<bool, Verdict> {
        let last = self.tick.saturating_add(budget).min(replay.end_tick);

        while self.tick < last {
            let tick = self.tick + 1;
            let [first, second] = &mut self.cursors;

            first.advance(&replay.runs[0], tick);
            second.advance(&replay.runs[1], tick);
            self.tick = tick;
            if let Some(match_id) = match_id {
                first.receipts(replay, 0, tick, match_id)?;
                second.receipts(replay, 1, tick, match_id)?;
            }
            if let Err(code) = engine.step(tick, &[first.current, second.current]) {
                return Err(invalid(tick, Reason::TickRefused(code)));
            }
            for (client, last) in &replay.departures {
                if last.checked_add(1) == Some(tick)
                    && let Err(code) = engine.leave(*client)
                {
                    return Err(invalid(tick, Reason::TickRefused(code)));
                }
            }
            if !tick.is_multiple_of(CHUNK_TICKS) && tick != replay.end_tick {
                continue;
            }
            let Some(chunk) = replay.chunks.get(self.chunk) else {
                return Err(invalid(
                    tick,
                    Reason::Malformed("checkpoints are not one per chunk"),
                ));
            };
            self.chunk += 1;
            let digests: [[u8; 32]; 2] = [first.digest.digest(), second.digest.digest()];

            for ((recorded, computed), client) in
                chunk.digests.iter().zip(&digests).zip(replay.clients)
            {
                if recorded != computed {
                    return Err(invalid(tick, Reason::DigestMismatch { client }));
                }
            }
            let simulated = engine.state_hash();

            if simulated != chunk.hash {
                return Err(invalid(
                    tick,
                    Reason::HashMismatch {
                        recorded: chunk.hash,
                        simulated,
                    },
                ));
            }
        }
        Ok(self.tick >= replay.end_tick)
    }

    /// Appends the last tick, the next checkpoint and both cursors.
    fn write(&self, out: &mut Vec<u8>) {
        put_u32(out, self.tick);
        put_u32(out, u32::try_from(self.chunk).unwrap_or(u32::MAX));
        for cursor in &self.cursors {
            cursor.write(out);
        }
    }

    /// Reads what [`Self::write`] wrote for `replay`, or `None` when it does not fit the replay.
    fn read(reader: &mut Reader<'_>, replay: &Replay) -> Option<Self> {
        let tick = reader.u32()?;
        let chunk = usize::try_from(reader.u32()?).ok()?;
        let [first, second] = replay.clients;
        let [first_runs, second_runs] = &replay.runs;
        let cursors = [
            Cursor::read(reader, first, first_runs)?,
            Cursor::read(reader, second, second_runs)?,
        ];

        (tick <= replay.end_tick && chunk <= replay.chunks.len()).then_some(Self {
            cursors,
            chunk,
            tick,
        })
    }
}

/// Replays `replay`'s inputs on `engine` (already created from the replay's setup) and compares every checkpoint:
/// `Ok` when all reproduce, else the failing verdict. This is the loop that allocates nothing on the validator's side.
///
/// # Errors
///
/// The invalid [`Verdict`] of the first tick that fails.
pub fn resimulate<E: Engine>(engine: &mut E, replay: &Replay) -> Result<(), Verdict> {
    let match_id = integrity_head(replay).ok().flatten();

    Progress::new(replay)
        .advance(engine, replay, u32::MAX, match_id.as_ref())
        .map(|_| ())
}

/// Units one re-simulated tick costs: the unit of a step's budget (T-530). The checks before the re-simulation are
/// counted in the same unit from their measured cost against a tick's, so one budget bounds a step's CPU whatever phase
/// it runs (`work/t-530/step-timing.md`: a tick about 3.0 to 3.4 µs in `botzin_validator.wasm` under V8 and
/// `JavaScriptCore`).
// spec: docs/specs/networking/match-validator.md#re-simulation
pub const TICK_UNITS: u32 = 1;

/// Document bytes hashed per unit (T-530): SHA-256 in the validator's WebAssembly hashes 512 bytes in 1.8 to 2.8 µs.
pub const DOCUMENT_BYTES_PER_UNIT: usize = 512;

/// Units one checkpoint's signatures cost (T-530): its two Ed25519 verifications take 190 to 270 µs.
pub const SIGNATURE_UNITS: u32 = 90;

/// Units one receipt verification costs during the re-simulation (T-555): one Ed25519 verification, half a
/// checkpoint's two.
pub const RECEIPT_UNITS: u32 = SIGNATURE_UNITS / 2;

/// Units reading a content image costs ([`crate::content_image`], T-530 attempt 2): decoding the released pack's image
/// (555 KB), which `sim-derive stage` derives from its JSON once, takes about 1.5 ms in the validator's WebAssembly under
/// V8 (`docs/specs/networking/match-validator.md`, "Step timing").
pub const CONTENT_IMAGE_UNITS: u32 = 500;

/// Units parsing a content pack JSON costs: the released pack (1.8 MB) in about 3.4 ms. Only a derived documents
/// directory holds JSON; the staged documents the Durable Object reads hold the image.
pub const CONTENT_JSON_UNITS: u32 = 1000;

/// Units creating the match costs once the content is read: the terrain, the shapes, the world and the start, at most
/// on deadcolony (its staged shapes, 1.6 MB of baked interiors: about 1.6 ms).
pub const WORLD_UNITS: u32 = 500;

/// Units creating the match from the content document `content` costs: reading it ([`CONTENT_IMAGE_UNITS`] or
/// [`CONTENT_JSON_UNITS`]) and [`WORLD_UNITS`]. On a small budget it is a step of its own. The cost does not depend on
/// the instance, so a validation evicted before every step takes exactly the steps of one never evicted.
fn create_units(content: &[u8]) -> u32 {
    let content_units = if crate::content_image::is_image(content) {
        CONTENT_IMAGE_UNITS
    } else {
        CONTENT_JSON_UNITS
    };

    content_units.saturating_add(WORLD_UNITS)
}

/// Bytes that open a persisted [`Validation`] state ([`Validation::export`]).
const STATE_MAGIC: &[u8; 4] = b"BZVS";

/// The persisted state's format version. Version 2 (T-555) binds the directory evidence and persists each cursor's
/// epoch digest; a version 1 state is not resumed (the host starts the replay again).
const STATE_VERSION: u8 = 2;

/// The digest a persisted state binds for `evidence`: its document's `SHA-256`, or zeros without evidence.
fn evidence_digest(evidence: Option<&Evidence>) -> [u8; 32] {
    evidence.map_or([0; 32], |evidence| evidence.digest)
}

/// The state hash the replay records at its last checkpoint (0 without one): with the end tick and the checkpoint
/// count, what ties a persisted state to its replay.
fn last_checkpoint_hash(replay: &Replay) -> u64 {
    replay.chunks.last().map_or(0, |chunk| chunk.hash)
}

/// Appends a little-endian `u32`.
fn put_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// A cursor over persisted state bytes.
struct Reader<'a> {
    /// The bytes not read yet.
    rest: &'a [u8],
}

impl<'a> Reader<'a> {
    /// The next `count` bytes.
    fn bytes(&mut self, count: usize) -> Option<&'a [u8]> {
        let (head, rest) = self.rest.split_at_checked(count)?;

        self.rest = rest;
        Some(head)
    }

    /// The next byte.
    fn u8(&mut self) -> Option<u8> {
        self.bytes(1)?.first().copied()
    }

    /// The next little-endian `u32`.
    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.bytes(4)?.try_into().ok()?))
    }
}

/// What a stepped validation does next.
#[derive(Clone)]
enum Phase {
    /// Hashes document `kind` (an index into [`DocKind::ALL`]; 3 once all are checked) a slice per step; `None`
    /// before the kind's name is checked.
    Documents {
        /// The document being checked.
        kind: usize,
        /// Its hash so far.
        hasher: Option<ResumableSha256>,
    },
    /// Checks the signatures of checkpoint `chunk` and on.
    Signatures {
        /// The next checkpoint to check.
        chunk: usize,
    },
    /// Creates the match: a step of its own.
    Create,
    /// Re-simulates.
    Simulate,
}

impl Phase {
    /// The tag written for the phase.
    const fn tag(&self) -> u8 {
        match self {
            Self::Documents { .. } => 0,
            Self::Signatures { .. } => 1,
            Self::Create => 2,
            Self::Simulate => 3,
        }
    }
}

/// Why a persisted state cannot be resumed (T-530); the host then starts the replay again from the beginning.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ResumeError {
    /// The replay no longer decodes.
    Replay(&'static str),
    /// The bytes are not a state of this replay and this validator.
    State(&'static str),
    /// The engine could not recreate the match or take the state.
    Engine(&'static str),
}

impl core::fmt::Display for ResumeError {
    /// One line.
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            Self::Replay(part) => write!(out, "replay: {part}"),
            Self::State(why) => write!(out, "state: {why}"),
            Self::Engine(why) => write!(out, "engine: {why}"),
        }
    }
}

/// A re-simulation run in steps (T-528, T-530). [`Validation::open`] decodes the replay and makes the cheap header
/// checks; each [`Validation::step`] then does at most a budget of work in units of one re-simulated tick: the
/// document hashes, the checkpoint signatures, the creation of the match and the ticks, in the
/// order one-shot validation makes them, so a host with a small CPU budget per call (a Durable Object alarm on Workers
/// Free) spreads one match over many calls. Between steps [`Validation::export`] writes the whole resumable state
/// (the phase, the cursors, the running digests and the engine's sim state) and [`Validation::resume`] goes on from
/// it on a fresh engine and a fresh instance. Stepping a replay to its end in any step sizes, with or without a resume
/// between steps, gives exactly the verdict [`validate_with_releases`] (or [`validate_ranked`]) gives in one call;
/// that function is this type stepped to the end. The engine stays with the caller between steps.
// ADR 0020, ADR 0062
pub struct Validation {
    /// The decoded replay.
    replay: Replay,
    /// The manifest the documents are checked against.
    manifest: Manifest,
    /// The documents, until the match is created.
    docs: HeldDocuments,
    /// What the next step does.
    phase: Phase,
    /// The match id the checkpoint signatures sign (signed replays, from the signatures phase on).
    match_id: Option<[u8; 32]>,
    /// Where the re-simulation stands.
    progress: Progress,
    /// A ranked validation refuses a valid but unsigned replay ([`Reason::Unsigned`]).
    ranked: bool,
    /// The directory's absence evidence (T-555), when the host passed it.
    evidence: Option<Evidence>,
    /// The verdict, once reached.
    verdict: Option<Verdict>,
    /// Units the last step spent.
    spent: u32,
}

impl core::fmt::Debug for Validation {
    /// The phase and the ticks done and to do.
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        out.debug_struct("Validation")
            .field("phase", &self.phase.tag())
            .field("tick", &self.progress.tick)
            .field("end_tick", &self.replay.end_tick)
            .field("ranked", &self.ranked)
            .finish_non_exhaustive()
    }
}

/// A step's budget in units: what is left, and whether the step did any work yet (a step always does its first piece
/// of work, so every step makes progress).
struct Budget {
    /// Units left.
    left: u32,
    /// Units spent.
    spent: u32,
}

impl Budget {
    /// Takes `cost` units when they are left, or when nothing was spent yet (then the budget is used up).
    fn afford(&mut self, cost: u32) -> bool {
        if cost <= self.left {
            self.left -= cost;
            self.spent = self.spent.saturating_add(cost);
            true
        } else if self.spent == 0 {
            self.spent = self.left.max(1);
            self.left = 0;
            true
        } else {
            false
        }
    }
}

impl Validation {
    /// Decodes `replay_bytes` and makes the checks that come before the documents (release, cap, signability, build).
    /// Nothing is hashed, verified or created yet: [`Self::step`] does that.
    ///
    /// # Errors
    ///
    /// The invalid [`Verdict`] of the first check that fails.
    pub fn open<E: Engine>(
        engine: &E,
        manifest: Manifest,
        docs: HeldDocuments,
        replay_bytes: &[u8],
        releases: &[Release],
        selected: Option<&Release>,
        ranked: bool,
    ) -> Result<Self, Verdict> {
        Self::open_with_evidence(
            engine,
            manifest,
            docs,
            replay_bytes,
            releases,
            selected,
            ranked,
            None,
        )
    }

    /// [`Self::open`] with the directory's absence evidence for the match (T-555; `None`: no seat may have been
    /// absent).
    ///
    /// # Errors
    ///
    /// The invalid [`Verdict`] of the first check that fails.
    #[expect(
        clippy::too_many_arguments,
        reason = "the stepped open of `Self::open` plus the out-of-band evidence"
    )]
    pub fn open_with_evidence<E: Engine>(
        engine: &E,
        manifest: Manifest,
        docs: HeldDocuments,
        replay_bytes: &[u8],
        releases: &[Release],
        selected: Option<&Release>,
        ranked: bool,
        evidence: Option<Evidence>,
    ) -> Result<Self, Verdict> {
        let replay =
            decode_replay(replay_bytes).map_err(|part| invalid(0, Reason::Malformed(part)))?;

        check_release(
            &replay.versions.sim_release,
            engine.build_id(),
            releases,
            selected,
        )
        .map_err(|reason| invalid(0, reason))?;
        head_checks(engine, &replay).map_err(|reason| invalid(0, reason))?;
        Ok(Self {
            progress: Progress::new(&replay),
            replay,
            manifest,
            docs,
            phase: Phase::Documents {
                kind: 0,
                hasher: None,
            },
            match_id: None,
            ranked,
            evidence,
            verdict: None,
            spent: 0,
        })
    }

    /// [`Self::open`], then every check and the creation of the match in one go: the validation is ready to
    /// re-simulate.
    ///
    /// # Errors
    ///
    /// The invalid [`Verdict`] of the first check that fails; nothing is simulated then.
    pub fn begin<E: Engine>(
        engine: &mut E,
        manifest: &Manifest,
        docs: &Documents<'_>,
        replay_bytes: &[u8],
        releases: &[Release],
        selected: Option<&Release>,
        ranked: bool,
    ) -> Result<Self, Verdict> {
        let mut validation = Self::open(
            engine,
            manifest.clone(),
            HeldDocuments::copy(docs),
            replay_bytes,
            releases,
            selected,
            ranked,
        )?;

        let mut budget = Budget {
            left: u32::MAX,
            spent: 0,
        };

        match validation.work(engine, &mut budget, false) {
            Some(verdict) => Err(verdict),
            None => Ok(validation),
        }
    }

    /// Goes on from a state [`Self::export`] wrote for the same replay and documents, on `engine` (fresh): decodes the
    /// replay and, when the match was already created, creates it again from the documents and installs the
    /// persisted sim state (the engine checks its hash). The documents are copied only when a later step still reads
    /// them (before the match is created).
    ///
    /// # Errors
    ///
    /// Why the state cannot be resumed; start again with [`Self::open`].
    pub fn resume<E: Engine>(
        engine: &mut E,
        manifest: Manifest,
        docs: &Documents<'_>,
        replay_bytes: &[u8],
        state: &[u8],
    ) -> Result<Self, ResumeError> {
        Self::resume_with_evidence(engine, manifest, docs, replay_bytes, state, None)
    }

    /// [`Self::resume`] with the directory's absence evidence the validation was opened with (T-555): the state binds
    /// its digest, so other evidence (or none instead of some) is not resumed.
    ///
    /// # Errors
    ///
    /// Why the state cannot be resumed; start again with [`Self::open_with_evidence`].
    pub fn resume_with_evidence<E: Engine>(
        engine: &mut E,
        manifest: Manifest,
        docs: &Documents<'_>,
        replay_bytes: &[u8],
        state: &[u8],
        evidence: Option<Evidence>,
    ) -> Result<Self, ResumeError> {
        let replay = decode_replay(replay_bytes).map_err(ResumeError::Replay)?;
        let bad = || ResumeError::State("not a state of this replay");
        let mut reader = Reader { rest: state };

        if reader.bytes(STATE_MAGIC.len()) != Some(STATE_MAGIC.as_slice())
            || reader.u8() != Some(STATE_VERSION)
        {
            return Err(ResumeError::State("not a validation state"));
        }
        let ranked = reader.u8().ok_or_else(bad)? != 0;
        let bound = reader.bytes(32).ok_or_else(bad)?;

        if bound != evidence_digest(evidence.as_ref()).as_slice() {
            return Err(ResumeError::State("the state was made with other evidence"));
        }
        let end_tick = reader.u32().ok_or_else(bad)?;
        let chunks = reader.u32().ok_or_else(bad)?;
        let last_hash = reader
            .bytes(8)
            .and_then(|bytes| bytes.try_into().ok())
            .map(u64::from_le_bytes)
            .ok_or_else(bad)?;

        if end_tick != replay.end_tick
            || usize::try_from(chunks).ok() != Some(replay.chunks.len())
            || last_hash != last_checkpoint_hash(&replay)
        {
            return Err(bad());
        }
        let phase = match reader.u8().ok_or_else(bad)? {
            0 => {
                let kind = usize::from(reader.u8().ok_or_else(bad)?);
                let hasher = if reader.u8().ok_or_else(bad)? == 0 {
                    None
                } else {
                    let (hasher, rest) = ResumableSha256::read(reader.rest).ok_or_else(bad)?;

                    reader.rest = rest;
                    Some(hasher)
                };

                if kind > DocKind::ALL.len() {
                    return Err(bad());
                }
                Phase::Documents { kind, hasher }
            }
            1 => Phase::Signatures {
                chunk: usize::try_from(reader.u32().ok_or_else(bad)?).map_err(|_| bad())?,
            },
            2 => Phase::Create,
            3 => Phase::Simulate,
            _ => return Err(bad()),
        };
        let match_id = match phase {
            Phase::Documents { .. } => None,
            _ => integrity_head(&replay).map_err(|_| bad())?,
        };
        let progress = match phase {
            Phase::Simulate => Progress::read(&mut reader, &replay).ok_or_else(bad)?,
            _ => Progress::new(&replay),
        };

        if matches!(phase, Phase::Simulate) {
            engine
                .create(docs, replay.setup.as_bytes())
                .map_err(|_| ResumeError::Engine("the match does not start"))?;
            engine
                .import_state(reader.rest)
                .map_err(ResumeError::Engine)?;
        } else if !reader.rest.is_empty() {
            return Err(bad());
        }
        let docs = if matches!(phase, Phase::Simulate) {
            HeldDocuments::default()
        } else {
            HeldDocuments::copy(docs)
        };

        Ok(Self {
            replay,
            manifest,
            docs,
            phase,
            match_id,
            progress,
            ranked,
            evidence,
            verdict: None,
            spent: 0,
        })
    }

    /// Writes the whole resumable state into `out` (cleared first): the format, the replay it belongs to (its end
    /// tick, checkpoint count and last recorded state hash), the phase and its position, and in the re-simulation the cursors, their running
    /// digests and the engine's state. Equal validations write equal bytes, however they were stepped or resumed.
    ///
    /// # Errors
    ///
    /// The engine cannot write its state, or the validation already has its verdict (nothing to resume).
    pub fn export<E: Engine>(&self, engine: &mut E, out: &mut Vec<u8>) -> Result<(), &'static str> {
        if self.verdict.is_some() {
            return Err("the validation is over");
        }
        out.clear();
        out.extend_from_slice(STATE_MAGIC);
        out.push(STATE_VERSION);
        out.push(u8::from(self.ranked));
        out.extend_from_slice(&evidence_digest(self.evidence.as_ref()));
        put_u32(out, self.replay.end_tick);
        put_u32(
            out,
            u32::try_from(self.replay.chunks.len()).unwrap_or(u32::MAX),
        );
        out.extend_from_slice(&last_checkpoint_hash(&self.replay).to_le_bytes());
        out.push(self.phase.tag());
        match &self.phase {
            Phase::Documents { kind, hasher } => {
                out.push(u8::try_from(*kind).unwrap_or(u8::MAX));
                match hasher {
                    None => out.push(0),
                    Some(hasher) => {
                        out.push(1);
                        hasher.write(out);
                    }
                }
            }
            Phase::Signatures { chunk } => put_u32(out, u32::try_from(*chunk).unwrap_or(u32::MAX)),
            Phase::Create => {}
            Phase::Simulate => {
                self.progress.write(out);
                engine.export_state(out)?;
            }
        }
        Ok(())
    }

    /// Does at most `budget` units of work ([`TICK_UNITS`], [`DOCUMENT_BYTES_PER_UNIT`], [`SIGNATURE_UNITS`],
    /// [`CONTENT_IMAGE_UNITS`] or [`CONTENT_JSON_UNITS`] and [`WORLD_UNITS`]; the first piece of work of a step is always done, so a step always makes progress, and a
    /// piece that does not fit what is left waits for the next step): `None` while work remains, else the verdict (from the engine's own final state when valid). Call
    /// it again after a verdict and it returns the same verdict without stepping.
    pub fn step<E: Engine>(&mut self, engine: &mut E, budget: u32) -> Option<Verdict> {
        if let Some(verdict) = &self.verdict {
            self.spent = 0;
            return Some(verdict.clone());
        }
        let mut budget = Budget {
            left: budget,
            spent: 0,
        };
        let verdict = self.work(engine, &mut budget, true);

        self.spent = budget.spent;
        self.verdict.clone_from(&verdict);
        verdict
    }

    /// The phases of one step; without `simulate` it stops where the re-simulation starts.
    fn work<E: Engine>(
        &mut self,
        engine: &mut E,
        budget: &mut Budget,
        simulate: bool,
    ) -> Option<Verdict> {
        loop {
            let next = match &mut self.phase {
                Phase::Documents { kind, hasher } => {
                    let (kind, mut hasher) = (*kind, hasher.take());
                    let next = self.documents(kind, &mut hasher, budget);

                    if let (Phase::Documents { hasher: slot, .. }, Ok(None)) =
                        (&mut self.phase, &next)
                    {
                        *slot = hasher;
                    }
                    next
                }
                Phase::Signatures { chunk } => {
                    let start = *chunk;

                    self.signatures(start, budget)
                }
                Phase::Create => self.create(engine, budget),
                Phase::Simulate if simulate => return self.simulate(engine, budget),
                Phase::Simulate => return None,
            };

            match next {
                Ok(Some(phase)) => self.phase = phase,
                Ok(None) => return None,
                Err(verdict) => return Some(verdict),
            }
        }
    }

    /// Hashes document `kind` within the budget (the whole check sequence once all three hold): the next phase,
    /// `None` when the budget ran out (`hasher` then holds the progress), or the failure.
    fn documents(
        &self,
        kind: usize,
        hasher: &mut Option<ResumableSha256>,
        budget: &mut Budget,
    ) -> Result<Option<Phase>, Verdict> {
        let Some(&doc_kind) = DocKind::ALL.get(kind) else {
            // Every document holds: the header, the shape and the start of the integrity checks.
            setup_checks(&self.replay)
                .and_then(|()| shape_checks(&self.replay))
                .map_err(|reason| invalid(0, reason))?;
            return Ok(Some(Phase::Signatures { chunk: 0 }));
        };
        if hasher.is_none() {
            named_check(&self.manifest, &self.replay, doc_kind)
                .map_err(|reason| invalid(0, reason))?;
        }
        let hasher = hasher.get_or_insert_with(ResumableSha256::new);
        let bytes = self.docs.bytes(doc_kind);
        let done = usize::try_from(hasher.length()).unwrap_or(usize::MAX);
        let rest = bytes.get(done..).unwrap_or(&[]);

        if !rest.is_empty() {
            let units = rest.len().div_ceil(DOCUMENT_BYTES_PER_UNIT);
            let affordable = usize::try_from(budget.left).unwrap_or(usize::MAX);
            let take = if units <= affordable {
                units
            } else if budget.spent == 0 {
                affordable.max(1)
            } else {
                affordable
            };

            if take == 0 {
                return Ok(None);
            }
            let slice = rest
                .get(..take.saturating_mul(DOCUMENT_BYTES_PER_UNIT).min(rest.len()))
                .unwrap_or(rest);
            let cost = u32::try_from(take).unwrap_or(u32::MAX);

            hasher.feed(slice);
            budget.left = budget.left.saturating_sub(cost);
            budget.spent = budget.spent.saturating_add(cost);
            if slice.len() < rest.len() {
                return Ok(None);
            }
        }
        if hex(&hasher.digest()) != self.manifest.entry(doc_kind).sha256 {
            return Err(invalid(0, Reason::CorruptDocument(doc_kind)));
        }
        Ok(Some(Phase::Documents {
            kind: kind + 1,
            hasher: None,
        }))
    }

    /// Checks the signatures of the checkpoints from `chunk` on within the budget (the commit-reveal, keys and match
    /// id first): the next phase, `None` when the budget ran out (the phase then holds the next checkpoint), or the
    /// failure.
    fn signatures(&mut self, chunk: usize, budget: &mut Budget) -> Result<Option<Phase>, Verdict> {
        if chunk == 0 && self.match_id.is_none() {
            self.match_id = integrity_head(&self.replay)?;
        }
        let Some(match_id) = self.match_id else {
            return Ok(Some(Phase::Create));
        };

        if chunk == 0 {
            // Recovery (T-555): the absences, their evidence, the epoch keys and the receipts' presence; cheap, before
            // any signature is verified.
            recovery::check(&self.replay, &match_id, self.evidence.as_ref())?;
        }
        let mut next = chunk;

        while let Some(checkpoint) = self.replay.chunks.get(next) {
            if !budget.afford(SIGNATURE_UNITS) {
                self.phase = Phase::Signatures { chunk: next };
                return Ok(None);
            }
            chunk_signatures(&self.replay, &match_id, checkpoint)?;
            next += 1;
        }
        Ok(Some(Phase::Create))
    }

    /// Creates the match when the budget affords it (the costliest single piece of work: on a small budget it gets a
    /// step of its own): the next phase, `None` when it waits for the next step, or the failure.
    fn create<E: Engine>(
        &mut self,
        engine: &mut E,
        budget: &mut Budget,
    ) -> Result<Option<Phase>, Verdict> {
        if !budget.afford(create_units(&self.docs.content)) {
            return Ok(None);
        }
        engine
            .create(&self.docs.view(), self.replay.setup.as_bytes())
            .map_err(|code| invalid(0, Reason::StartRefused(code)))?;
        if engine.tick_ms() != self.replay.tick_ms {
            return Err(invalid(0, Reason::HeaderMismatch("tickMs")));
        }
        // The match owns what it needs once created.
        self.docs = HeldDocuments::default();
        Ok(Some(Phase::Simulate))
    }

    /// Re-simulates the ticks the budget affords: `None` while ticks remain, else the verdict.
    fn simulate<E: Engine>(&mut self, engine: &mut E, budget: &mut Budget) -> Option<Verdict> {
        let before = self.progress.tick;
        let cost = |ticks: u32| {
            ticks.saturating_mul(TICK_UNITS).saturating_add(
                recovery::receipts_within(&self.replay, before, ticks)
                    .saturating_mul(RECEIPT_UNITS),
            )
        };
        let ticks = if budget.left == 0 && budget.spent == 0 {
            1
        } else {
            // A tick that ends an epoch also verifies its receipt: fewer ticks fit then.
            let mut ticks = budget.left / TICK_UNITS;

            while ticks > 0 && cost(ticks) > budget.left {
                let over = cost(ticks) - budget.left;

                ticks = ticks.saturating_sub(over.div_ceil(TICK_UNITS).max(1));
            }
            // A step always does its first piece of work, even one tick that costs more than the budget.
            if ticks == 0 && budget.spent == 0 {
                1
            } else {
                ticks
            }
        };

        if ticks == 0 {
            return None;
        }
        let done = self
            .progress
            .advance(engine, &self.replay, ticks, self.match_id.as_ref());
        let stepped = cost(self.progress.tick - before);

        budget.left = budget.left.saturating_sub(stepped);
        budget.spent = budget.spent.saturating_add(stepped.max(1));
        match done {
            Ok(false) => None,
            Ok(true) => {
                let outcome = outcome(engine, &self.replay);

                Some(if self.ranked && !outcome.signed {
                    invalid(0, Reason::Unsigned)
                } else {
                    Verdict::Valid(outcome)
                })
            }
            Err(verdict) => Some(verdict),
        }
    }

    /// Units the last [`Self::step`] spent.
    #[must_use]
    pub const fn spent(&self) -> u32 {
        self.spent
    }

    /// Whether the match is created and the next step re-simulates.
    #[must_use]
    pub const fn simulating(&self) -> bool {
        matches!(self.phase, Phase::Simulate)
    }

    /// The last tick simulated.
    #[must_use]
    pub const fn tick(&self) -> u32 {
        self.progress.tick
    }

    /// The replay's last tick.
    #[must_use]
    pub const fn end_tick(&self) -> u32 {
        self.replay.end_tick
    }
}

/// Re-simulates `replay_bytes` on `engine` over the derived documents and returns the verdict.
pub fn validate<E: Engine>(
    engine: &mut E,
    manifest: &Manifest,
    docs: &Documents<'_>,
    replay_bytes: &[u8],
) -> Verdict {
    validate_with_releases(engine, manifest, docs, replay_bytes, &[], None)
}

/// Validates with held release documents and the release selected for this engine.
// spec: docs/specs/release/versions.md#carrying-the-versions
pub fn validate_with_releases<E: Engine>(
    engine: &mut E,
    manifest: &Manifest,
    docs: &Documents<'_>,
    replay_bytes: &[u8],
    releases: &[Release],
    selected: Option<&Release>,
) -> Verdict {
    run_to_end(
        engine,
        manifest,
        docs,
        replay_bytes,
        releases,
        selected,
        false,
        None,
    )
}

/// [`Validation::open_with_evidence`] and steps without a budget to the verdict.
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments of `Validation::open_with_evidence`, which it forwards"
)]
fn run_to_end<E: Engine>(
    engine: &mut E,
    manifest: &Manifest,
    docs: &Documents<'_>,
    replay_bytes: &[u8],
    releases: &[Release],
    selected: Option<&Release>,
    ranked: bool,
    evidence: Option<&Evidence>,
) -> Verdict {
    let mut validation = match Validation::open_with_evidence(
        engine,
        manifest.clone(),
        HeldDocuments::copy(docs),
        replay_bytes,
        releases,
        selected,
        ranked,
        evidence.cloned(),
    ) {
        Ok(validation) => validation,
        Err(verdict) => return verdict,
    };

    loop {
        if let Some(verdict) = validation.step(engine, u32::MAX) {
            return verdict;
        }
    }
}

/// The engine's outcome with what the signed header adds: whether the replay is signed (it passed
/// [`integrity_head`] and [`chunk_signatures`]), and each seat's account and committed level (ADR 0062, Decision 2).
fn outcome<E: Engine>(engine: &mut E, replay: &Replay) -> crate::verdict::Outcome {
    let mut outcome = engine.outcome(replay.end_tick);

    outcome.signed = !replay.seats.is_empty();
    for facts in &mut outcome.seats {
        let seat = replay
            .clients
            .iter()
            .position(|client| *client == facts.client)
            .and_then(|index| replay.seats.get(index));

        if let Some(seat) = seat {
            facts.account.clone_from(&seat.account);
            facts.level = seat.level;
        }
    }
    outcome
}

/// [`validate_with_releases`] for a ranked match: a replay that is valid but unsigned is refused with
/// [`Reason::Unsigned`], because only a player may author that player's inputs (INV-NET-007) and no single party may
/// choose the seed (INV-NET-009).
// INV-NET-007, INV-NET-009, ADR 0062
pub fn validate_ranked<E: Engine>(
    engine: &mut E,
    manifest: &Manifest,
    docs: &Documents<'_>,
    replay_bytes: &[u8],
    releases: &[Release],
    selected: Option<&Release>,
) -> Verdict {
    validate_ranked_with_evidence(
        engine,
        manifest,
        docs,
        replay_bytes,
        releases,
        selected,
        None,
    )
}

/// [`validate_ranked`] with the directory's absence evidence for the match (T-555; contract
/// `docs/research/replay-format.md#ranked-recovery-t-555`): a seat may have been absent, filled with neutral inputs, when the directory
/// attests every absence and the seat signed every input outside them (chunk signatures, or the receipts of its
/// signing epochs). Without evidence it is [`validate_ranked`].
// spec: docs/specs/networking/match-validator.md#absence-and-recovery
// INV-NET-007, INV-NET-009, ADR 0062
pub fn validate_ranked_with_evidence<E: Engine>(
    engine: &mut E,
    manifest: &Manifest,
    docs: &Documents<'_>,
    replay_bytes: &[u8],
    releases: &[Release],
    selected: Option<&Release>,
    evidence: Option<&Evidence>,
) -> Verdict {
    run_to_end(
        engine,
        manifest,
        docs,
        replay_bytes,
        releases,
        selected,
        true,
        evidence,
    )
}

/// Checks a replay's release identity before creating or stepping the engine.
// spec: docs/specs/release/versions.md#carrying-the-versions
fn check_release(
    name: &str,
    build: &str,
    releases: &[Release],
    selected: Option<&Release>,
) -> Result<(), Reason> {
    if name == "dev" {
        return Ok(());
    }
    if !releases.iter().any(|release| release.sim == name) {
        return Err(Reason::UnknownSimRelease(name.to_owned()));
    }
    let selected = selected.ok_or_else(|| Reason::UnknownSimRelease(name.to_owned()))?;
    if selected.sim != name {
        return Err(Reason::SimReleaseMismatch {
            replay: name.to_owned(),
            selected: selected.sim.clone(),
        });
    }
    if selected.build() != Some(build) {
        return Err(Reason::UnknownSimBuild);
    }
    Ok(())
}

#[cfg(test)]
mod release_tests {
    use super::*;

    /// Reads an identity from a release document, not from its path.
    fn release(name: &str, build: &str) -> Release {
        Release::parse(
            format!(r#"{{"sim":"{name}","files":{{"botzin_sim.wasm":{{"sha256":"{build}"}}}}}}"#)
                .as_bytes(),
        )
        .unwrap()
    }

    #[test]
    /// Known, mismatched and unknown release names are distinct, with exact equality.
    // spec: docs/specs/release/versions.md#carrying-the-versions
    fn release_identity_is_exact() {
        let held = [
            release("2026-11-17-1.0.0", "same"),
            release("2026-11-17-2.0.0", "same"),
        ];
        assert_eq!(
            check_release(&held[0].sim, "same", &held, Some(&held[0])),
            Ok(())
        );
        assert_eq!(
            check_release(&held[0].sim, "same", &held, Some(&held[1])),
            Err(Reason::SimReleaseMismatch {
                replay: held[0].sim.clone(),
                selected: held[1].sim.clone()
            })
        );
        assert_eq!(
            check_release("2026-11-17-1.0.0 ", "same", &held, Some(&held[0])),
            Err(Reason::UnknownSimRelease("2026-11-17-1.0.0 ".into()))
        );
        assert_eq!(
            check_release(&held[0].sim, "wrong", &held, Some(&held[0])),
            Err(Reason::UnknownSimBuild)
        );
        assert_eq!(check_release("dev", "anything", &[], None), Ok(()));
        // A name that is a proper prefix of a held name is neither held nor selected.
        let long = [release("2026-11-17-22.4.59", "same")];
        assert_eq!(
            check_release("2026-11-17-22.4.5", "same", &long, Some(&long[0])),
            Err(Reason::UnknownSimRelease("2026-11-17-22.4.5".into()))
        );
        let both = [
            release("2026-11-17-22.4.5", "same"),
            release("2026-11-17-22.4.59", "same"),
        ];
        assert_eq!(
            check_release("2026-11-17-22.4.5", "same", &both, Some(&both[1])),
            Err(Reason::SimReleaseMismatch {
                replay: "2026-11-17-22.4.5".into(),
                selected: "2026-11-17-22.4.59".into()
            })
        );
    }
    /// An engine that counts every call which could run the match.
    struct Counter {
        /// Number of calls.
        calls: u32,
        /// The engine build.
        build: String,
    }
    impl Engine for Counter {
        fn build_id(&self) -> &str {
            &self.build
        }
        fn create(&mut self, _: &Documents<'_>, _: &[u8]) -> Result<(), u32> {
            self.calls += 1;
            Ok(())
        }
        fn tick_ms(&mut self) -> u32 {
            32
        }
        fn step(&mut self, _: u32, _: &[ClientInput; 2]) -> Result<(), u32> {
            self.calls += 1;
            Ok(())
        }
        fn leave(&mut self, _: u8) -> Result<(), u32> {
            self.calls += 1;
            Ok(())
        }
        fn state_hash(&mut self) -> u64 {
            self.calls += 1;
            123
        }
        fn outcome(&mut self, ticks: u32) -> crate::verdict::Outcome {
            crate::verdict::Outcome {
                ticks,
                final_hash: 123,
                winner_team: None,
                scores: vec![],
                ..crate::verdict::Outcome::default()
            }
        }
    }

    /// A single recorded tick with matching documents for the validator startup checks.
    fn one_tick_replay(setup: &str) -> (Manifest, Documents<'static>, Vec<u8>) {
        use crate::docs::{Entry, sha256_hex};
        use botzin_sim::net::replay::{
            Recorder, ReplayHeader, ReplayLimits, ReplayVersions, neutral,
        };
        let doc = b"x";
        let entry = Entry {
            source_sha256: sha256_hex(doc),
            sha256: sha256_hex(doc),
        };
        let manifest = Manifest::new(entry.clone(), entry.clone(), entry.clone());
        let docs = Documents {
            content: doc,
            terrain: doc,
            shapes: doc,
        };
        let header = ReplayHeader {
            sim_build: "same".into(),
            content_sha256: entry.sha256.clone(),
            terrain_sha256: entry.sha256.clone(),
            shapes_sha256: entry.sha256,
            versions: ReplayVersions {
                sim_release: "2026-11-17-1.0.0".into(),
                client: "dev".into(),
                assets: "dev".into(),
            },
            setup: setup.into(),
            seed: [2, 3],
            tick_ms: 32,
            seats: Vec::new(),
        };
        let mut recorder = Recorder::new(
            header,
            [0, 1],
            ReplayLimits {
                max_ticks: 1,
                max_runs: 2,
            },
        );
        recorder.record(1, 123, &[neutral(0), neutral(1)]);
        let replay = recorder.export(1, "end").unwrap();
        (manifest, docs, replay)
    }

    #[test]
    /// Unknown and mismatched releases cannot create, step or hash; matching releases replay the same tick.
    // spec: docs/specs/release/versions.md#carrying-the-versions
    fn release_gate_precedes_simulation() {
        let (manifest, docs, replay) =
            one_tick_replay(r#"{"seed":[2,3],"clients":[{"id":0},{"id":1}]}"#);
        let held = [
            release("2026-11-17-1.0.0", "same"),
            release("2026-11-17-2.0.0", "same"),
        ];
        let mut engine = Counter {
            calls: 0,
            build: "same".into(),
        };
        let verdict = validate_with_releases(
            &mut engine,
            &manifest,
            &docs,
            &replay,
            &held,
            Some(&held[1]),
        );
        assert_eq!(
            verdict,
            Verdict::Invalid {
                tick: 0,
                reason: Reason::SimReleaseMismatch {
                    replay: held[0].sim.clone(),
                    selected: held[1].sim.clone()
                }
            }
        );
        assert_eq!(engine.calls, 0);
        let verdict = validate_with_releases(&mut engine, &manifest, &docs, &replay, &[], None);
        assert_eq!(
            verdict,
            Verdict::Invalid {
                tick: 0,
                reason: Reason::UnknownSimRelease(held[0].sim.clone())
            }
        );
        assert_eq!(engine.calls, 0);
        let verdict = validate_with_releases(
            &mut engine,
            &manifest,
            &docs,
            &replay,
            &held[1..],
            Some(&held[1]),
        );
        assert_eq!(
            verdict,
            Verdict::Invalid {
                tick: 0,
                reason: Reason::UnknownSimRelease(held[0].sim.clone())
            }
        );
        assert_eq!(engine.calls, 0);
        let verdict = validate_with_releases(
            &mut engine,
            &manifest,
            &docs,
            &replay,
            &held,
            Some(&held[0]),
        );
        assert!(matches!(
            verdict,
            Verdict::Valid(crate::verdict::Outcome {
                ticks: 1,
                final_hash: 123,
                ..
            })
        ));
        assert_eq!(engine.calls, 3);
    }

    #[test]
    /// A replay whose setup is a sandbox match (`"type": "sandbox"`, debug commands allowed) is refused before the sim
    /// starts; the same setup without the type passes the header checks.
    fn sandbox_setups_are_refused_before_the_sim() {
        let held = [release("2026-11-17-1.0.0", "same")];
        let mut engine = Counter {
            calls: 0,
            build: "same".into(),
        };
        for (value, reason) in [
            (r#""normal","scenario":{}"#, "scenario override"),
            (r#""sandbox""#, "sandbox setup"),
            (r#""ranked""#, "setup is not a match setup"),
            ("null", "setup is not a match setup"),
            ("true", "setup is not a match setup"),
        ] {
            let setup =
                format!(r#"{{"type":{value},"seed":[2,3],"clients":[{{"id":0}},{{"id":1}}]}}"#);
            let (manifest, docs, replay) = one_tick_replay(&setup);
            let verdict = validate_with_releases(
                &mut engine,
                &manifest,
                &docs,
                &replay,
                &held,
                Some(&held[0]),
            );
            assert_eq!(verdict, invalid(0, Reason::HeaderMismatch(reason)));
            assert_eq!(engine.calls, 0);
        }
    }
}
