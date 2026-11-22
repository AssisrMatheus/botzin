//! The re-simulation: checks a replay in the order ADR 0020 (Decision 4) gives, cheapest first, then replays its
//! inputs through an [`Engine`] and compares every checkpoint.
//!
//! 1. The file decodes ([`crate::replay`]); the recording did not hit a cap; it carries no signature this
//!    validator cannot check.
//! 2. The sim build and the three documents it names are the ones this validator holds, and the held documents
//!    are intact ([`Manifest`]).
//! 3. The header agrees with the setup (the seed, the client ids) and with the sim (`tickMs`).
//! 4. The recorded runs and checkpoints are well formed.
//! 5. Tick by tick: apply the recorded inputs, step the sim, extend each client's running digest, and at every
//!    checkpoint compare the digests (client order) and then the state hash. The first difference is the verdict
//!    and the checkpoint's tick: inputs and state are only attested at checkpoints, so a change is found at the
//!    first checkpoint at or after it.
//!
//! The loop allocates nothing: input cursors, the current inputs and the two running SHA-256 contexts live on
//! the stack, and a checkpoint finalises a clone of each context on the stack.

use botzin_game_schema::input::ClientInput;
use botzin_sim::net::replay::{CHUNK_TICKS, digest_input, neutral};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::docs::{Documents, Manifest, sha256_hex};
use crate::engine::Engine;
use crate::releases::Release;
use crate::replay::{Replay, Run, decode_replay};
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
}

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
    if replay.signed || replay.chunks.iter().any(|chunk| chunk.signed) {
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
    let mut ids: Vec<u8> = setup.clients.iter().map(|client| client.id).collect();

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
    Ok(())
}

/// One client's replay cursor: its runs, the next one, and the input in force.
struct Cursor<'a> {
    /// The client's runs.
    runs: &'a [Run],
    /// Index of the next run to apply.
    next: usize,
    /// The input in force.
    current: ClientInput,
    /// The running digest over every input so far.
    digest: Sha256,
}

impl Cursor<'_> {
    /// Applies a run starting at `tick`, if any, and mixes the tick's input into the digest.
    fn advance(&mut self, tick: u32) {
        if let Some(run) = self.runs.get(self.next).filter(|run| run.tick == tick) {
            self.current = run.input;
            self.next += 1;
        }
        digest_input(&mut self.digest, tick, &self.current);
    }
}

/// Replays `replay`'s inputs on `engine` (already created from the replay's setup) and compares every checkpoint:
/// `Ok` when all reproduce, else the failing verdict. This is the loop that allocates nothing on the validator's side.
///
/// # Errors
///
/// The invalid [`Verdict`] of the first tick that fails.
pub fn resimulate<E: Engine>(engine: &mut E, replay: &Replay) -> Result<(), Verdict> {
    let [first_id, second_id] = replay.clients;
    let [first_runs, second_runs] = &replay.runs;
    let mut first = Cursor {
        runs: first_runs,
        next: 0,
        current: neutral(first_id),
        digest: Sha256::new(),
    };
    let mut second = Cursor {
        runs: second_runs,
        next: 0,
        current: neutral(second_id),
        digest: Sha256::new(),
    };
    let mut chunks = replay.chunks.iter();

    for tick in 1..=replay.end_tick {
        first.advance(tick);
        second.advance(tick);
        if let Err(code) = engine.step(tick, &[first.current, second.current]) {
            return Err(invalid(tick, Reason::TickRefused(code)));
        }
        if !tick.is_multiple_of(CHUNK_TICKS) && tick != replay.end_tick {
            continue;
        }
        let Some(chunk) = chunks.next() else {
            return Err(invalid(
                tick,
                Reason::Malformed("checkpoints are not one per chunk"),
            ));
        };
        let digests: [[u8; 32]; 2] = [
            first.digest.clone().finalize().into(),
            second.digest.clone().finalize().into(),
        ];

        for ((recorded, computed), client) in chunk.digests.iter().zip(&digests).zip(replay.clients)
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
    Ok(())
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
    let replay = match decode_replay(replay_bytes) {
        Ok(replay) => replay,
        Err(part) => return invalid(0, Reason::Malformed(part)),
    };

    if let Err(reason) = check_release(
        &replay.versions.sim_release,
        engine.build_id(),
        releases,
        selected,
    ) {
        return invalid(0, reason);
    }
    if let Err(reason) = pre_checks(engine, manifest, docs, &replay) {
        return invalid(0, reason);
    }
    if let Err(reason) = shape_checks(&replay) {
        return invalid(0, reason);
    }
    if let Err(code) = engine.create(docs, replay.setup.as_bytes()) {
        return invalid(0, Reason::StartRefused(code));
    }
    if engine.tick_ms() != replay.tick_ms {
        return invalid(0, Reason::HeaderMismatch("tickMs"));
    }
    match resimulate(engine, &replay) {
        Ok(()) => Verdict::Valid(engine.outcome(replay.end_tick)),
        Err(verdict) => verdict,
    }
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
