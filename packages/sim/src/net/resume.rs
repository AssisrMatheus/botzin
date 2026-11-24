//! The hand-over that lets a match of two to ten clients go on after a page reloaded, a new tab took a seat over, or
//! every peer came back from a durable checkpoint: a peer writes what it knows of the match's inputs, and every other
//! side (or the same peer, after a reload) merges it into its session. Inputs only, never a state copy: equal inputs
//! give equal states (INV-NET-002), and the state hash of the last confirmed tick proves both sides agree.
//!
//! ```text
//! { v: 3, tick, hash, from, runs: [bytes ...], pending: [bytes ...], gone: [[client, tick] ...],
//!   cmds?: [[tick, client, bytes] ...] }
//! ```
//!
//! Every `bytes` is one `TickInputs` of one input, from `botzin-input-codec` (the same encoding as the rollback
//! message's frames, INV-NET-004). `tick` is the author's last confirmed tick and `hash` the state hash after it (0
//! when none is confirmed). `runs` holds the confirmed history as change runs: an input of client `c` at tick `t`
//! holds for every tick of `c` up to its next run, so a long match stays small (most ticks repeat the last input).
//! `pending` holds, for every client, the inputs the author knows past `tick` without a gap (its own stamped ones,
//! and each other client's gap-free ones). `gone` lists the clients that left the match on purpose with their last
//! tick ([`Departure`]): the author's agreed departures, so a peer that was away learns them. A peer's durable
//! checkpoint is the same record with itself as the author.
//!
//! `cmds` exists exactly when the match is a sandbox match (its presence is how the reader tells the kinds apart):
//! every operator command the author knows, confirmed or not, as `(tick, client, DebugCommand)` with the command
//! encoded as the rollback message encodes it ([`super::message::encode_command`]), ascending by tick and in the order
//! each client stamped them. A command travels with its client's input of that tick, as in the rollback message.
//!
//! A [`Departure`] is what a peer that leaves on purpose sends every other seat (and what they forward once):
//!
//! ```text
//! { v: 1, k: "bye", from, tick, inputs: [bytes ...], cmds?: [[tick, bytes] ...] }
//! ```
//!
//! `tick` is the leaver's last stamped tick T: every peer uses its real inputs through T (carried in `inputs`,
//! ascending and gap-free up to T, with its sandbox commands), neutral ones after, and removes it from the match right
//! after tick T + 1 (`respawn::leave_client`).

use botzin_codec_rs::{Value, decode, encode};
use botzin_game_schema::input::{ClientInput, DebugCommand, TickInputs};
use botzin_input_codec::{decode_tick_inputs, encode_tick_inputs};

use super::error::NetError;

use super::message::{array_of, decode_command, encode_command, fields_with, key, uint, uint_of};

/// The payload format this build writes and reads.
const VERSION: u64 = 3;
/// The departure format this build writes and reads.
const DEPARTURE_VERSION: u64 = 1;
/// The most inputs a departure carries: the rollback window and the furthest a stamp runs ahead, with room to spare.
const MAX_DEPARTURE_INPUTS: usize = 1024;

/// What one peer knows of a match's inputs.
#[derive(Clone, Debug, PartialEq)]
pub struct Resume {
    /// The author's last confirmed tick.
    pub tick: u32,
    /// The unsalted state hash after [`Self::tick`]; 0 when no tick is confirmed yet.
    pub hash: u64,
    /// The client that wrote it.
    pub from: u8,
    /// The confirmed inputs as change runs `(first tick, input)`, ascending, one list per client in client order.
    pub runs: Vec<Vec<(u32, ClientInput)>>,
    /// Every client's inputs from `tick + 1` on without a gap, one list per client in client order.
    pub pending: Vec<Vec<ClientInput>>,
    /// The clients that left on purpose, `(client, last tick)`, ascending by client.
    pub gone: Vec<(u8, u32)>,
    /// The operator commands `(tick, client, command)` of a sandbox match, ascending by tick; `None` for a normal
    /// match.
    pub commands: Option<Vec<(u32, u8, DebugCommand)>>,
}

