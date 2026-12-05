//! Reads a replay (T-134, `docs/research/replay-format.md`) into plain data, strictly: an unknown or missing key, a
//! wrong type, an out-of-range number or a non-finite float is [`Reason::Malformed`](crate::verdict::Reason).
//!
//! The format is written by `botzin_sim::net::replay::Recorder::export`; the odinlite `MessagePack` layer is
//! `botzin-codec-rs` (INV-NET-001/004), which also caps a message at 1 MiB, the size cap ADR 0020 floats.

use botzin_codec_rs::{Value, decode};
use botzin_game_schema::input::ClientInput;
use botzin_sim::net::integrity::{KEY_BYTES, NONCE_BYTES, SIGNATURE_BYTES};
use botzin_sim::net::replay::{
    FORMAT, RECOVERY_VERSION, ReplayHeader, ReplaySeat, ReplayVersions, SIGNATURE_SCHEME, VERSION,
};
use rmpv::Value as Wire;

/// One input change: the input a client has from `tick` on.
#[derive(Clone, Copy, Debug)]
pub struct Run {
    /// The first tick the input applies to.
    pub tick: u32,
    /// The input.
    pub input: ClientInput,
}

/// One checkpoint.
#[derive(Clone, Copy, Debug)]
pub struct Chunk {
    /// The checkpoint's confirmed tick.
    pub tick: u32,
    /// The state hash after it.
    pub hash: u64,
    /// Each client's running inputs digest, in client order.
    pub digests: [[u8; 32]; 2],
    /// Whether the chunk's signature slot is not empty.
    pub signed: bool,
    /// Each seat's signature of the chunk, in client order (`None` when missing or not 64 bytes).
    pub signatures: [Option<[u8; SIGNATURE_BYTES]>; 2],
}

/// One signing epoch of a seat that was absent (format 5, T-555): its inputs from `start` through `end` are its own,
/// attested by `receipt` under `key`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Segment {
    /// The epoch (0, 1, 2, ...).
    pub epoch: u32,
    /// Its first tick.
    pub start: u32,
    /// Its last tick in the replay.
    pub end: u32,
    /// The key its receipt verifies under.
    pub key: [u8; KEY_BYTES],
    /// The seat's receipt at `end`; `None` when the recorder held none.
    pub receipt: Option<[u8; SIGNATURE_BYTES]>,
}

/// The root `signatures` section.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Signatures {
    /// `nil`: an unsigned replay.
    Absent,
    /// `{ scheme: "ed25519", matchId }`.
    Ed25519 {
        /// The match id the chunk signatures sign.
        match_id: [u8; 32],
    },
    /// Anything else.
    Unreadable,
}

/// A decoded replay.
#[derive(Clone, Debug)]
pub struct Replay {
    /// Hash of the sim build that played the match.
    pub sim_build: String,
    /// `SHA-256` of the content document.
    pub content: String,
    /// `SHA-256` of the terrain document.
    pub terrain: String,
    /// `SHA-256` of the shape blob.
    pub shapes: String,
    /// The sim release, client and assets versions the match ran on (opaque ids; versions.md).
    pub versions: ReplayVersions,
    /// The setup document the match started from.
    pub setup: String,
    /// The seed the header claims.
    pub seed: [u32; 2],
    /// Milliseconds per tick.
    pub tick_ms: u32,
    /// The two client ids, ascending.
    pub clients: [u8; 2],
    /// The last tick of the replay.
    pub end_tick: u32,
    /// Why the replay ends.
    pub reason: String,
    /// Recording stopped at a cap.
    pub capped: bool,
    /// The agreed departures `(client, last tick)` that land inside the replay, as written (T-528): the client played
    /// its real inputs through `last`, and left right after tick `last + 1`.
    pub departures: Vec<(u8, u32)>,
    /// The human seats with their keys and commit-reveal, in client order; empty for an unsigned replay.
    pub seats: Vec<ReplaySeat>,
    /// The root signature section.
    pub signatures: Signatures,
    /// Input runs per client, ascending by tick.
    pub runs: [Vec<Run>; 2],
    /// Checkpoints, ascending by tick.
    pub chunks: Vec<Chunk>,
    /// Per client, the signing epochs of a seat that was absent (format 5, T-555); empty for a seat that never was,
    /// and for every seat of a format 4 replay.
    pub recovery: [Vec<Segment>; 2],
}

