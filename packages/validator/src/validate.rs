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
//! the stack, and a checkpoint finalises a clone of each context on the stack.

use botzin_game_schema::input::ClientInput;
use botzin_sim::net::delay::{D_MAX, WINDOW};
use botzin_sim::net::integrity::{
    SeedError, check_seed, chunk_message, key_is_valid, start_digest, verify,
};
use botzin_sim::net::replay::{CHUNK_TICKS, digest_input, neutral};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::docs::{Documents, Manifest, sha256_hex};
use crate::engine::Engine;
use crate::releases::Release;
use crate::replay::{Replay, Run, Signatures, decode_replay};
use crate::verdict::{DocKind, Reason, Verdict};

/// The seed and the client ids of a setup document, the only fields the header must agree with.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetupFacts {
    /// The match seed.
    seed: [u32; 2],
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
pub const DEPARTURE_GRACE: u32 = WINDOW + D_MAX as u32 + CHUNK_TICKS;

/// A verdict that fails at `tick`.
const fn invalid(tick: u32, reason: Reason) -> Verdict {
    Verdict::Invalid { tick, reason }
}

/// The checks that need no simulation; the first failure.
fn pre_checks<E: Engine>(
    engine: &E,
    manifest: &Manifest,
    docs: &Documents<'_>,
    replay: &Replay,
) -> Result<(), Reason> {
    if replay.capped {
        return Err(Reason::Capped);
    }
    if replay.seats.is_empty()
        && (replay.signatures != Signatures::Absent
            || replay.chunks.iter().any(|chunk| chunk.signed))
    {
        return Err(Reason::SignaturesUnverifiable);
    }
    if replay.sim_build != engine.build_id() {
        return Err(Reason::UnknownSimBuild);
    }
    for kind in DocKind::ALL {
        let named = match kind {
            DocKind::Content => &replay.content,
            DocKind::Terrain => &replay.terrain,
            DocKind::Shapes => &replay.shapes,
        };
        let entry = manifest.entry(kind);

        if *named != entry.source_sha256 {
            return Err(Reason::UnknownDocument(kind));
        }
        if sha256_hex(docs.bytes(kind)) != entry.sha256 {
            return Err(Reason::CorruptDocument(kind));
        }
    }
    let setup: SetupFacts = serde_json::from_str(&replay.setup)
        .map_err(|_| Reason::HeaderMismatch("setup is not a match setup"))?;

    if setup.session_type != botzin_sim::ffi::SessionType::Normal {
        return Err(Reason::HeaderMismatch("sandbox setup"));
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
    Ok(())
}

/// Whether `client`'s signature of the checkpoint at `tick` may be missing: it left at `last` and the checkpoint is
/// within [`DEPARTURE_GRACE`] of it or after it (T-528).
fn departed_by(replay: &Replay, client: u8, tick: u32) -> bool {
    replay
        .departures
        .iter()
        .any(|(id, last)| *id == client && tick > last.saturating_sub(DEPARTURE_GRACE))
}

/// A signed replay's commit-reveal, keys, match id and chunk signatures (INV-NET-007, INV-NET-009): the first
/// failure and its tick (0 before the first checkpoint, else the checkpoint's). An unsigned replay passes; whether
/// it may count is the caller's ([`validate_ranked`]).
// INV-NET-007, INV-NET-009, ADR 0020
fn integrity_checks(replay: &Replay) -> Result<(), Verdict> {
    let seats = &replay.seats;

    if seats.is_empty() {
        return Ok(());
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
        Signatures::Ed25519 { match_id: named } if named == match_id => {}
        Signatures::Ed25519 { .. } => return Err(invalid(0, Reason::HeaderMismatch("match id"))),
        Signatures::Absent | Signatures::Unreadable => {
            return Err(invalid(0, Reason::Malformed("signatures")));
        }
    }
    for chunk in &replay.chunks {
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
            let message = chunk_message(&match_id, chunk.tick, *client, digest, chunk.hash);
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
                            &chunk_message(
                                &match_id,
                                chunk.tick,
                                **signer,
                                signer_digest,
                                chunk.hash,
                            ),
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
    /// The running digest over every input so far.
    digest: Sha256,
}

impl Cursor {
    /// A cursor before tick 1: the client is neutral.
    fn new(client_id: u8) -> Self {
        Self {
            next: 0,
            current: neutral(client_id),
            digest: Sha256::new(),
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
    fn new(replay: &Replay) -> Self {
        let [first, second] = replay.clients;

        Self {
            cursors: [Cursor::new(first), Cursor::new(second)],
            chunk: 0,
            tick: 0,
        }
    }

    /// Steps `engine` through at most `budget` ticks of `replay`, comparing every checkpoint on the way: `Ok(true)`
    /// once the last tick reproduced, `Ok(false)` when ticks remain, else the failing verdict. Allocates nothing.
    fn advance<E: Engine>(
        &mut self,
        engine: &mut E,
        replay: &Replay,
        budget: u32,
    ) -> Result<bool, Verdict> {
        let last = self.tick.saturating_add(budget).min(replay.end_tick);

        while self.tick < last {
            let tick = self.tick + 1;
            let [first, second] = &mut self.cursors;

            first.advance(&replay.runs[0], tick);
            second.advance(&replay.runs[1], tick);
            self.tick = tick;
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
            let digests: [[u8; 32]; 2] = [
                first.digest.clone().finalize().into(),
                second.digest.clone().finalize().into(),
            ];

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
}

/// Replays `replay`'s inputs on `engine` (already created from the replay's setup) and compares every checkpoint:
/// `Ok` when all reproduce, else the failing verdict. This is the loop that allocates nothing on the validator's side.
///
/// # Errors
///
/// The invalid [`Verdict`] of the first tick that fails.
pub fn resimulate<E: Engine>(engine: &mut E, replay: &Replay) -> Result<(), Verdict> {
    Progress::new(replay)
        .advance(engine, replay, u32::MAX)
        .map(|_| ())
}

/// A re-simulation run in steps (T-528): [`Validation::begin`] makes every check that needs no simulation and
/// starts the engine, then each [`Validation::step`] simulates at most a given number of ticks, so a host with a
/// small CPU budget per call (a Durable Object alarm) can spread one match over many calls. The engine stays with
/// the caller between steps. Stepping a replay to its end in any step sizes gives exactly the verdict
/// [`validate_with_releases`] (or [`validate_ranked`]) gives in one call; that function is this type stepped once.
// ADR 0020, ADR 0062
pub struct Validation {
    /// The decoded replay.
    replay: Replay,
    /// Where the re-simulation stands.
    progress: Progress,
    /// A ranked validation refuses a valid but unsigned replay ([`Reason::Unsigned`]).
    ranked: bool,
    /// The invalid verdict, once a tick failed.
    failed: Option<Verdict>,
}

impl core::fmt::Debug for Validation {
    /// The ticks done and to do.
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        out.debug_struct("Validation")
            .field("tick", &self.progress.tick)
            .field("end_tick", &self.replay.end_tick)
            .field("ranked", &self.ranked)
            .finish_non_exhaustive()
    }
}

impl Validation {
    /// Decodes `replay_bytes`, makes every check that needs no simulation (release, build, documents, header,
    /// shape, signatures and seed) and creates the match on `engine`.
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
        let replay =
            decode_replay(replay_bytes).map_err(|part| invalid(0, Reason::Malformed(part)))?;

        check_release(
            &replay.versions.sim_release,
            engine.build_id(),
            releases,
            selected,
        )
        .map_err(|reason| invalid(0, reason))?;
        pre_checks(engine, manifest, docs, &replay).map_err(|reason| invalid(0, reason))?;
        shape_checks(&replay).map_err(|reason| invalid(0, reason))?;
        integrity_checks(&replay)?;
        engine
            .create(docs, replay.setup.as_bytes())
            .map_err(|code| invalid(0, Reason::StartRefused(code)))?;
        if engine.tick_ms() != replay.tick_ms {
            return Err(invalid(0, Reason::HeaderMismatch("tickMs")));
        }
        Ok(Self {
            progress: Progress::new(&replay),
            replay,
            ranked,
            failed: None,
        })
    }

    /// Simulates at most `budget` more ticks: `None` while ticks remain, else the verdict (from the engine's own final
    /// state when valid). Call it again after a verdict and it returns the same verdict without stepping.
    pub fn step<E: Engine>(&mut self, engine: &mut E, budget: u32) -> Option<Verdict> {
        if let Some(verdict) = &self.failed {
            return Some(verdict.clone());
        }
        match self.progress.advance(engine, &self.replay, budget) {
            Ok(false) => None,
            Ok(true) => {
                let outcome = outcome(engine, &self.replay);

                Some(if self.ranked && !outcome.signed {
                    invalid(0, Reason::Unsigned)
                } else {
                    Verdict::Valid(outcome)
                })
            }
            Err(verdict) => {
                // A failed tick is final: the next call reports it again rather than stepping on.
                self.failed = Some(verdict.clone());
                Some(verdict)
            }
        }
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
    )
}

/// [`Validation::begin`] and one step to the end.
fn run_to_end<E: Engine>(
    engine: &mut E,
    manifest: &Manifest,
    docs: &Documents<'_>,
    replay_bytes: &[u8],
    releases: &[Release],
    selected: Option<&Release>,
    ranked: bool,
) -> Verdict {
    match Validation::begin(
        engine,
        manifest,
        docs,
        replay_bytes,
        releases,
        selected,
        ranked,
    ) {
        Ok(mut validation) => validation
            .step(engine, u32::MAX)
            .unwrap_or_else(|| invalid(0, Reason::Malformed("the re-simulation did not end"))),
        Err(verdict) => verdict,
    }
}

/// The engine's outcome with what the signed header adds: whether the replay is signed (it passed
/// [`integrity_checks`]), and each seat's account and committed level (ADR 0062, Decision 2).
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
    run_to_end(
        engine,
        manifest,
        docs,
        replay_bytes,
        releases,
        selected,
        true,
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