impl Resume {
    /// The input of client column `column` at `tick`, from the runs (`cursor` speeds an ascending walk up).
    pub(super) fn input_at(
        &self,
        column: usize,
        tick: u32,
        cursor: &mut usize,
    ) -> Option<ClientInput> {
        let runs = self.runs.get(column)?;

        while runs.get(*cursor + 1).is_some_and(|(next, _)| *next <= tick) {
            *cursor += 1;
        }
        runs.get(*cursor)
            .filter(|(start, _)| *start <= tick)
            .map(|(_, input)| *input)
    }
}

/// A seat leaving the match on purpose: its inputs through its last stamped tick, and that tick.
#[derive(Clone, Debug, PartialEq)]
pub struct Departure {
    /// The client that leaves.
    pub from: u8,
    /// Its last stamped tick T; it is removed right after tick T + 1.
    pub tick: u32,
    /// Its inputs `(tick, input)` still held, ascending and gap-free, the last at [`Self::tick`].
    pub inputs: Vec<(u32, ClientInput)>,
    /// Its sandbox commands `(tick, command)` of those ticks, ascending; `None` for a normal match.
    pub commands: Option<Vec<(u32, DebugCommand)>>,
}

/// One input as the bytes of a one-input `TickInputs`.
fn input_bytes(tick: u32, input: ClientInput) -> Result<Value, NetError> {
    encode_tick_inputs(&TickInputs {
        tick,
        inputs: vec![input],
    })
    .map(Value::ArrayBuffer)
    .map_err(|_| NetError::Message("resume input does not encode"))
}

/// The tick and input of one-input `TickInputs` bytes.
fn read_input(value: &Value) -> Result<(u32, ClientInput), NetError> {
    let Value::ArrayBuffer(bytes) = value else {
        return Err(NetError::Message("resume input is not bytes"));
    };
    let frame =
        decode_tick_inputs(bytes).map_err(|_| NetError::Message("resume input does not decode"))?;

    match frame.inputs.as_slice() {
        [only] => Ok((frame.tick, *only)),
        _ => Err(NetError::Message("resume input is not one input")),
    }
}

/// Encodes the hand-over.
///
/// # Errors
///
/// [`NetError::Message`] when an input does not encode.
pub fn encode_resume(resume: &Resume) -> Result<Vec<u8>, NetError> {
    let runs = resume
        .runs
        .iter()
        .flatten()
        .map(|(tick, input)| input_bytes(*tick, *input))
        .collect::<Result<Vec<_>, _>>()?;
    let pending = resume
        .pending
        .iter()
        .flat_map(|list| list.iter().zip(resume.tick.saturating_add(1)..))
        .map(|(input, tick)| input_bytes(tick, *input))
        .collect::<Result<Vec<_>, _>>()?;
    let gone = resume
        .gone
        .iter()
        .map(|(client, tick)| Value::Array(vec![uint(u64::from(*client)), uint(u64::from(*tick))]))
        .collect();

    let mut root = vec![
        (key("v"), uint(VERSION)),
        (key("tick"), uint(u64::from(resume.tick))),
        (key("hash"), uint(resume.hash)),
        (key("from"), uint(u64::from(resume.from))),
        (key("runs"), Value::Array(runs)),
        (key("pending"), Value::Array(pending)),
        (key("gone"), Value::Array(gone)),
    ];

    if let Some(commands) = &resume.commands {
        let items = commands
            .iter()
            .map(|(tick, client, command)| {
                Ok(Value::Array(vec![
                    uint(u64::from(*tick)),
                    uint(u64::from(*client)),
                    Value::ArrayBuffer(encode_command(command)?),
                ]))
            })
            .collect::<Result<Vec<_>, NetError>>()?;

        root.push((key("cmds"), Value::Array(items)));
    }

    encode(&Value::Object(root)).map_err(|_| NetError::Message("resume does not encode"))
}