impl Replay {
    /// The start record as the recorder held it, for [`botzin_sim::net::integrity::start_digest`].
    #[must_use]
    pub fn header(&self) -> ReplayHeader {
        ReplayHeader {
            sim_build: self.sim_build.clone(),
            content_sha256: self.content.clone(),
            terrain_sha256: self.terrain.clone(),
            shapes_sha256: self.shapes.clone(),
            versions: self.versions.clone(),
            setup: self.setup.clone(),
            seed: self.seed,
            tick_ms: self.tick_ms,
            seats: self.seats.clone(),
        }
    }
}

/// The value of key `name` of an odinlite object that has exactly `names` as keys.
fn fields<'a, const N: usize>(
    value: &'a Value,
    names: [&str; N],
    what: &'static str,
) -> Result<[&'a Value; N], &'static str> {
    let Value::Object(entries) = value else {
        return Err(what);
    };

    if entries.len() != N {
        return Err(what);
    }
    let mut found: [Option<&Value>; N] = [None; N];

    for (key, entry) in entries {
        let Value::Plain(Wire::String(text)) = key else {
            return Err(what);
        };
        let index = names
            .iter()
            .position(|name| Some(*name) == text.as_str())
            .ok_or(what)?;
        let slot = found.get_mut(index).ok_or(what)?;

        if slot.replace(entry).is_some() {
            return Err(what);
        }
    }
    let mut out = [value; N];

    for (target, source) in out.iter_mut().zip(found) {
        *target = source.ok_or(what)?;
    }
    Ok(out)
}

/// A string value.
fn text<'a>(value: &'a Value, what: &'static str) -> Result<&'a str, &'static str> {
    match value {
        Value::Plain(Wire::String(text)) => text.as_str().ok_or(what),
        _ => Err(what),
    }
}

/// An unsigned integer value.
fn uint(value: &Value, what: &'static str) -> Result<u64, &'static str> {
    match value {
        Value::Plain(Wire::Integer(number)) => number.as_u64().ok_or(what),
        _ => Err(what),
    }
}

/// An unsigned integer that fits `T`.
fn small<T: TryFrom<u64>>(value: &Value, what: &'static str) -> Result<T, &'static str> {
    T::try_from(uint(value, what)?).map_err(|_| what)
}

/// A finite `f32` written as a float or as the integer the codec shrinks it to.
fn number(value: &Value, what: &'static str) -> Result<f32, &'static str> {
    let Value::Plain(plain) = value else {
        return Err(what);
    };
    let wide = match plain {
        Wire::F64(number) => *number,
        Wire::F32(number) => f64::from(*number),
        Wire::Integer(integer) => {
            f64::from(i32::try_from(integer.as_i64().ok_or(what)?).map_err(|_| what)?)
        }
        _ => return Err(what),
    };

    #[expect(clippy::cast_possible_truncation, reason = "the runs hold f32 values")]
    let narrow = wide as f32;

    narrow.is_finite().then_some(narrow).ok_or(what)
}

/// The items of an array value.
fn items<'a>(value: &'a Value, what: &'static str) -> Result<&'a [Value], &'static str> {
    match value {
        Value::Array(list) => Ok(list),
        _ => Err(what),
    }
}

/// One input run of client `id`.
fn run(value: &Value, id: u8) -> Result<Run, &'static str> {
    const WHAT: &str = "input run";
    let [tick, x, y, z, yaw, pitch, flags, equip] = items(value, WHAT)? else {
        return Err(WHAT);
    };
    let flags: u8 = small(flags, WHAT)?;

    if flags > 15 {
        return Err(WHAT);
    }
    Ok(Run {
        tick: small(tick, WHAT)?,
        input: ClientInput {
            client_id: id,
            axes: [number(x, WHAT)?, number(y, WHAT)?, number(z, WHAT)?],
            yaw: number(yaw, WHAT)?,
            pitch: number(pitch, WHAT)?,
            fire: flags & 1 != 0,
            jump: flags & 2 != 0,
            first_person: flags & 4 != 0,
            free_look: flags & 8 != 0,
            equip_slot: match equip {
                Value::Plain(Wire::Nil) => None,
                other => Some(small(other, WHAT)?),
            },
        },
    })
}

/// One checkpoint.
fn chunk(value: &Value) -> Result<Chunk, &'static str> {
    const WHAT: &str = "chunk";
    let [tick, hash, digests, signature] = items(value, WHAT)? else {
        return Err(WHAT);
    };
    let [first, second] = items(digests, WHAT)? else {
        return Err(WHAT);
    };
    let digest = |value: &Value| match value {
        Value::ArrayBuffer(bytes) => <[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| WHAT),
        _ => Err(WHAT),
    };

    // A slot that is not two signatures leaves both missing; the validator names the seat whose one is missing.
    let one = |value: &Value| match value {
        Value::ArrayBuffer(bytes) => <[u8; SIGNATURE_BYTES]>::try_from(bytes.as_slice()).ok(),
        _ => None,
    };
    let signatures = match signature {
        Value::Array(list) => match list.as_slice() {
            [first, second] => [one(first), one(second)],
            _ => [None, None],
        },
        _ => [None, None],
    };

    Ok(Chunk {
        tick: small(tick, WHAT)?,
        hash: uint(hash, WHAT)?,
        digests: [digest(first)?, digest(second)?],
        signed: !matches!(signature, Value::Plain(Wire::Nil)),
        signatures,
    })
}

