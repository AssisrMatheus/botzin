//! The tamper set of ADR 0020, Decision 7 row C, built from a replay: each case is a replay (and, for a changed
//! document, a corrupted copy of one derived document) with the exact verdict code and tick the validator must
//! return.
//!
//! The tick of a change is the first checkpoint at or after it: inputs and state are only attested every
//! [`CHUNK_TICKS`] ticks.

use botzin_codec_rs::{Value, decode, encode};
use botzin_sim::net::replay::{CHUNK_TICKS, digest_input, neutral};
use botzin_validator::replay::decode_replay;
use botzin_validator::verdict::{DocKind, Reason};
use rmpv::Value as Wire;
use sha2::{Digest, Sha256};

/// One document byte to change before validating.
#[derive(Clone, Copy, Debug)]
pub struct Corruption {
    /// Which derived document.
    pub doc: DocKind,
    /// The byte offset (taken modulo the document's length).
    pub offset: usize,
}

/// A tampered replay and what the validator must say about it.
#[derive(Debug)]
pub struct Case {
    /// A short stable name.
    pub name: &'static str,
    /// The replay bytes.
    pub replay: Vec<u8>,
    /// A derived document byte to flip, if the case tampers with a document.
    pub corruption: Option<Corruption>,
    /// The verdict code ([`Reason::code`]).
    pub code: u32,
    /// The tick of the verdict.
    pub tick: u32,
}

/// The value of key `name` of an odinlite object.
fn field<'a>(value: &'a mut Value, name: &str) -> Option<&'a mut Value> {
    let Value::Object(entries) = value else {
        return None;
    };

    entries
        .iter_mut()
        .find(|(key, _)| matches!(key, Value::Plain(Wire::String(text)) if text.as_str() == Some(name)))
        .map(|(_, entry)| entry)
}

/// Follows `path` of object keys.
fn walk<'a>(mut value: &'a mut Value, path: &[&str]) -> Option<&'a mut Value> {
    for name in path {
        value = field(value, name)?;
    }
    Some(value)
}

/// The items of an array value.
fn items(value: &mut Value) -> Option<&mut Vec<Value>> {
    match value {
        Value::Array(list) => Some(list),
        _ => None,
    }
}

/// Decodes `replay`, applies `edit`, and encodes it again.
fn edit(replay: &[u8], edit: impl FnOnce(&mut Value) -> Option<()>) -> Option<Vec<u8>> {
    let mut root = decode(replay).ok()?;

    edit(&mut root)?;
    encode(&root).ok()
}

/// The first checkpoint tick at or after `tick`.
const fn checkpoint_at_or_after(tick: u32) -> u32 {
    tick.div_ceil(CHUNK_TICKS) * CHUNK_TICKS
}

/// A float value as the recorder writes it.
fn float(number: f32) -> Value {
    Value::Plain(Wire::F64(f64::from(number)))
}

/// Recomputes every chunk digest of `root` from its (edited) input runs, as a forger who also fixes the digests
/// would.
fn refresh_digests(root: &mut Value, replay: &[u8]) -> Option<()> {
    let original = decode_replay(replay).ok()?;
    let edited = encode(root).ok()?;
    let parsed = decode_replay(&edited).ok()?;
    let mut digests = [Sha256::new(), Sha256::new()];
    let mut current = parsed.clients.map(neutral);
    let mut cursors = [0_usize; 2];
    let chunks = items(walk(root, &["chunks"])?)?;

    for tick in 1..=original.end_tick {
        for index in 0..2 {
            let runs = parsed.runs.get(index)?;
            let cursor = cursors.get_mut(index)?;

            if let Some(run) = runs.get(*cursor).filter(|run| run.tick == tick) {
                *current.get_mut(index)? = run.input;
                *cursor += 1;
            }
            digest_input(digests.get_mut(index)?, tick, current.get(index)?);
        }
        if tick % CHUNK_TICKS == 0 {
            let chunk = items(chunks.get_mut(usize::try_from(tick / CHUNK_TICKS - 1).ok()?)?)?;
            let [first, second] = &digests;

            *chunk.get_mut(2)? = Value::Array(vec![
                Value::ArrayBuffer(first.clone().finalize().to_vec()),
                Value::ArrayBuffer(second.clone().finalize().to_vec()),
            ]);
        }
    }
    Some(())
}