/// The column of `client` in `clients`.
fn column_of(clients: &[u8], client: u8) -> Result<usize, NetError> {
    clients
        .iter()
        .position(|id| *id == client)
        .ok_or(NetError::Message("resume input of an unknown client"))
}

/// Decodes a hand-over for a session of `clients` (its client ids, in client order) that started at tick `base`.
/// `from` must be a client; every run must belong to a client, start no earlier than the first tick and ascend, each
/// client's first run must be the first tick, every client's pending inputs must follow `tick` without a gap, and a
/// departure must name a client once.
///
/// # Errors
///
/// [`NetError::Message`] for anything the format above does not describe.
pub fn decode_resume(bytes: &[u8], base: u32, clients: &[u8]) -> Result<Resume, NetError> {
    let root = decode(bytes).map_err(|_| NetError::Message("resume is not MessagePack"))?;
    let [version, tick, hash, from, runs, pending, gone, cmds] = fields_with(
        &root,
        [
            "v", "tick", "hash", "from", "runs", "pending", "gone", "cmds",
        ],
        [false, false, false, false, false, false, false, true],
    )?;

    if uint_of::<u64>(version)? != VERSION {
        return Err(NetError::Message("unknown resume version"));
    }
    let tick: u32 = uint_of(tick)?;
    let hash: u64 = uint_of(hash)?;
    let from: u8 = uint_of(from)?;

    if tick < base || !clients.contains(&from) {
        return Err(NetError::Message("resume does not fit this match"));
    }
    let mut per_client: Vec<Vec<(u32, ClientInput)>> = vec![Vec::new(); clients.len()];

    for value in array_of(runs)? {
        let (at, input) = read_input(value)?;
        let Some(list) = per_client.get_mut(column_of(clients, input.client_id)?) else {
            return Err(NetError::Message("resume client column"));
        };

        if at <= base
            || at > tick
            || list.last().is_some_and(|(previous, _)| *previous >= at)
            || (list.is_empty() && at != base + 1)
        {
            return Err(NetError::Message("resume runs out of order"));
        }
        list.push((at, input));
    }
    if tick > base && per_client.iter().any(Vec::is_empty) {
        return Err(NetError::Message("resume runs miss a client"));
    }
    let mut waiting: Vec<Vec<ClientInput>> = vec![Vec::new(); clients.len()];

    for value in array_of(pending)? {
        let (at, input) = read_input(value)?;
        let Some(list) = waiting.get_mut(column_of(clients, input.client_id)?) else {
            return Err(NetError::Message("resume client column"));
        };
        let expected = u32::try_from(list.len())
            .ok()
            .and_then(|held| tick.checked_add(held)?.checked_add(1));

        if Some(at) != expected {
            return Err(NetError::Message("resume pending input out of place"));
        }
        list.push(input);
    }
    let mut departed: Vec<(u8, u32)> = Vec::new();

    for item in array_of(gone)? {
        let [client, last] = array_of(item)? else {
            return Err(NetError::Message("resume departure is not [client, tick]"));
        };
        let client: u8 = uint_of(client)?;
        let last: u32 = uint_of(last)?;

        if !clients.contains(&client) || departed.iter().any(|(id, _)| *id == client) {
            return Err(NetError::Message("resume departure out of place"));
        }
        departed.push((client, last));
    }
    departed.sort_unstable_by_key(|(client, _)| *client);

    let commands = match cmds {
        Value::Plain(rmpv::Value::Nil) => None,
        present => {
            let mut list: Vec<(u32, u8, DebugCommand)> = Vec::new();

            for item in array_of(present)? {
                let [at, client, Value::ArrayBuffer(bytes)] = array_of(item)? else {
                    return Err(NetError::Message(
                        "resume command is not [tick, client, bytes]",
                    ));
                };
                let at: u32 = uint_of(at)?;
                let client: u8 = uint_of(client)?;

                if at <= base
                    || !clients.contains(&client)
                    || list.last().is_some_and(|(previous, _, _)| *previous > at)
                {
                    return Err(NetError::Message("resume command out of place"));
                }
                list.push((at, client, decode_command(bytes)?));
            }
            Some(list)
        }
    };

    Ok(Resume {
        tick,
        hash,
        from,
        runs: per_client,
        pending: waiting,
        gone: departed,
        commands,
    })
}