/// `N` bytes of a binary value.
fn bytes<const N: usize>(value: &Value, what: &'static str) -> Result<[u8; N], &'static str> {
    match value {
        Value::ArrayBuffer(bytes) => <[u8; N]>::try_from(bytes.as_slice()).map_err(|_| what),
        _ => Err(what),
    }
}

/// One seat of the start record: key, account (a non-empty id or nil), level 1 to 3, commitment and reveal.
// ADR 0062
fn seat(value: &Value) -> Result<ReplaySeat, &'static str> {
    const WHAT: &str = "seat";
    let [key, account, level, commit, reveal] =
        fields(value, ["key", "account", "level", "commit", "reveal"], WHAT)?;
    let level: u8 = small(level, WHAT)?;

    if !(1..=3).contains(&level) {
        return Err("seat level");
    }
    Ok(ReplaySeat {
        key: bytes::<KEY_BYTES>(key, WHAT)?,
        account: match account {
            Value::Plain(Wire::Nil) => None,
            other => {
                let id = text(other, "seat account")?;

                if id.is_empty() {
                    return Err("seat account");
                }
                Some(id.to_owned())
            }
        },
        level,
        commitment: bytes::<32>(commit, WHAT)?,
        reveal: bytes::<NONCE_BYTES>(reveal, WHAT)?,
    })
}

/// One client's signing epochs: `[epoch, start, end, key, receipt | nil]` each.
fn segments(value: &Value) -> Result<Vec<Segment>, &'static str> {
    const WHAT: &str = "recovery segment";

    items(value, "recovery")?
        .iter()
        .map(|entry| {
            let [epoch, start, end, key, receipt] = items(entry, WHAT)? else {
                return Err(WHAT);
            };

            Ok(Segment {
                epoch: small(epoch, WHAT)?,
                start: small(start, WHAT)?,
                end: small(end, WHAT)?,
                key: bytes::<KEY_BYTES>(key, WHAT)?,
                receipt: match receipt {
                    Value::Plain(Wire::Nil) => None,
                    other => Some(bytes::<SIGNATURE_BYTES>(other, WHAT)?),
                },
            })
        })
        .collect()
}

/// The root `signatures` section.
fn signatures(value: &Value) -> Signatures {
    if matches!(value, Value::Plain(Wire::Nil)) {
        return Signatures::Absent;
    }
    let Ok([scheme, match_id]) = fields(value, ["scheme", "matchId"], "signatures") else {
        return Signatures::Unreadable;
    };

    match (
        text(scheme, "signatures"),
        bytes::<32>(match_id, "signatures"),
    ) {
        (Ok(SIGNATURE_SCHEME), Ok(match_id)) => Signatures::Ed25519 { match_id },
        _ => Signatures::Unreadable,
    }
}

/// The six root values of format 4, and `recovery` when the root also has it (format 5, T-555).
fn root_fields(root: &Value) -> Result<([&Value; 6], Option<&Value>), &'static str> {
    const NAMES: [&str; 6] = [
        "format",
        "version",
        "header",
        "signatures",
        "inputs",
        "chunks",
    ];

    if let Ok(found) = fields(root, NAMES, "root") {
        return Ok((found, None));
    }
    let [
        format,
        version,
        header,
        signatures,
        inputs,
        chunks,
        recovery,
    ] = fields(
        root,
        [
            "format",
            "version",
            "header",
            "signatures",
            "inputs",
            "chunks",
            "recovery",
        ],
        "root",
    )?;

    Ok((
        [format, version, header, signatures, inputs, chunks],
        Some(recovery),
    ))
}

