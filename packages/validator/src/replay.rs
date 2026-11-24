//! Reads a replay (T-134, `docs/research/replay-format.md`) into plain data, strictly: an unknown or missing key, a
//! wrong type, an out-of-range number or a non-finite float is [`Reason::Malformed`](crate::verdict::Reason).
//!
//! The format is written by `botzin_sim::net::replay::Recorder::export`; the odinlite `MessagePack` layer is
//! `botzin-codec-rs` (INV-NET-001/004), which also caps a message at 1 MiB, the size cap ADR 0020 floats.

use botzin_codec_rs::{Value, decode};
use botzin_game_schema::input::ClientInput;
use botzin_sim::net::replay::{FORMAT, ReplayVersions, VERSION};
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
    /// Whether the chunk carries a signature (row E; the slot is empty today).
    pub signed: bool,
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
    /// The replay carries a signature section.
    pub signed: bool,
    /// Input runs per client, ascending by tick.
    pub runs: [Vec<Run>; 2],
    /// Checkpoints, ascending by tick.
    pub chunks: Vec<Chunk>,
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

    Ok(Chunk {
        tick: small(tick, WHAT)?,
        hash: uint(hash, WHAT)?,
        digests: [digest(first)?, digest(second)?],
        signed: !matches!(signature, Value::Plain(Wire::Nil)),
    })
}

/// Decodes a replay.
///
/// # Errors
///
/// The part of the file that is not a replay of this format and version.
pub fn decode_replay(bytes: &[u8]) -> Result<Replay, &'static str> {
    let root = decode(bytes).map_err(|_| "MessagePack")?;
    let [format, version, header, signatures, inputs, chunks] = fields(
        &root,
        [
            "format",
            "version",
            "header",
            "signatures",
            "inputs",
            "chunks",
        ],
        "root",
    )?;

    if text(format, "format")? != FORMAT {
        return Err("format");
    }
    // A replay of another version is refused by name, never read with defaults for the fields it lacks.
    // spec: docs/specs/release/versions.md#carrying-the-versions
    if uint(version, "version")? != u64::from(VERSION) {
        return Err(
            "replay version is not the current one: old replays carry no versions and are refused",
        );
    }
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
    let [setup, seed, tick_ms, clients] =
        fields(start, ["setup", "seed", "tickMs", "clients"], "start")?;
    let [end_tick, reason, capped] = fields(end, ["tick", "reason", "capped"], "end")?;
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
        signed: !matches!(signatures, Value::Plain(Wire::Nil)),
        runs: [runs_of(runs_a, ids[0])?, runs_of(runs_b, ids[1])?],
        chunks: items(chunks, "chunks")?
            .iter()
            .map(chunk)
            .collect::<Result<Vec<_>, _>>()?,
    })
}