/// Builds the tamper set from a valid `replay`; `None` when the replay is too small to tamper with (no aimed run
/// and fewer than three checkpoints).
#[expect(clippy::too_many_lines, reason = "a table of cases, each a few lines")]
#[must_use]
pub fn tamper_set(replay: &[u8]) -> Option<Vec<Case>> {
    let parsed = decode_replay(replay).ok()?;
    // An input change that matters: the first run that aims (non-zero yaw), by client and index.
    let (client, index, run) = parsed.runs.iter().enumerate().find_map(|(client, runs)| {
        runs.iter()
            .enumerate()
            .find(|(_, run)| run.input.yaw != 0.0)
            .map(|(index, run)| (client, index, *run))
    })?;
    let changed_at = checkpoint_at_or_after(run.tick);
    let chunk_index = parsed.chunks.len() / 2;
    let chunk_tick = parsed.chunks.get(chunk_index)?.tick;
    let nudged = run.input.yaw + 0.05;
    let nudge = |root: &mut Value| -> Option<()> {
        let runs = items(items(walk(root, &["inputs"])?)?.get_mut(client)?)?;
        let slot = items(runs.get_mut(index)?)?;

        *slot.get_mut(4)? = float(nudged);
        Some(())
    };
    let flip_hash = |root: &mut Value| -> Option<()> {
        let chunk = items(items(walk(root, &["chunks"])?)?.get_mut(chunk_index)?)?;
        let Value::Plain(Wire::Integer(hash)) = chunk.get(1)? else {
            return None;
        };

        *chunk.get_mut(1)? = Value::Plain(Wire::from(hash.as_u64()? ^ 1));
        Some(())
    };
    let flip_digest = |root: &mut Value| -> Option<()> {
        let chunk = items(items(walk(root, &["chunks"])?)?.get_mut(chunk_index)?)?;
        let digests = items(chunk.get_mut(2)?)?;
        let Value::ArrayBuffer(bytes) = digests.get_mut(1)? else {
            return None;
        };

        *bytes.get_mut(7)? ^= 0x10;
        Some(())
    };
    let set_header = |path: &'static [&'static str], value: Value| {
        move |root: &mut Value| -> Option<()> {
            *walk(root, path)? = value;
            Some(())
        }
    };
    let text = |value: &str| Value::Plain(Wire::from(value));
    let forged = edit(replay, |root| {
        nudge(root)?;
        refresh_digests(root, replay)
    })?;
    let signed = edit(replay, |root| {
        *walk(root, &["signatures"])? = Value::ArrayBuffer(vec![0; 64]);
        Some(())
    })?;

    // An input added in the tail after the last whole chunk: attested only by the final checkpoint.
    let tail_input = (!parsed.end_tick.is_multiple_of(CHUNK_TICKS)
        && parsed
            .runs
            .first()
            .and_then(|runs| runs.last())
            .is_none_or(|run| run.tick < parsed.end_tick))
    .then(|| {
        let at = parsed.end_tick;

        edit(replay, |root| {
            let runs = items(items(walk(root, &["inputs"])?)?.first_mut()?)?;

            runs.push(Value::Array(vec![
                Value::Plain(Wire::from(u64::from(at))),
                Value::Plain(Wire::from(0_u64)),
                Value::Plain(Wire::from(0_u64)),
                Value::Plain(Wire::from(0_u64)),
                Value::Plain(Wire::from(0_u64)),
                Value::Plain(Wire::from(0_u64)),
                Value::Plain(Wire::from(1_u64)),
                Value::Plain(Wire::Nil),
            ]));
            Some(())
        })
    })
    .flatten();
    let mut cases = vec![
        Case {
            name: "pristine",
            replay: replay.to_vec(),
            corruption: None,
            code: 0,
            tick: parsed.end_tick,
        },
        Case {
            name: "one-input-changed",
            replay: edit(replay, nudge)?,
            corruption: None,
            code: Reason::DigestMismatch { client: 0 }.code(),
            tick: changed_at,
        },
        Case {
            name: "one-input-changed-digests-recomputed",
            replay: forged,
            corruption: None,
            code: Reason::HashMismatch {
                recorded: 0,
                simulated: 0,
            }
            .code(),
            tick: changed_at,
        },
        Case {
            name: "one-hash-flipped",
            replay: edit(replay, flip_hash)?,
            corruption: None,
            code: Reason::HashMismatch {
                recorded: 0,
                simulated: 0,
            }
            .code(),
            tick: chunk_tick,
        },
        Case {
            name: "one-digest-flipped",
            replay: edit(replay, flip_digest)?,
            corruption: None,
            code: Reason::DigestMismatch { client: 0 }.code(),
            tick: chunk_tick,
        },
        Case {
            name: "content-byte-changed",
            replay: replay.to_vec(),
            corruption: Some(Corruption {
                doc: DocKind::Content,
                offset: 1234,
            }),
            code: Reason::CorruptDocument(DocKind::Content).code(),
            tick: 0,
        },
        Case {
            name: "terrain-byte-changed",
            replay: replay.to_vec(),
            corruption: Some(Corruption {
                doc: DocKind::Terrain,
                offset: 4321,
            }),
            code: Reason::CorruptDocument(DocKind::Terrain).code(),
            tick: 0,
        },
        Case {
            name: "shapes-byte-changed",
            replay: replay.to_vec(),
            corruption: Some(Corruption {
                doc: DocKind::Shapes,
                offset: 99,
            }),
            code: Reason::CorruptDocument(DocKind::Shapes).code(),
            tick: 0,
        },
        Case {
            name: "header-terrain-hash-changed",
            replay: edit(
                replay,
                set_header(&["header", "build", "terrain"], text(&"0".repeat(64))),
            )?,
            corruption: None,
            code: Reason::UnknownDocument(DocKind::Terrain).code(),
            tick: 0,
        },
        // spec: docs/specs/release/versions.md#carrying-the-versions
        Case {
            name: "header-sim-release-changed",
            replay: edit(
                replay,
                set_header(&["header", "versions", "sim"], text("2026-11-17-1.0.0")),
            )?,
            corruption: None,
            code: Reason::UnknownSimRelease(String::new()).code(),
            tick: 0,
        },
        Case {
            name: "header-sim-build-changed",
            replay: edit(
                replay,
                set_header(&["header", "build", "sim"], text(&"1".repeat(64))),
            )?,
            corruption: None,
            code: Reason::UnknownSimBuild.code(),
            tick: 0,
        },
        Case {
            name: "header-seed-changed",
            replay: edit(
                replay,
                set_header(
                    &["header", "start", "seed"],
                    Value::Array(vec![
                        Value::Plain(Wire::from(9_u64)),
                        Value::Plain(Wire::from(9_u64)),
                    ]),
                ),
            )?,
            corruption: None,
            code: Reason::HeaderMismatch("seed").code(),
            tick: 0,
        },
        Case {
            name: "signature-present-unverifiable",
            replay: signed,
            corruption: None,
            code: Reason::SignaturesUnverifiable.code(),
            tick: 0,
        },
        // A replay of the previous format carries no versions: refused by its version, never read with defaults.
        // spec: docs/specs/release/versions.md#carrying-the-versions
        Case {
            name: "format-version-old",
            replay: edit(
                replay,
                set_header(&["version"], Value::Plain(Wire::from(1_u64))),
            )?,
            corruption: None,
            code: Reason::Malformed("").code(),
            tick: 0,
        },
        // A header that names no client version cannot be opened with its own client.
        // spec: docs/specs/release/versions.md#carrying-the-versions
        Case {
            name: "header-client-version-blank",
            replay: edit(
                replay,
                set_header(&["header", "versions", "client"], text("")),
            )?,
            corruption: None,
            code: Reason::Malformed("").code(),
            tick: 0,
        },
        Case {
            name: "header-sim-version-blank",
            replay: edit(replay, set_header(&["header", "versions", "sim"], text("")))?,
            corruption: None,
            code: Reason::Malformed("").code(),
            tick: 0,
        },
        Case {
            name: "header-assets-version-blank",
            replay: edit(
                replay,
                set_header(&["header", "versions", "assets"], text("")),
            )?,
            corruption: None,
            code: Reason::Malformed("").code(),
            tick: 0,
        },
        Case {
            name: "truncated",
            replay: replay.get(..replay.len() / 2)?.to_vec(),
            corruption: None,
            code: Reason::Malformed("").code(),
            tick: 0,
        },
    ];

    if let Some(replay) = tail_input {
        cases.push(Case {
            name: "tail-input-added",
            replay,
            corruption: None,
            code: Reason::DigestMismatch { client: 0 }.code(),
            tick: parsed.end_tick,
        });
    }
    Some(cases)
}