/// The per-client recovery lists of a replay of format `version`: empty for format 4; format 5 must carry them and
/// name at least one absence. A replay of another version is refused by name, never read with defaults for the fields
/// it lacks.
// spec: docs/specs/release/versions.md#carrying-the-versions
fn recovery_lists(
    version: u64,
    recovery: Option<&Value>,
) -> Result<[Vec<Segment>; 2], &'static str> {
    if version != u64::from(VERSION) && version != u64::from(RECOVERY_VERSION) {
        return Err(
            "replay version is not the current one: old replays carry no versions and are refused",
        );
    }
    if (version == u64::from(RECOVERY_VERSION)) != recovery.is_some() {
        return Err("recovery: only a format 5 replay carries it, and it must");
    }
    let Some(value) = recovery else {
        return Ok([Vec::new(), Vec::new()]);
    };
    let [first, second] = items(value, "recovery")? else {
        return Err("recovery: one list per client");
    };
    let lists = [segments(first)?, segments(second)?];

    if lists.iter().all(Vec::is_empty) {
        return Err("recovery: a format 5 replay names an absence");
    }
    Ok(lists)
}

/// Decodes a replay.
///
/// # Errors
///
/// The part of the file that is not a replay of this format and version.
pub fn decode_replay(bytes: &[u8]) -> Result<Replay, &'static str> {
    let root = decode(bytes).map_err(|_| "MessagePack")?;
    let ([format, version, header, signatures_value, inputs, chunks], recovery) =
        root_fields(&root)?;

    if text(format, "format")? != FORMAT {
        return Err("format");
    }
    let recovery = recovery_lists(uint(version, "version")?, recovery)?;
    let [build, versions, start, end] =
        fields(header, ["build", "versions", "start", "end"], "header")?;
    let [version_sim, version_client, version_assets] =
        fields(versions, ["sim", "client", "assets"], "versions")?;
    let versions = ReplayVersions {
        sim_release: text(version_sim, "sim version")?.to_owned(),
        client: text(version_client, "client version")?.to_owned(),
        assets: text(version_assets, "assets version")?.to_owned(),
    };

    if !versions.complete() {
        return Err("versions: a replay must name its sim, client and assets");
    }
    let [sim, content, terrain, shapes] =
        fields(build, ["sim", "content", "terrain", "shapes"], "build")?;
    let [setup, seed, tick_ms, clients, seats] = fields(
        start,
        ["setup", "seed", "tickMs", "clients", "seats"],
        "start",
    )?;
    let seats = items(seats, "seats")?
        .iter()
        .map(seat)
        .collect::<Result<Vec<_>, _>>()?;

    if !seats.is_empty() && seats.len() != 2 {
        return Err("seats: one per client");
    }
    let [end_tick, reason, capped, departures] =
        fields(end, ["tick", "reason", "capped", "departures"], "end")?;
    let departures = items(departures, "departures")?
        .iter()
        .map(|entry| match items(entry, "departure")? {
            [client, last] => Ok((small(client, "departure")?, small(last, "departure")?)),
            _ => Err("departure"),
        })
        .collect::<Result<Vec<(u8, u32)>, _>>()?;
    let [seed_a, seed_b] = items(seed, "seed")? else {
        return Err("seed");
    };
    let [first, second] = items(clients, "clients")? else {
        return Err("clients");
    };
    let ids: [u8; 2] = [small(first, "clients")?, small(second, "clients")?];
    let [runs_a, runs_b] = items(inputs, "inputs")? else {
        return Err("inputs");
    };
    let runs_of = |value: &Value, id: u8| {
        items(value, "inputs")?
            .iter()
            .map(|item| run(item, id))
            .collect::<Result<Vec<_>, _>>()
    };

    Ok(Replay {
        sim_build: text(sim, "sim build")?.to_owned(),
        content: text(content, "content hash")?.to_owned(),
        terrain: text(terrain, "terrain hash")?.to_owned(),
        shapes: text(shapes, "shapes hash")?.to_owned(),
        versions,
        setup: text(setup, "setup")?.to_owned(),
        seed: [small(seed_a, "seed")?, small(seed_b, "seed")?],
        tick_ms: small(tick_ms, "tickMs")?,
        clients: ids,
        end_tick: small(end_tick, "end tick")?,
        reason: text(reason, "end reason")?.to_owned(),
        capped: match capped {
            Value::Plain(Wire::Boolean(flag)) => *flag,
            _ => return Err("capped"),
        },
        departures,
        seats,
        signatures: signatures(signatures_value),
        runs: [runs_of(runs_a, ids[0])?, runs_of(runs_b, ids[1])?],
        chunks: items(chunks, "chunks")?
            .iter()
            .map(chunk)
            .collect::<Result<Vec<_>, _>>()?,
        recovery,
    })
}