/// Encodes a departure.
///
/// # Errors
///
/// [`NetError::Message`] when an input or a command does not encode.
pub fn encode_departure(departure: &Departure) -> Result<Vec<u8>, NetError> {
    let inputs = departure
        .inputs
        .iter()
        .map(|(tick, input)| input_bytes(*tick, *input))
        .collect::<Result<Vec<_>, _>>()?;
    let mut root = vec![
        (key("v"), uint(DEPARTURE_VERSION)),
        (key("k"), key("bye")),
        (key("from"), uint(u64::from(departure.from))),
        (key("tick"), uint(u64::from(departure.tick))),
        (key("inputs"), Value::Array(inputs)),
    ];

    if let Some(commands) = &departure.commands {
        let items = commands
            .iter()
            .map(|(tick, command)| {
                Ok(Value::Array(vec![
                    uint(u64::from(*tick)),
                    Value::ArrayBuffer(encode_command(command)?),
                ]))
            })
            .collect::<Result<Vec<_>, NetError>>()?;

        root.push((key("cmds"), Value::Array(items)));
    }

    encode(&Value::Object(root)).map_err(|_| NetError::Message("departure does not encode"))
}

/// Decodes a departure for a session of `clients`: `from` must be one of them, the inputs its own, ascending and
/// gap-free up to `tick`, the commands ascending and no later than `tick`.
///
/// # Errors
///
/// [`NetError::Message`] for anything the format above does not describe.
pub fn decode_departure(bytes: &[u8], clients: &[u8]) -> Result<Departure, NetError> {
    let root = decode(bytes).map_err(|_| NetError::Message("departure is not MessagePack"))?;
    let [version, kind, from, tick, inputs, cmds] = fields_with(
        &root,
        ["v", "k", "from", "tick", "inputs", "cmds"],
        [false, false, false, false, false, true],
    )?;

    if uint_of::<u64>(version)? != DEPARTURE_VERSION
        || !matches!(kind, Value::Plain(rmpv::Value::String(text)) if text.as_str() == Some("bye"))
    {
        return Err(NetError::Message("unknown departure version"));
    }
    let from: u8 = uint_of(from)?;
    let tick: u32 = uint_of(tick)?;

    if !clients.contains(&from) {
        return Err(NetError::Message("departure of an unknown client"));
    }
    let items = array_of(inputs)?;

    if items.len() > MAX_DEPARTURE_INPUTS {
        return Err(NetError::Message("departure carries too many inputs"));
    }
    let mut held: Vec<(u32, ClientInput)> = Vec::with_capacity(items.len());

    for value in items {
        let (at, input) = read_input(value)?;

        if input.client_id != from
            || at > tick
            || held
                .last()
                .is_some_and(|(previous, _)| previous.checked_add(1) != Some(at))
        {
            return Err(NetError::Message("departure input out of place"));
        }
        held.push((at, input));
    }
    if held.last().is_some_and(|(last, _)| *last != tick) {
        return Err(NetError::Message("departure inputs stop before its tick"));
    }
    let commands = match cmds {
        Value::Plain(rmpv::Value::Nil) => None,
        present => {
            let mut list: Vec<(u32, DebugCommand)> = Vec::new();

            for item in array_of(present)? {
                let [at, Value::ArrayBuffer(bytes)] = array_of(item)? else {
                    return Err(NetError::Message("departure command is not [tick, bytes]"));
                };
                let at: u32 = uint_of(at)?;

                if at > tick || list.last().is_some_and(|(previous, _)| *previous > at) {
                    return Err(NetError::Message("departure command out of place"));
                }
                list.push((at, decode_command(bytes)?));
            }
            Some(list)
        }
    };

    Ok(Departure {
        from,
        tick,
        inputs: held,
        commands,
    })
}
