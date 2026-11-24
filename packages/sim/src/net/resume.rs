//! The hand-over that lets a two-client match go on after a page reloaded, a new tab took the match over, or both
//! peers came back from a durable checkpoint: a peer writes what it knows of the match's inputs, and the other side
//! (or the same peer, after a reload) merges it into its session. Inputs only, never a state copy: equal inputs give
//! equal states (INV-NET-002), and the state hash of the last confirmed tick proves both sides agree.
//!
//! ```text
//! { v: 2, tick, hash, from, to, runs: [bytes ...], sender: [bytes ...], own: [bytes ...],
//!   cmds?: [[tick, client, bytes] ...] }
//! ```
//!
//! Every `bytes` is one `TickInputs` of one input, from `botzin-input-codec` (the same encoding as the rollback
//! message's frames, INV-NET-004). `tick` is the author's last confirmed tick and `hash` the state hash after it (0
//! when none is confirmed). `runs` holds the confirmed history as change runs: an input of client `c` at tick `t`
//! holds for every tick of `c` up to its next run, so a long match stays small (most ticks repeat the last input).
//! `sender` holds the author's (`from`) own inputs after `tick`; `own` the other client's (`to`) inputs from `tick + 1`
//! on, without a gap. A peer's durable checkpoint is the same record with itself as the author.
//!
//! `cmds` exists exactly when the match is a sandbox match (its presence is how the reader tells the kinds apart):
//! every operator command the author knows, confirmed or not, as `(tick, client, DebugCommand)` with the command
//! encoded as the rollback message encodes it ([`super::message::encode_command`]), ascending by tick and in the order
//! each client stamped them. A command travels with its client's input of that tick, as in the rollback message.

use botzin_codec_rs::{Value, decode, encode};
use botzin_game_schema::input::{ClientInput, DebugCommand, TickInputs};
use botzin_input_codec::{decode_tick_inputs, encode_tick_inputs};

use super::error::NetError;

use super::message::{array_of, decode_command, encode_command, fields_with, key, uint, uint_of};

/// The payload format this build writes and reads.
const VERSION: u64 = 2;

/// What one peer knows of a two-client match's inputs.
#[derive(Clone, Debug, PartialEq)]
pub struct Resume {
    /// The author's last confirmed tick.
    pub tick: u32,
    /// The unsalted state hash after [`Self::tick`]; 0 when no tick is confirmed yet.
    pub hash: u64,
    /// The client that wrote it.
    pub from: u8,
    /// The other client.
    pub to: u8,
    /// The confirmed inputs as change runs `(first tick, input)`, ascending, one list per client in client order.
    pub runs: Vec<Vec<(u32, ClientInput)>>,
    /// The author's own inputs after [`Self::tick`], ascending.
    pub sender: Vec<(u32, ClientInput)>,
    /// The other client's inputs from `tick + 1` on, one per tick.
    pub own: Vec<ClientInput>,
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
    let sender = resume
        .sender
        .iter()
        .map(|(tick, input)| input_bytes(*tick, *input))
        .collect::<Result<Vec<_>, _>>()?;
    let own = resume
        .own
        .iter()
        .zip(resume.tick.saturating_add(1)..)
        .map(|(input, tick)| input_bytes(tick, *input))
        .collect::<Result<Vec<_>, _>>()?;

    let mut root = vec![
        (key("v"), uint(VERSION)),
        (key("tick"), uint(u64::from(resume.tick))),
        (key("hash"), uint(resume.hash)),
        (key("from"), uint(u64::from(resume.from))),
        (key("to"), uint(u64::from(resume.to))),
        (key("runs"), Value::Array(runs)),
        (key("sender"), Value::Array(sender)),
        (key("own"), Value::Array(own)),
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

/// Decodes a hand-over for a session of `clients` (its two client ids, in client order) that started at tick `base`.
/// `from` and `to` must be the two clients; every run must belong to a client, start no earlier than the first tick
/// and ascend, each client's first run must be the first tick, the author's inputs must follow `tick` in order, and the
/// other client's must follow it without a gap.
///
/// # Errors
///
/// [`NetError::Message`] for anything the format above does not describe.
pub fn decode_resume(bytes: &[u8], base: u32, clients: &[u8]) -> Result<Resume, NetError> {
    let root = decode(bytes).map_err(|_| NetError::Message("resume is not MessagePack"))?;
    let [version, tick, hash, from, to, runs, sender, own, cmds] = fields_with(
        &root,
        [
            "v", "tick", "hash", "from", "to", "runs", "sender", "own", "cmds",
        ],
        [false, false, false, false, false, false, false, false, true],
    )?;

    if uint_of::<u64>(version)? != VERSION {
        return Err(NetError::Message("unknown resume version"));
    }
    let tick: u32 = uint_of(tick)?;
    let hash: u64 = uint_of(hash)?;
    let from: u8 = uint_of(from)?;
    let to: u8 = uint_of(to)?;

    if tick < base || from == to || !clients.contains(&from) || !clients.contains(&to) {
        return Err(NetError::Message("resume does not fit this match"));
    }
    let mut per_client: Vec<Vec<(u32, ClientInput)>> = vec![Vec::new(); clients.len()];

    for value in array_of(runs)? {
        let (at, input) = read_input(value)?;
        let column = clients
            .iter()
            .position(|id| *id == input.client_id)
            .ok_or(NetError::Message("resume run of an unknown client"))?;
        let Some(list) = per_client.get_mut(column) else {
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
    let mut sent = Vec::new();

    for value in array_of(sender)? {
        let (at, input) = read_input(value)?;

        if input.client_id != from
            || at <= tick
            || sent.last().is_some_and(|(previous, _)| *previous >= at)
        {
            return Err(NetError::Message("resume sender input out of place"));
        }
        sent.push((at, input));
    }
    let mut mine = Vec::new();

    for (value, expected) in array_of(own)?.iter().zip(tick.saturating_add(1)..) {
        let (at, input) = read_input(value)?;

        if input.client_id != to || at != expected {
            return Err(NetError::Message("resume own input out of place"));
        }
        mine.push(input);
    }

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
        to,
        runs: per_client,
        sender: sent,
        own: mine,
        commands,
    })
}
