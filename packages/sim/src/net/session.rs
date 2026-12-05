//! The rollback session of ADR 0006 for a room of peers: local inputs apply at once (plus the adaptive delay of
//! ADR 0010), a remote input that has not arrived is predicted by repeating that client's last input, and a
//! late input rolls the state back to the first tick it changes and re-simulates.
//!
//! The rollback state is [`MatchState`] and nothing else, saved into the [`SnapshotRing`] after every tick. A tick
//! is *confirmed* once every client's real input for it is known; the state hash of a confirmed tick can no
//! longer change, and is what the peers compare. The session never reads a clock: the caller passes a monotonic
//! `now_ms`, which only the delay controller uses (INV-NET-005).
//!
//! A room holds two to [`MAX_ROOM_CLIENTS`] clients; every peer stamps its own inputs and exchanges them with every
//! other peer (a mesh), and a tick is confirmed once every client's input for it is final.
//!
//! A sandbox session ([`NetSession::new_sandbox`]) also carries the players' debug commands
//! ([`DebugCommand`], dev and debug builds only, INV-LEVERS-001). A command is stamped on a local tick whose frame has
//! not been sent yet, travels with that frame, and is applied by every peer right after that tick in client order, so
//! it is part of the hashed state and of every rollback like an input. Prediction never guesses a command. A normal
//! session refuses to queue one and ignores any it receives, and the two kinds salt their checkpoint hashes
//! differently, so a sandbox peer facing a normal one stops at the first checkpoint as a desync.
//!
//! A seat that leaves on purpose sends its [`super::resume::Departure`] ([`NetSession::farewell`]): its last stamped
//! tick T and the inputs others may lack. Every peer uses its real inputs through T, neutral ones after, and runs
//! `respawn::leave_client` for it right after tick T + 1, inside the rollback state; tick T + 1 cannot be confirmed
//! before the departure is known, so every peer applies it on the same tick.

use std::collections::VecDeque;

use botzin_game_schema::input::{ClientInput, DebugCommand, TickInputs};
use botzin_game_schema::state::MatchState;
use botzin_log::Value;

use super::delay::{DelayController, WINDOW};
use super::error::NetError;
use super::message::{
    MAX_COMMANDS, MAX_FRAMES, MAX_HASHES, NetMessage, decode_command, encode_command,
};
use super::recovery::EpochSigner;
use super::replay::{Recorder, ReplayHeader, ReplayLimits};
use super::resume::{
    Departure, Resume, decode_departure, decode_resume, encode_departure, encode_resume,
};
use crate::events::{TickEvent, TickEventKind};
use crate::hash::state_hash;
use crate::rollback::SnapshotRing;
use crate::state_copy::StateCopier;
use crate::tick::{TickBuffers, tick_with};

pub mod ranked;

/// Checkpoint hashes are exchanged for ticks that are a multiple of this (ADR 0006: every 30 ticks).
pub const HASH_EVERY: u32 = 30;
/// A message is sent at least this often (ms), so acknowledgements and echoes flow while nothing else changes.
const HEARTBEAT_MS: u32 = 50;
/// The hash log keeps this many confirmed ticks (about 35 minutes at 32 ms).
const HASH_LOG_CAP: usize = 65_536;
/// A frame this far ahead of the confirmed tick is refused, so a peer cannot make us hold unbounded inputs.
const MAX_AHEAD: u32 = 256;
/// Input change runs a session reserves for its history up front, shared by its clients, so recording one allocates
/// nothing in a normal match; a match with more changes grows the storage (the history has no length limit).
const HISTORY_RUNS: usize = 131_072;
/// The most bytes [`NetSession::farewell`] writes: the directory keeps an encrypted copy of it, inside an 8 KiB
/// request with its envelope, so the oldest inputs are left out past this (the ones in flight fit many times over).
pub const FAREWELL_MAX_BYTES: usize = 4096;
/// Remote checkpoint hashes held until our own tick is confirmed.
const MAX_PENDING_HASHES: usize = 16;
/// Events one tick's storage is first given room for; the storage is reused, and grows only in a busier tick.
const EVENTS_PER_TICK: usize = 64;
/// Unconfirmed ticks the session is first given room for: the window, plus the tick being stepped.
const RECORDS: usize = WINDOW as usize + 2;
/// The most local sandbox commands one tick carries; more wait for the next tick.
const COMMANDS_PER_TICK: usize = 4;
/// The most local sandbox commands waiting for a tick; a further one is refused.
const MAX_QUEUED: usize = 16;
/// Mixed into a sandbox session's exchanged checkpoint hashes ("SANDBOX!"), so peers that disagree on the session
/// kind cannot agree on a checkpoint.
const SANDBOX_SALT: u64 = 0x5341_4E44_424F_5821;

/// What the simulation needs besides the state: the content, the static world and the projectile stepper.
pub struct Env<'a> {
    /// The content pack.
    pub content: &'a botzin_game_schema::content::ContentPack,
    /// The static world.
    pub world: &'a dyn crate::world::WorldQuery,
    /// The projectile stepper.
    pub projectiles: &'a dyn crate::projectile::ProjectileStep,
}

/// Why a step did not advance.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stall {
    /// The oldest unconfirmed tick would leave the rollback window: wait for the other peer's inputs.
    Window,
    /// The tick limit was reached (a pause the shell asked for).
    Limit,
}

/// The result of one step call.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepOutcome {
    /// One tick was simulated.
    Advanced,
    /// Nothing changed; try again after more inputs arrive.
    Stalled(Stall),
}

/// Counters for diagnostics and the browser test.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NetStats {
    /// Rollbacks performed.
    pub rollbacks: u32,
    /// Ticks re-simulated, summed over every rollback.
    pub resimulated: u32,
    /// The deepest rollback, in ticks.
    pub max_depth: u32,
    /// Steps refused because the window was full.
    pub stalls: u32,
    /// Ticks first simulated with a predicted remote input.
    pub predicted: u32,
    /// Messages accepted.
    pub received: u32,
    /// Messages or frames refused.
    pub rejected: u32,
    /// Delay rises and falls applied.
    pub delay_changes: u32,
    /// The highest delay reached.
    pub max_delay: u8,
}

/// A checkpoint hash the peers disagree on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Desync {
    /// The tick.
    pub tick: u32,
    /// Our hash.
    pub local: u64,
    /// The peer's hash.
    pub remote: u64,
}

/// One simulated tick that is not confirmed yet.
#[derive(Debug)]
struct Record {
    /// The tick.
    tick: u32,
    /// The state hash after it.
    hash: u64,
    /// The events it produced, moved out of the tick's buffers (their text returns to the pool when the record is
    /// replaced or its events are taken).
    events: Vec<TickEvent>,
    /// The inputs it was simulated with, in client order.
    used: [ClientInput; MAX_ROOM_CLIENTS],
    /// The outcome of each local sandbox command applied after it, in order: empty text when it applied, else the
    /// refusal. Empty outside a sandbox (no allocation).
    outcomes: Vec<String>,
}

/// Inputs by tick, ascending: what a `BTreeMap<u32, ClientInput>` answered, in a deque that is reused instead of
/// allocating a node per insert and a tree per split (T-305). Ticks are dense and arrive almost in order, so lookups
/// are a binary search over a few dozen entries and inserts land at the back.
#[derive(Debug)]
struct TickInputMap {
    /// `(tick, input)`, ascending by tick, one entry per tick.
    entries: VecDeque<(u32, ClientInput)>,
}

impl TickInputMap {
    /// An empty map with room for `capacity` ticks.
    fn with_capacity(capacity: usize) -> Self {
        Self {
            entries: VecDeque::with_capacity(capacity),
        }
    }

    /// Where `tick` is, or where it would go.
    fn find(&self, tick: u32) -> Result<usize, usize> {
        self.entries.binary_search_by_key(&tick, |(at, _)| *at)
    }

    /// The input for `tick`.
    fn get(&self, tick: u32) -> Option<&ClientInput> {
        self.find(tick)
            .ok()
            .and_then(|index| self.entries.get(index))
            .map(|(_, input)| input)
    }

    /// Whether `tick` has an input.
    fn contains(&self, tick: u32) -> bool {
        self.find(tick).is_ok()
    }

    /// Sets the input for `tick`, replacing one already there (`BTreeMap::insert`).
    fn insert(&mut self, tick: u32, input: ClientInput) {
        match self.find(tick) {
            Ok(index) => {
                if let Some(entry) = self.entries.get_mut(index) {
                    entry.1 = input;
                }
            }
            Err(index) => self.entries.insert(index, (tick, input)),
        }
    }

    /// The input of the latest tick before `tick` (`BTreeMap::range(..tick).next_back()`).
    fn last_before(&self, tick: u32) -> Option<&ClientInput> {
        let end = self.find(tick).unwrap_or_else(|index| index);

        end.checked_sub(1)
            .and_then(|index| self.entries.get(index))
            .map(|(_, input)| input)
    }

    /// Drops every tick after `last`.
    fn retain_through(&mut self, last: u32) {
        while self.entries.back().is_some_and(|(tick, _)| *tick > last) {
            let _ = self.entries.pop_back();
        }
    }

    /// Every `(tick, input)` after `tick`, ascending.
    fn after(&self, tick: u32) -> impl Iterator<Item = (u32, ClientInput)> + '_ {
        let start = self
            .find(tick)
            .map_or_else(|index| index, |index| index + 1);

        self.entries.range(start..).copied()
    }

    /// Drops every tick before `floor` (`*map = map.split_off(&floor)`).
    fn retain_from(&mut self, floor: u32) {
        while self.entries.front().is_some_and(|(tick, _)| *tick < floor) {
            let _ = self.entries.pop_front();
        }
    }
}

/// Checkpoint hashes of the peer held until our tick is confirmed: at most [`MAX_PENDING_HASHES`], in storage sized
/// once (a `BTreeMap` allocated a node each time it went from empty to one entry).
#[derive(Debug)]
struct PendingHashes {
    /// `(tick, hash)`, one entry per tick, in no order.
    entries: Vec<(u32, u64)>,
}

impl PendingHashes {
    /// Room for [`MAX_PENDING_HASHES`] entries.
    fn new() -> Self {
        Self {
            entries: Vec::with_capacity(MAX_PENDING_HASHES),
        }
    }

    /// How many are held.
    const fn len(&self) -> usize {
        self.entries.len()
    }

    /// Holds `hash` for `tick`, replacing one already held for it.
    fn insert(&mut self, tick: u32, hash: u64) {
        match self.entries.iter_mut().find(|(at, _)| *at == tick) {
            Some(entry) => entry.1 = hash,
            None => self.entries.push((tick, hash)),
        }
    }

    /// Takes the hash held for `tick`.
    fn remove(&mut self, tick: u32) -> Option<u64> {
        let index = self.entries.iter().position(|(at, _)| *at == tick)?;

        Some(self.entries.swap_remove(index).1)
    }
}

/// The held state of an input with every edge action removed (ADR 0010: a filler is not a new press).
const fn held(input: ClientInput) -> ClientInput {
    ClientInput {
        equip_slot: None,
        ..input
    }
}

/// A filler for a skipped tick: the held state (axes, buttons), no edges and no look deltas.
const fn filler(last: ClientInput) -> ClientInput {
    ClientInput {
        yaw: 0.0,
        pitch: 0.0,
        ..held(last)
    }
}

/// Folds an input that has no tick of its own into the next stamp: the newer held state wins and edge actions
/// accumulate, newest first (ADR 0010: a fall merges instead of dropping the press).
const fn merge(carried: Option<ClientInput>, newer: ClientInput) -> ClientInput {
    ClientInput {
        equip_slot: match (newer.equip_slot, carried) {
            (Some(slot), _) => Some(slot),
            (None, Some(old)) => old.equip_slot,
            (None, None) => None,
        },
        ..newer
    }
}

/// Refills `scratch` with the inputs of `tick`, keeping its storage.
fn fill(scratch: &mut TickInputs, tick: u32, used: &[ClientInput]) {
    scratch.tick = tick;
    scratch.inputs.clear();
    scratch.inputs.extend_from_slice(used);
}

/// A neutral input for `client_id`.
const fn neutral(client_id: u8) -> ClientInput {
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

/// The `local` of an observer: no client of a room has it (a room has at most ten, with ids below it).
const OBSERVER: u8 = u8::MAX;

/// The largest room: the original's `$MaxPlayers = 10` (`script:base/main.cs:7`, the ceiling of
/// `$pref::Server::MaxPlayers`, `main.cs:91`), two balanced teams of five.
pub const MAX_ROOM_CLIENTS: usize = 10;

/// Whether a remote client still plays.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Presence {
    /// It plays: its missing inputs are predicted and awaited.
    Here,
    /// It left on purpose after its stamped tick `T`, a departure every peer agrees on ([`Departure`]): its real inputs
    /// through `T` count, neutral ones after, and it is removed from the match right after tick `T + 1`.
    Gone(u32),
    /// Its link dropped. Received samples count and missing samples are neutral until a hand-over or expiry.
    Dropped(Option<u32>),
}

impl Presence {
    /// The final tick before bot removal, from an explicit farewell or the expiry of an absent seat.
    const fn departure(self) -> Option<u32> {
        match self {
            Self::Here => None,
            Self::Gone(last) => Some(last),
            Self::Dropped(deadline) => deadline,
        }
    }
}

/// The input stream and acknowledgements for one authenticated transport peer.
#[derive(Debug)]
struct PeerStream {
    /// Slot assigned in the match setup.
    id: u8,
    /// Per-destination packet sequence.
    seq: u32,
    /// Received samples indexed by simulation tick.
    inputs: TickInputMap,
    /// Last consecutive remote input.
    contiguous: u32,
    /// Last local tick this peer acknowledges.
    ack: u32,
    /// Whether it still plays.
    presence: Presence,
    /// Outgoing heartbeat state for this destination.
    last_sent: Option<SentMark>,
    /// Remote checkpoints received before this client confirms them.
    hashes: PendingHashes,
    /// Its sandbox commands `(tick, command)`, ascending, kept until the tick is confirmed. Empty outside a sandbox.
    commands: Vec<(u32, DebugCommand)>,
}

impl PeerStream {
    /// The actual sample, or the predicted held state when a sample is late.
    fn input(&self, tick: u32) -> ClientInput {
        if self.presence.departure().is_some_and(|last| tick > last) {
            return neutral(self.id);
        }
        if let Some(input) = self.inputs.get(tick) {
            return *input;
        }
        if matches!(self.presence, Presence::Dropped(_)) {
            return neutral(self.id);
        }
        self.inputs
            .last_before(tick)
            .map_or_else(|| neutral(self.id), |last| held(*last))
    }

    /// Whether its input of `tick` is final: received, or neutral after it left.
    fn known(&self, tick: u32) -> bool {
        match self.presence {
            Presence::Here => self.inputs.contains(tick),
            Presence::Gone(last) => tick > last || self.inputs.contains(tick),
            Presence::Dropped(_) => true,
        }
    }

    /// Whether it still plays.
    fn live(&self) -> bool {
        self.presence == Presence::Here
    }

    /// Advances [`Self::contiguous`] over the inputs now held.
    fn extend_contiguous(&mut self) {
        while self.inputs.contains(self.contiguous + 1) {
            self.contiguous += 1;
        }
    }
}

/// A rollback session of the local client against every other client of the room.
#[derive(Debug)]
pub struct NetSession {
    /// The client this peer plays.
    local: u8,
    /// Input and link state for every other client.
    peers: Vec<PeerStream>,
    /// Client ids in simulation input order.
    order: Vec<u8>,
    /// Launch state for re-simulating a directory expiry delivered after its agreed removal tick.
    initial: MatchState,
    /// Fixed tick duration of this launch, reused by recovery.
    tick_ms: u32,
    /// The latest (possibly speculative) state.
    state: MatchState,
    /// The state one tick earlier, for interpolation.
    prev: MatchState,
    /// The last `WINDOW + 1` states.
    ring: SnapshotRing,
    /// This peer's stamped inputs by tick, kept until the peer acknowledged them.
    local_inputs: TickInputMap,
    /// Reusable storage for tick calculations.
    tick_buffers: TickBuffers,
    /// The inputs handed to the tick, refilled for every tick instead of built anew.
    tick_inputs: TickInputs,
    /// The spares of the copy into [`NetSession::prev`].
    copier: StateCopier,
    /// Unconfirmed ticks, oldest first.
    records: VecDeque<Record>,
    /// Emptied event storage of confirmed or replaced records, handed to the next record.
    spare_events: Vec<Vec<TickEvent>>,
    /// Every tick up to here has real inputs for both clients.
    confirmed: u32,
    /// The highest tick we stamped an input for.
    stamped_through: u32,
    /// The delay the stamps currently follow.
    applied_delay: u8,
    /// The last stamped input, the source of fillers.
    last_stamped: ClientInput,
    /// Samples folded into the next stamp after a delay fall.
    carried: Option<ClientInput>,
    /// The adaptive delay controller.
    controller: DelayController,
    /// `(tick, hash)` of every confirmed tick, oldest first.
    hash_log: Vec<(u32, u64)>,
    /// Checkpoints (multiples of [`HASH_EVERY`]) to send, newest last.
    checkpoints: VecDeque<(u32, u64)>,
    /// Events of confirmed ticks, not yet taken by the caller.
    confirmed_events: Vec<TickEvent>,
    /// The first checkpoint mismatch.
    desync: Option<Desync>,
    /// The previous poll found the window full.
    stalling: bool,
    /// Do not simulate beyond this tick.
    limit: Option<u32>,
    /// Counters.
    stats: NetStats,
    /// The replay recorder, once started (T-134).
    recorder: Option<Recorder>,
    /// The local seat's input-prefix receipt signer of a ranked match, once armed (T-555, [`ranked`]).
    receipts: Option<EpochSigner>,
    /// The tick the session started at.
    base: u32,
    /// The inputs of every confirmed tick from `base + 1` on as change runs `(first tick, input)`, one list per client
    /// in client order, for a peer that resumes the match ([`Self::export_resume_to`], [`Self::checkpoint`]).
    history: Vec<Vec<(u32, ClientInput)>>,
    /// Every confirmed sandbox command `(tick, client, command)` in the order applied, for a peer that resumes a
    /// sandbox match. Empty outside a sandbox.
    command_history: Vec<(u32, u8, DebugCommand)>,
    /// Mixed into the checkpoint hashes the peers exchange: 0 for a normal session, [`SANDBOX_SALT`] for a sandbox,
    /// whose debug commands are exchanged and applied. Fixed at creation.
    salt: u64,
    /// Local sandbox commands queued since they were last stamped, oldest first.
    queued: VecDeque<DebugCommand>,
    /// This peer's stamped sandbox commands `(tick, command)`, ascending, kept until the peer acknowledged the tick.
    pub(super) local_commands: Vec<(u32, DebugCommand)>,
    /// The earliest simulated tick that must run again although its inputs did not change: it received peer commands,
    /// or a departure lands on it, after it was simulated.
    commands_dirty: Option<u32>,
    /// Local sandbox commands whose tick is confirmed.
    commands_done: usize,
    /// The refusal of the latest confirmed local sandbox command; empty when it applied.
    command_refusal: String,
    /// Every confirmed sandbox command `(tick, client, command)`, for the reference replay in tests.
    #[cfg(test)]
    pub(crate) command_log: Vec<(u32, u8, DebugCommand)>,
    /// Every confirmed tick's inputs, for the reference replay in tests.
    #[cfg(test)]
    pub(crate) confirmed_log: Vec<TickInputs>,
    /// Whether [`NetSession::confirmed_log`] and [`NetSession::stamp_log`] are kept (tests only; the allocation count
    /// turns them off, since keeping them allocates).
    #[cfg(test)]
    pub(crate) test_logs: bool,
    /// Every stamped local input in stamping order, for the stream checks in tests.
    #[cfg(test)]
    pub(crate) stamp_log: Vec<(u32, ClientInput)>,
}

/// What an outgoing message already told the peer.
#[derive(Clone, Copy, Debug)]
struct SentMark {
    /// The monotonic time it left.
    at_ms: u32,
    /// The highest stamped tick it carried.
    stamped: u32,
    /// The acknowledgement it carried.
    ack: u32,
}

impl NetSession {
    /// A session for the match at `initial` (tick 0), played by `local` against the other client.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] unless the state has two to [`MAX_ROOM_CLIENTS`] distinct clients and `local` is one of
    /// them.
    pub fn new(initial: &MatchState, local: u8, tick_ms: u32) -> Result<Self, NetError> {
        Self::seated(initial, local, tick_ms, 2)
    }

    /// [`Self::new`] for a room of at least `least` clients.
    fn seated(
        initial: &MatchState,
        local: u8,
        tick_ms: u32,
        least: usize,
    ) -> Result<Self, NetError> {
        let mut every: Vec<_> = initial.clients.iter().map(|client| client.id).collect();
        every.sort_unstable();
        // A CPU seat is not a stream of the session: the simulation computes its inputs on every peer, so the session
        // never waits for, sends or predicts them (ADR 0061). Only people are in `order`.
        // spec: docs/specs/game/cpu-players.md#seat
        let order = crate::cpu::human_ids(initial);
        if !(least..=MAX_ROOM_CLIENTS).contains(&every.len())
            || !(order.contains(&local) || (local == OBSERVER && order.is_empty()))
            || every.windows(2).any(|pair| pair.first() == pair.last())
        {
            return Err(NetError::Setup(
                "a room needs two to ten distinct clients including the local player",
            ));
        }
        let window = usize::try_from(WINDOW).unwrap_or(8);
        let ahead = usize::try_from(MAX_AHEAD).unwrap_or(256);
        let clients = order.len().max(1);
        let runs = HISTORY_RUNS / clients;

        Ok(Self {
            local,
            peers: order
                .iter()
                .copied()
                .filter(|id| *id != local)
                .map(|id| PeerStream {
                    id,
                    inputs: TickInputMap::with_capacity(ahead + 2),
                    contiguous: initial.tick,
                    ack: initial.tick,
                    presence: Presence::Here,
                    last_sent: None,
                    hashes: PendingHashes::new(),
                    seq: 0,
                    commands: Vec::new(),
                })
                .collect(),
            initial: initial.clone(),
            tick_ms,
            state: initial.clone(),
            prev: initial.clone(),
            ring: SnapshotRing::new(window, initial),
            local_inputs: TickInputMap::with_capacity(ahead),
            tick_buffers: TickBuffers::new(256, 256, 256),
            tick_inputs: TickInputs {
                tick: initial.tick,
                inputs: Vec::with_capacity(order.len()),
            },
            order,
            copier: StateCopier::new(),
            records: VecDeque::with_capacity(RECORDS),
            spare_events: (0..RECORDS)
                .map(|_| Vec::with_capacity(EVENTS_PER_TICK))
                .collect(),
            confirmed: initial.tick,
            stamped_through: initial.tick,
            applied_delay: 0,
            last_stamped: neutral(local),
            carried: None,
            controller: DelayController::new(tick_ms),
            // Room for the most the log holds (it halves past the cap), so confirming a tick never grows it.
            hash_log: Vec::with_capacity(HASH_LOG_CAP + 1),
            checkpoints: VecDeque::with_capacity(MAX_HASHES + 1),
            confirmed_events: Vec::with_capacity(EVENTS_PER_TICK * RECORDS),
            desync: None,
            stalling: false,
            limit: None,
            stats: NetStats::default(),
            recorder: None,
            receipts: None,
            base: initial.tick,
            history: (0..clients).map(|_| Vec::with_capacity(runs)).collect(),
            salt: 0,
            queued: VecDeque::new(),
            local_commands: Vec::new(),
            commands_dirty: None,
            command_history: Vec::new(),
            commands_done: 0,
            command_refusal: String::new(),
            #[cfg(test)]
            command_log: Vec::new(),
            #[cfg(test)]
            confirmed_log: Vec::new(),
            #[cfg(test)]
            test_logs: true,
            #[cfg(test)]
            stamp_log: Vec::new(),
        })
    }

    /// A sandbox session (see the module docs): like [`Self::new`], and both peers may queue debug commands.
    ///
    /// # Errors
    ///
    /// The errors of [`Self::new`].
    pub fn new_sandbox(initial: &MatchState, local: u8, tick_ms: u32) -> Result<Self, NetError> {
        let mut session = Self::new(initial, local, tick_ms)?;

        session.salt = SANDBOX_SALT;
        Ok(session)
    }

    /// An observer: a session with no seat, which follows a match the players play. Every client of the room is a
    /// remote peer it learns the real inputs of, through the same data the players exchange: a hand-over
    /// ([`Self::merge_resume`]), the players' regular messages ([`Self::receive_from`]) and their departures
    /// ([`Self::receive_departure`]). It never predicts and never rolls back: [`Self::observe`] simulates a tick once
    /// every client's input for it is final, so it runs the same `MatchState` and tick function as the players and
    /// agrees with their confirmed hashes. A room of one client is allowed (a local match). Its `sandbox` kind must be
    /// the match's.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] unless the state has one to [`MAX_ROOM_CLIENTS`] distinct clients.
    pub fn new_observer(
        initial: &MatchState,
        tick_ms: u32,
        sandbox: bool,
    ) -> Result<Self, NetError> {
        // The lowest person's seat, or none in a match of CPU seats only (every input is then the simulation's own).
        let first = crate::cpu::human_ids(initial).first().copied();
        let mut session = Self::seated(initial, first.unwrap_or(OBSERVER), tick_ms, 1)?;
        let ahead = usize::try_from(MAX_AHEAD).unwrap_or(256);

        // The seat the session was built around becomes one more remote peer, first in client order.
        if let Some(first) = first {
            session.peers.insert(
                0,
                PeerStream {
                    id: first,
                    inputs: TickInputMap::with_capacity(ahead + 2),
                    contiguous: initial.tick,
                    ack: initial.tick,
                    presence: Presence::Here,
                    last_sent: None,
                    hashes: PendingHashes::new(),
                    seq: 0,
                    commands: Vec::new(),
                },
            );
        }
        session.local = OBSERVER;
        if sandbox {
            session.salt = SANDBOX_SALT;
        }
        Ok(session)
    }

    /// Whether this is an observer ([`Self::new_observer`]).
    #[must_use]
    pub const fn is_observer(&self) -> bool {
        self.local == OBSERVER
    }

    /// Simulates every tick whose inputs are all final, from the current state on. An observer calls it after each
    /// hand-over, message or departure it took; a tick whose inputs are not all known yet waits.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for a session with a seat; [`NetError::Sim`] when a tick fails (drop the session).
    // spec: docs/specs/networking/classic-directory.md
    pub fn observe(&mut self, env: &Env<'_>) -> Result<(), NetError> {
        if !self.is_observer() {
            return Err(NetError::Setup(
                "only an observer follows ticks it did not play",
            ));
        }
        while self.confirmed == self.state.tick
            && self.limit.is_none_or(|limit| self.state.tick < limit)
            && self.remote_known(self.state.tick + 1)
        {
            self.simulate_known(env, self.state.tick + 1)?;
        }

        Ok(())
    }

    /// Whether this is a sandbox session.
    #[must_use]
    pub const fn is_sandbox(&self) -> bool {
        self.salt == SANDBOX_SALT
    }

    /// Queues a local sandbox command for the next tick this peer stamps and has not sent yet. The command is kept
    /// as the peer will decode it.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] outside a sandbox or when the pending command queue is full; [`NetError::Message`] when the
    /// command cannot travel.
    pub fn queue_command(&mut self, command: &DebugCommand) -> Result<(), NetError> {
        if !self.is_sandbox() {
            return Err(NetError::Setup("debug commands need a sandbox match"));
        }
        if self.queued.len() >= MAX_QUEUED {
            return Err(NetError::Setup("too many sandbox commands are waiting"));
        }
        let sent = decode_command(&encode_command(command)?)?;

        self.queued.push_back(sent);
        Ok(())
    }

    /// Local sandbox commands whose tick is confirmed so far.
    #[must_use]
    pub const fn commands_done(&self) -> usize {
        self.commands_done
    }

    /// The refusal of the latest confirmed local sandbox command; empty when it applied.
    #[must_use]
    pub fn command_refusal(&self) -> &str {
        &self.command_refusal
    }

    /// The client this peer plays.
    #[must_use]
    pub const fn local(&self) -> u8 {
        self.local
    }

    /// The latest state, speculative past [`Self::confirmed_tick`].
    #[must_use]
    pub const fn state(&self) -> &MatchState {
        &self.state
    }

    /// The state one tick before [`Self::state`].
    #[must_use]
    pub const fn prev(&self) -> &MatchState {
        &self.prev
    }

    /// The highest tick whose inputs are all real.
    #[must_use]
    pub const fn confirmed_tick(&self) -> u32 {
        self.confirmed
    }

    /// The input delay in force, in ticks.
    #[must_use]
    pub const fn delay(&self) -> u8 {
        self.applied_delay
    }

    /// The counters.
    #[must_use]
    pub const fn stats(&self) -> NetStats {
        self.stats
    }

    /// The first checkpoint the peers disagreed on, if any.
    #[must_use]
    pub const fn desync(&self) -> Option<Desync> {
        self.desync
    }

    /// `(tick, hash)` of every confirmed tick still in the log, oldest first.
    #[must_use]
    pub fn hashes(&self) -> &[(u32, u64)] {
        &self.hash_log
    }

    /// Starts recording a replay of the confirmed ticks (ADR 0020, Decision 4). Reserves every buffer now; recording
    /// then allocates nothing. Call it before the first tick is confirmed.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] when a tick is already confirmed, or when the header does not name all three versions.
    // spec: docs/specs/release/versions.md#carrying-the-versions
    pub fn start_recording(
        &mut self,
        header: ReplayHeader,
        limits: ReplayLimits,
    ) -> Result<(), NetError> {
        if self.is_sandbox() {
            // A replay holds inputs only, and a sandbox result never counts (INV-NET-006).
            return Err(NetError::Setup("a sandbox match records no replay"));
        }
        if !self.hash_log.is_empty() {
            return Err(NetError::Setup(
                "recording must start before a tick is confirmed",
            ));
        }
        if !header.versions.complete() {
            return Err(NetError::Setup(
                "a replay header must name its sim, client and assets versions",
            ));
        }
        check_seats(&header, self.order.len())?;
        self.recorder = Some(Recorder::new(header, &self.order, limits));

        Ok(())
    }

    /// The recorder, when recording.
    #[must_use]
    pub const fn recorder(&self) -> Option<&Recorder> {
        self.recorder.as_ref()
    }

    /// The recorder, mutably, when recording: to set the local seat's signer and keep the other seats' chunk
    /// signatures ([`Recorder::set_signer`], [`Recorder::add_signature`], [`Recorder::sign_end`]).
    pub const fn recorder_mut(&mut self) -> Option<&mut Recorder> {
        self.recorder.as_mut()
    }

    /// Exports the replay up to `end_tick` (clamped to the last confirmed tick) as `MessagePack`, with the agreed
    /// departures that land inside it ([`Self::departures`], [`Recorder::export_with`]; T-528).
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] when recording was not started; [`NetError::Message`] when it does not encode.
    // ADR 0062
    pub fn export_replay(&self, end_tick: u32, reason: &str) -> Result<Vec<u8>, NetError> {
        self.recorder
            .as_ref()
            .ok_or(NetError::Setup("recording was not started"))?
            .export_with(end_tick, reason, &self.departures())
    }

    /// What this session knows of the match's inputs ([`super::resume`]): the confirmed history, its own inputs past
    /// the confirmed tick, every other client's gap-free inputs past it, and the agreed departures.
    fn known(&self) -> Resume {
        let hash = self
            .hash_log
            .last()
            .filter(|(tick, _)| *tick == self.confirmed && self.confirmed > self.base)
            .map_or(0, |(_, hash)| *hash);
        let confirmed = self.confirmed;
        let pending = self
            .order
            .iter()
            .map(|id| {
                if *id == self.local {
                    return self
                        .local_inputs
                        .after(confirmed)
                        .map(|(_, input)| input)
                        .collect();
                }
                self.peers
                    .iter()
                    .find(|peer| peer.id == *id)
                    .map_or_else(Vec::new, |peer| {
                        peer.inputs
                            .after(confirmed)
                            .take_while(|(tick, _)| *tick <= peer.contiguous)
                            .map(|(_, input)| input)
                            .collect()
                    })
            })
            .collect();

        Resume {
            tick: confirmed,
            hash,
            from: if self.is_observer() {
                self.order.first().copied().unwrap_or(0)
            } else {
                self.local
            },
            runs: self.history.clone(),
            pending,
            gone: self.departures(),
            commands: self.is_sandbox().then(|| {
                let mut commands = self.command_history.clone();

                commands.extend(
                    self.local_commands
                        .iter()
                        .filter(|(tick, _)| *tick > confirmed)
                        .map(|(tick, command)| (*tick, self.local, command.clone())),
                );
                for peer in &self.peers {
                    commands.extend(
                        peer.commands
                            .iter()
                            .filter(|(tick, _)| *tick > confirmed && *tick <= peer.contiguous)
                            .map(|(tick, command)| (*tick, peer.id, command.clone())),
                    );
                }
                commands.sort_by_key(|(tick, _, _)| *tick);
                commands
            }),
        }
    }

    /// The clients that left on purpose, `(client, last tick)`, ascending by client.
    #[must_use]
    pub fn departures(&self) -> Vec<(u8, u32)> {
        self.peers
            .iter()
            .filter_map(|peer| Some((peer.id, peer.presence.departure()?)))
            .collect()
    }

    /// Last gap-free input received from this peer, before neutral fills its absence.
    #[must_use]
    pub fn peer_contiguous(&self, id: u8) -> u32 {
        self.peers
            .iter()
            .find(|p| p.id == id)
            .map_or(self.base, |p| p.contiguous)
    }

    /// The stream of client `id`, which must not be the local one.
    fn peer_mut(&mut self, id: u8) -> Result<&mut PeerStream, NetError> {
        self.peers
            .iter_mut()
            .find(|peer| peer.id == id)
            .ok_or(NetError::Setup("unknown peer slot"))
    }

    /// This session's durable checkpoint: what it knows of the match's inputs, with itself as the author, to be merged
    /// into a fresh session after the page reloads ([`Self::merge_resume`]).
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when it does not encode.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn checkpoint(&self) -> Result<Vec<u8>, NetError> {
        encode_resume(&self.known())
    }

    /// The hand-over for the other client of a two-client session ([`Self::export_resume_to`]).
    ///
    /// # Errors
    ///
    /// The errors of [`Self::export_resume_to`], and [`NetError::Setup`] for a session of more clients.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn export_resume(&mut self, env: &Env<'_>) -> Result<Vec<u8>, NetError> {
        let id = self.only_peer()?;

        self.export_resume_to(env, id)
    }

    /// Hands the match over to client `id`, which joined again (its page may have reloaded). Its inputs held past its
    /// last gap-free tick are forgotten first: it never learned they arrived and may stamp those ticks anew, and a
    /// tick that ran with one is re-simulated with the prediction.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for an unknown client or one that left; [`NetError::Sim`] when the re-simulation fails;
    /// [`NetError::Message`] when it does not encode.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn export_resume_to(&mut self, env: &Env<'_>, id: u8) -> Result<Vec<u8>, NetError> {
        let confirmed = self.confirmed;
        let peer = self.peer_mut(id)?;

        match peer.presence {
            Presence::Here => {}
            Presence::Gone(_) | Presence::Dropped(Some(_)) => {
                return Err(NetError::Setup("the other client left"));
            }
            Presence::Dropped(None) => {
                // The hand-over includes the confirmed neutral interval. Resume retransmissions from its end:
                // the old link's acknowledgement can be thousands of ticks behind the retained input window.
                peer.presence = Presence::Here;
                peer.ack = peer.ack.max(confirmed);
                peer.last_sent = None;
            }
        }
        let contiguous = peer.contiguous;

        peer.inputs.retain_through(contiguous);
        peer.commands.retain(|(tick, _)| *tick <= contiguous);
        self.reconcile(env)?;
        encode_resume(&self.known())
    }

    /// Merges what a peer knows of the match (another client's hand-over, or this client's own checkpoint after a
    /// reload) into this session: its departures first, then the confirmed ticks this session lacks, simulated with
    /// their inputs (fast, from the current state), then the inputs known past them; a speculative tick they change is
    /// re-simulated, and the state hash of the author's last confirmed tick must match. Inputs are immutable once
    /// stamped, so a different value for a known `(client, tick)` is a divergence. A fresh session reports no event of
    /// the ticks it re-simulated: they were seen before the page loaded.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for a hand-over that diverges from this session or says this seat left;
    /// [`NetError::Message`] for a malformed one; [`NetError::Sim`] when a tick fails.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn merge_resume(&mut self, env: &Env<'_>, bytes: &[u8]) -> Result<(), NetError> {
        let resume = decode_resume(bytes, self.base, &self.order)?;

        self.merge_history(env, &resume)?;
        if resume.tick > self.base
            && let Ok(index) = self
                .hash_log
                .binary_search_by_key(&resume.tick, |(tick, _)| *tick)
            && self.hash_log.get(index).map(|(_, hash)| *hash) != Some(resume.hash)
        {
            return Err(NetError::Setup(
                "the resumed state differs from the other peer's",
            ));
        }
        Ok(())
    }

    /// Re-simulates the supplied history. Wire hand-overs verify the resulting hash in `merge_resume`.
    fn merge_history(&mut self, env: &Env<'_>, resume: &Resume) -> Result<(), NetError> {
        // A hand-over may teach local inputs this page did not stamp: its receipts stop until a new epoch (T-555).
        if let Some(signer) = self.receipts.as_mut() {
            signer.poison();
        }
        if resume.commands.is_some() != self.is_sandbox() {
            return Err(NetError::Setup(
                "the hand-over is of another kind of match (sandbox or normal)",
            ));
        }
        let commands = resume.commands.clone().unwrap_or_default();
        let fresh = self.state.tick == self.base;
        let author = (resume.from != self.local).then_some(resume.from);

        // Departures first: a confirmed tick simulated below runs a departure that lands on it.
        for (id, last) in &resume.gone {
            self.mark_gone(*id, *last)?;
        }
        let mut cursors = vec![0_usize; self.order.len()];
        let start = self.confirmed + 1;

        // The confirmed ticks this session lacks: their inputs first, a re-simulation of the speculative ones, then
        // every further tick simulated straight from them.
        for tick in start..=resume.tick {
            for (column, cursor) in cursors.iter_mut().enumerate() {
                let id = *self
                    .order
                    .get(column)
                    .ok_or(NetError::Setup("client column"))?;
                let Some(input) = resume.input_at(column, tick, cursor) else {
                    return Err(NetError::Setup("the hand-over misses a confirmed tick"));
                };

                if id == self.local {
                    self.learn_local(tick, input, &commands)?;
                } else {
                    self.learn_remote(id, tick, input, &commands)?;
                }
            }
            if let Some(id) = author {
                // The author confirmed this tick, so it holds our input for it.
                let peer = self.peer_mut(id)?;

                peer.ack = peer.ack.max(tick);
            }
            if tick == self.state.tick || (tick == resume.tick && tick < self.state.tick) {
                self.reconcile(env)?;
                self.advance_confirmed();
            } else if tick > self.state.tick {
                self.simulate_known(env, tick)?;
            }
        }
        let mut local_held = resume.tick;

        for (column, list) in resume.pending.iter().enumerate() {
            let id = *self
                .order
                .get(column)
                .ok_or(NetError::Setup("client column"))?;

            for (tick, input) in (resume.tick.saturating_add(1)..).zip(list.iter().copied()) {
                if id == self.local {
                    local_held = tick;
                    if tick <= self.confirmed {
                        continue;
                    }
                    if tick > self.stamped_through + 1 {
                        break;
                    }
                    self.learn_local(tick, input, &commands)?;
                } else if tick > self.confirmed {
                    self.learn_remote(id, tick, input, &commands)?;
                }
            }
        }
        if let Some(id) = author {
            let stamped = self.stamped_through;
            let peer = self.peer_mut(id)?;

            peer.ack = local_held.min(stamped);
        }
        // Ticks simulated straight from the hand-over may have caught up with the stamps; the next stamp lands at
        // the tick after next plus the delay, so the ticks between are written as the held state (ADR 0010, a rise).
        while !self.is_observer()
            && self.stamped_through < self.state.tick + u32::from(self.applied_delay)
        {
            self.put_local(self.stamped_through + 1, filler(self.last_stamped));
        }
        self.reconcile(env)?;
        self.advance_confirmed();
        if fresh {
            self.confirmed_events.clear();
        }

        Ok(())
    }

    /// Reapplies this active seat's own unacknowledged stamps after adopting the host's loss checkpoint.
    /// The already agreed prefix stays intact. No other client's column is imported from the discarded history.
    ///
    /// # Errors
    /// Refuses another seat's checkpoint, a malformed history or a gap in this client's input stamps.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn restore_local_tail(&mut self, bytes: &[u8]) -> Result<(), NetError> {
        let previous = decode_resume(bytes, self.base, &self.order)?;
        if previous.from != self.local || previous.commands.is_some() != self.is_sandbox() {
            return Err(NetError::Setup("expected this seat's checkpoint"));
        }
        let column = self
            .order
            .iter()
            .position(|id| *id == self.local)
            .ok_or(NetError::Setup("unknown local seat"))?;
        let commands = previous.commands.as_deref().unwrap_or_default();
        let mut cursor = 0;
        for tick in self.stamped_through.saturating_add(1)..=previous.tick {
            let input = previous
                .input_at(column, tick, &mut cursor)
                .ok_or(NetError::Setup("missing local stamp"))?;
            self.learn_local(tick, input, commands)?;
        }
        let pending = previous
            .pending
            .get(column)
            .ok_or(NetError::Setup("missing local column"))?;
        for (tick, input) in (previous.tick.saturating_add(1)..).zip(pending.iter().copied()) {
            if tick > self.stamped_through {
                self.learn_local(tick, input, commands)?;
            }
        }
        Ok(())
    }

    /// Adds the local input of `tick` learned from a hand-over: a known tick must hold the same input, and a new one
    /// must follow the stamped ones without a gap.
    fn learn_local(
        &mut self,
        tick: u32,
        input: ClientInput,
        commands: &[(u32, u8, DebugCommand)],
    ) -> Result<(), NetError> {
        if tick <= self.stamped_through {
            return match self.local_inputs.get(tick) {
                Some(known) if *known != input => {
                    Err(NetError::Setup("a hand-over changes a stamped local input"))
                }
                _ => Ok(()),
            };
        }
        if tick != self.stamped_through + 1 {
            return Err(NetError::Setup(
                "a hand-over leaves a gap in the local inputs",
            ));
        }
        self.put_local(tick, input);
        // The local sandbox commands of a new tick travel with its input, after every earlier tick's.
        let local = self.local;

        for (_, _, command) in commands
            .iter()
            .filter(|(at, client, _)| *at == tick && *client == local)
        {
            self.local_commands.push((tick, command.clone()));
        }
        Ok(())
    }

    /// Adds the input of client `id` at `tick` learned from a hand-over: a known tick must hold the same input. A tick
    /// after the client left is neutral whatever the hand-over holds.
    fn learn_remote(
        &mut self,
        id: u8,
        tick: u32,
        input: ClientInput,
        commands: &[(u32, u8, DebugCommand)],
    ) -> Result<(), NetError> {
        let confirmed = self.confirmed;
        let state_tick = self.state.tick;
        let sandbox = self.is_sandbox();
        let mut dirty = self.commands_dirty;
        let peer = self.peer_mut(id)?;

        if tick <= confirmed || matches!(peer.presence, Presence::Gone(last) if tick > last) {
            return Ok(());
        }
        match peer.inputs.get(tick) {
            Some(known) if *known != input => {
                return Err(NetError::Setup(
                    "a hand-over changes the other client's input",
                ));
            }
            Some(_) => {}
            None => {
                peer.inputs.insert(tick, input);
                if sandbox {
                    // The client's commands of a new tick, as a rollback message would bring them.
                    let held: Vec<(u32, DebugCommand)> = commands
                        .iter()
                        .filter(|(at, client, _)| *at == tick && *client == id)
                        .map(|(at, _, command)| (*at, command.clone()))
                        .collect();

                    accept_commands(&mut peer.commands, &mut dirty, state_tick, tick, &held);
                }
            }
        }
        peer.extend_contiguous();
        self.commands_dirty = dirty;
        Ok(())
    }

    /// Simulates the next tick, `tick`, with inputs already known (a hand-over), and confirms what it can.
    fn simulate_known(&mut self, env: &Env<'_>, tick: u32) -> Result<(), NetError> {
        self.copier.copy(&mut self.prev, &self.state);
        let used = self.desired(tick);
        let outcomes = self.simulate(env, tick, used.split_at(self.order.len()).0)?;
        let events = self.take_tick_events();

        self.ring.save(&self.state);
        self.records.push_back(Record {
            tick,
            hash: state_hash(&self.state),
            events,
            used,
            outcomes,
        });
        self.advance_confirmed();
        Ok(())
    }

    /// The bytes this seat sends every other one when it leaves the match on purpose ([`Departure`]): its last stamped
    /// tick and its inputs (and sandbox commands) still held, the oldest left out past [`FAREWELL_MAX_BYTES`]. Every
    /// peer that merges them ([`Self::receive_departure`]) removes this client right after the tick after that one.
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when it does not encode.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn farewell(&self) -> Result<Vec<u8>, NetError> {
        let tick = self.stamped_through;
        let mut departure = Departure {
            from: self.local,
            tick,
            inputs: self.local_inputs.after(self.base).collect(),
            commands: self.is_sandbox().then(|| self.local_commands.clone()),
        };

        loop {
            let bytes = encode_departure(&departure)?;

            if bytes.len() <= FAREWELL_MAX_BYTES || departure.inputs.len() <= 1 {
                return Ok(bytes);
            }
            let oldest = departure.inputs.len().div_ceil(8);
            let first = departure
                .inputs
                .get(oldest)
                .map_or(tick, |(first, _)| *first);

            drop(departure.inputs.drain(..oldest));
            if let Some(commands) = departure.commands.as_mut() {
                commands.retain(|(at, _)| *at >= first);
            }
        }
    }

    /// Merges another seat's [`Departure`] (its own, or one a third seat forwarded): its inputs through its last tick
    /// are taken, and it leaves the match right after the tick after that one. Merging the same departure again
    /// changes nothing. Returns the client that left.
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] for malformed bytes; [`NetError::Setup`] for this seat's own departure, one of the other
    /// kind of match, one that changes an input this session holds or that a confirmed tick already passed;
    /// [`NetError::Sim`] when the re-simulation fails.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn receive_departure(&mut self, env: &Env<'_>, bytes: &[u8]) -> Result<u8, NetError> {
        let departure = decode_departure(bytes, &self.order)?;

        if departure.from == self.local {
            return Err(NetError::Setup("this seat left the match"));
        }
        if departure.commands.is_some() != self.is_sandbox() {
            return Err(NetError::Setup(
                "the departure is of another kind of match (sandbox or normal)",
            ));
        }
        let confirmed = self.confirmed;
        let state_tick = self.state.tick;
        let mut dirty = self.commands_dirty;
        let peer = self.peer_mut(departure.from)?;

        // A seat that learned the departure without its bytes (the directory) still takes the inputs they carry.
        if peer.presence == Presence::Here || peer.presence == Presence::Gone(departure.tick) {
            for (tick, input) in &departure.inputs {
                if *tick <= confirmed {
                    continue;
                }
                match peer.inputs.get(*tick) {
                    Some(known) if known != input => {
                        return Err(NetError::Setup(
                            "a departure changes the leaving client's input",
                        ));
                    }
                    Some(_) => {}
                    None => {
                        peer.inputs.insert(*tick, *input);
                        if let Some(commands) = &departure.commands {
                            accept_commands(
                                &mut peer.commands,
                                &mut dirty,
                                state_tick,
                                *tick,
                                commands,
                            );
                        }
                    }
                }
            }
            peer.extend_contiguous();
            self.commands_dirty = dirty;
        }
        self.depart_at(env, departure.from, departure.tick)?;

        Ok(departure.from)
    }

    /// Client `id` left the match on purpose after its stamped tick `last`, learned without its inputs (the directory
    /// published it): its inputs through `last` still count, so the session waits for the ones it lacks. Merging the
    /// same departure again changes nothing.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for the local client, an unknown one, another tick for a known departure, or a confirmed
    /// tick already past it; [`NetError::Sim`] when the re-simulation fails.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn depart_at(&mut self, env: &Env<'_>, id: u8, last: u32) -> Result<(), NetError> {
        if last < self.confirmed && self.peer_mut(id)?.presence == Presence::Dropped(None) {
            return self.apply_late_expiry(env, id, last);
        }
        self.mark_gone(id, last)?;
        self.reconcile(env)?;
        self.advance_confirmed();
        Ok(())
    }

    /// Replays an already idle seat's expiry when a delayed directory response arrives past the removal tick.
    /// Discard signatures over the superseded timeline. Keep the current link and its unconfirmed input buffers.
    fn apply_late_expiry(&mut self, env: &Env<'_>, id: u8, last: u32) -> Result<(), NetError> {
        let mut history = self.known();
        let column = self
            .order
            .iter()
            .position(|client| *client == id)
            .ok_or(NetError::Setup("unknown peer slot"))?;
        let runs = history
            .runs
            .get(column)
            .ok_or(NetError::Setup("client column"))?;
        if last < self.base
            || runs
                .iter()
                .any(|(at, input)| *at > last && *input != neutral(id))
            || runs
                .iter()
                .rev()
                .find(|(at, _)| *at <= last + 1)
                .is_some_and(|(_, input)| *input != neutral(id))
        {
            return Err(NetError::Setup("a late expiry would discard player input"));
        }
        history.gone.push((id, last));
        let mut corrected = if self.is_observer() {
            Self::new_observer(&self.initial, self.tick_ms, self.is_sandbox())?
        } else {
            Self::new(&self.initial, self.local, self.tick_ms)?
        };
        corrected.salt = self.salt;
        corrected.merge_history(env, &history)?;
        let frontier = self.state.tick;
        self.peer_mut(id)?.presence = Presence::Dropped(Some(last));
        if let Some(recorder) = self.recorder.as_mut()
            && !recorder.correct_expiry_hashes(last, &corrected.hash_log)
        {
            self.recorder = None;
        }
        self.state = corrected.state;
        self.prev = corrected.prev;
        self.ring = corrected.ring;
        self.hash_log = corrected.hash_log;
        self.checkpoints = corrected.checkpoints;
        self.desync = self.desync.filter(|mismatch| mismatch.tick <= last);
        self.confirmed_events.clear();
        while let Some(record) = self.records.pop_front() {
            self.spare_events.push(record.events);
        }
        for peer in &mut self.peers {
            peer.hashes = PendingHashes::new();
        }
        self.commands_dirty = None;
        for tick in self.confirmed + 1..=frontier {
            self.simulate_known(env, tick)?;
        }
        Ok(())
    }

    /// Records the departure of client `id` after tick `last` without re-simulating: its inputs after `last` are
    /// forgotten, and a simulated tick the departure lands on (`last + 1`) runs again at the next reconcile.
    fn mark_gone(&mut self, id: u8, last: u32) -> Result<(), NetError> {
        if id == self.local {
            return Err(NetError::Setup("this seat left the match"));
        }
        let confirmed = self.confirmed;
        let state_tick = self.state.tick;
        let peer = self.peer_mut(id)?;

        if let Some(known) = peer.presence.departure() {
            return if known == last {
                Ok(())
            } else {
                Err(NetError::Setup("a departure names another tick"))
            };
        }
        if last.checked_add(1).is_none_or(|lands| lands <= confirmed) {
            return Err(NetError::Setup(
                "a departure lands on a tick already confirmed",
            ));
        }
        peer.inputs.retain_through(last);
        peer.commands.retain(|(tick, _)| *tick <= last);
        peer.contiguous = peer.contiguous.min(last.max(confirmed));
        peer.presence = if matches!(peer.presence, Presence::Dropped(_)) {
            Presence::Dropped(Some(last))
        } else {
            Presence::Gone(last)
        };
        self.controller.drop_peer(id);
        let lands = last + 1;

        if lands <= state_tick {
            self.commands_dirty = Some(self.commands_dirty.map_or(lands, |kept| kept.min(lands)));
        }
        Ok(())
    }

    /// The controller, for tests that pin the delay.
    #[cfg(test)]
    pub(crate) const fn controller_mut(&mut self) -> &mut DelayController {
        &mut self.controller
    }

    /// Takes the events of ticks confirmed since the last call. The session's event storage goes with them; a caller
    /// that runs every tick uses [`Self::drain_events`] and [`Self::recycle_event`] instead, which allocate nothing.
    pub fn take_events(&mut self) -> Vec<TickEvent> {
        core::mem::take(&mut self.confirmed_events)
    }

    /// Moves out the events of ticks confirmed since the last call, keeping their storage. Hand the text of a game
    /// event back with [`Self::recycle_event`] once it is used, so the next ticks reuse it.
    pub fn drain_events(&mut self) -> std::vec::Drain<'_, TickEvent> {
        self.confirmed_events.drain(..)
    }

    /// Returns the text of a game event taken with [`Self::drain_events`] to the tick's pool.
    pub fn recycle_event(&mut self, event: botzin_game_schema::snapshot::GameEvent) {
        self.tick_buffers.recycle_event(TickEventKind::Game(event));
    }

    /// Stops simulating beyond `tick` (`None` lifts it): a pause that keeps messages flowing.
    pub const fn set_limit(&mut self, tick: Option<u32>) {
        self.limit = tick;
    }

    /// The other client of a two-client session left before a tick could be agreed (the match is over or stopped):
    /// from now its missing inputs are neutral, and its signals are dropped.
    ///
    /// # Errors
    ///
    /// Any error of re-simulating ticks that were predicted.
    pub fn peer_left(&mut self, env: &Env<'_>) -> Result<(), NetError> {
        let id = self.only_peer()?;
        self.departed(env, id)
    }

    /// Returns the implicit destination for the two-client ABI.
    ///
    /// # Errors
    /// A team session requires an explicit remote client id.
    pub fn only_peer(&self) -> Result<u8, NetError> {
        match self.peers.as_slice() {
            [peer] => Ok(peer.id),
            _ => Err(NetError::Setup(
                "a team match requires an explicit peer slot",
            )),
        }
    }

    /// Stops prediction for a peer that left before a tick could be agreed (the match is over or stopped), then
    /// reconciles outstanding ticks. A peer that left with an agreed departure keeps it.
    ///
    /// # Errors
    /// Returns a setup error for an unknown slot, or a simulation error on rollback.
    pub fn departed(&mut self, env: &Env<'_>, id: u8) -> Result<(), NetError> {
        let peer = self.peer_mut(id)?;

        if peer.presence == Presence::Here {
            // Only the gap-free prefix is shared in a hand-over. An out-of-order tail may have reached just one
            // surviving peer and cannot become an authoritative input after the sender is gone.
            peer.inputs.retain_through(peer.contiguous);
            peer.commands.retain(|(tick, _)| *tick <= peer.contiguous);
            peer.presence = Presence::Dropped(None);
        }
        self.controller.drop_peer(id);
        self.reconcile(env)?;
        self.advance_confirmed();
        Ok(())
    }

    /// Whether every peer's input of this tick is final.
    fn remote_known(&self, tick: u32) -> bool {
        self.peers.iter().all(|peer| peer.known(tick))
    }

    /// The local client's input for `tick`: stamped inputs always cover the ticks being simulated.
    fn local_for(&self, tick: u32) -> ClientInput {
        self.local_inputs
            .get(tick)
            .copied()
            .unwrap_or_else(|| neutral(self.local))
    }

    /// The inputs the simulation should use for `tick`, in client order.
    pub(super) fn desired(&self, tick: u32) -> [ClientInput; MAX_ROOM_CLIENTS] {
        let mut used = [neutral(0); MAX_ROOM_CLIENTS];
        for (&id, slot) in self.order.iter().zip(&mut used) {
            if id == self.local {
                *slot = self.local_for(tick);
            }
        }
        let remote_slots = self
            .order
            .iter()
            .zip(&mut used)
            .filter(|(id, _)| **id != self.local);
        for ((_, slot), peer) in remote_slots.zip(&self.peers) {
            *slot = peer.input(tick);
        }
        used
    }

    /// Stamps a local sample for the delay in force: the input of tick `n` is stamped for `n + D` (ADR 0010, rule 4).
    fn stamp_local(&mut self, tick: u32, sample: ClientInput) {
        let want = self.controller.delay();

        while self.applied_delay < want {
            // Rise: the tick that would be skipped is written as a copy of the held state.
            let skipped = self.stamped_through + 1;

            self.put_local(skipped, filler(self.last_stamped));
            self.applied_delay += 1;
            self.stats.delay_changes += 1;
        }
        while self.applied_delay > want {
            self.applied_delay -= 1;
            self.stats.delay_changes += 1;
        }
        self.stats.max_delay = self.stats.max_delay.max(self.applied_delay);
        let target = tick + u32::from(self.applied_delay);

        if target <= self.stamped_through {
            // Fall: that tick was stamped already, so the sample joins the next stamp.
            self.carried = Some(merge(self.carried, sample));
        } else {
            let input = merge(self.carried.take(), sample);

            self.put_local(target, input);
        }
    }

    /// Records a stamped local input.
    fn put_local(&mut self, tick: u32, input: ClientInput) {
        let stamped = ClientInput {
            client_id: self.local,
            ..input
        };

        #[cfg(test)]
        if self.test_logs {
            self.stamp_log.push((tick, stamped));
        }
        self.local_inputs.insert(tick, stamped);
        self.stamped_through = tick;
        self.last_stamped = stamped;
        if let Some(signer) = self.receipts.as_mut() {
            signer.absorb(tick, &stamped);
        }
    }

    /// Why the next step would not advance, if it would not: the tick limit, or the rollback window being full
    /// (the oldest unconfirmed tick would leave it, ADR 0006). Asking changes nothing, so the shell can check
    /// before it samples input.
    #[must_use]
    pub const fn stall(&self) -> Option<Stall> {
        let next = self.state.tick.saturating_add(1);

        if matches!(self.limit, Some(limit) if next > limit) {
            Some(Stall::Limit)
        } else if next - self.confirmed > WINDOW {
            Some(Stall::Window)
        } else {
            None
        }
    }

    /// Like [`Self::stall`], and records a window stall for the delay controller (ADR 0010: a stall is the strongest
    /// health signal). The stall counter counts episodes, not polls: the shell asks again every few milliseconds.
    pub fn poll_stall(&mut self) -> Option<Stall> {
        let stall = self.stall();

        if stall == Some(Stall::Window) {
            if !self.stalling {
                self.stats.stalls += 1;
            }
            self.stalling = true;
            self.controller.note_stall();
        } else {
            self.stalling = false;
        }

        stall
    }

    /// Simulates one tick with the local `sample` (the held buttons and axes the player has now).
    ///
    /// # Errors
    ///
    /// A [`NetError::Sim`] when the simulation fails; the session must be discarded afterwards.
    pub fn step(
        &mut self,
        env: &Env<'_>,
        now_ms: u32,
        sample: ClientInput,
    ) -> Result<StepOutcome, NetError> {
        if self.is_observer() {
            return Err(NetError::Setup("an observer has no seat to step"));
        }
        let next = self
            .state
            .tick
            .checked_add(1)
            .ok_or(crate::SimError::TimeOverflow)?;

        if let Some(stall) = self.poll_stall() {
            return Ok(StepOutcome::Stalled(stall));
        }
        self.stamp_local(next, sample);
        self.stamp_commands();
        let used = self.desired(next);

        if !self.remote_known(next) {
            self.stats.predicted += 1;
        }
        self.copier.copy(&mut self.prev, &self.state);
        let outcomes = self.simulate(env, next, used.split_at(self.order.len()).0)?;
        let events = self.take_tick_events();

        self.ring.save(&self.state);
        self.records.push_back(Record {
            tick: next,
            hash: state_hash(&self.state),
            events,
            used,
            outcomes,
        });
        self.advance_confirmed();
        if self.controller.due(next) {
            self.controller.evaluate(now_ms, next);
        }

        Ok(StepOutcome::Advanced)
    }

    /// Moves queued local sandbox commands onto the newest stamped tick, when the peer has not been sent that tick's
    /// frame yet (a frame never travels twice with different commands); otherwise they wait for the next step.
    fn stamp_commands(&mut self) {
        let tick = self.stamped_through;

        if self.queued.is_empty()
            || self
                .peers
                .iter()
                .any(|peer| peer.live() && peer.last_sent.is_some_and(|sent| sent.stamped >= tick))
        {
            return;
        }
        let already = commands_at(&self.local_commands, tick).len();

        for _ in already..COMMANDS_PER_TICK {
            let Some(command) = self.queued.pop_front() else {
                break;
            };

            self.local_commands.push((tick, command));
        }
    }

    /// Runs `tick` with `used`, then the sandbox commands of that tick in client order, then the departures that land
    /// on it in client order (`respawn::leave_client`). Returns the outcomes of the local client's commands.
    fn simulate(
        &mut self,
        env: &Env<'_>,
        tick: u32,
        used: &[ClientInput],
    ) -> Result<Vec<String>, NetError> {
        fill(&mut self.tick_inputs, tick, used);
        tick_with(
            env.content,
            &mut self.state,
            &self.tick_inputs,
            env.world,
            env.projectiles,
            &mut self.tick_buffers,
        )?;
        let mut outcomes = Vec::new();

        if self.is_sandbox() {
            self.simulate_commands(env, tick, &mut outcomes);
        }
        for index in 0..self.peers.len() {
            let Some(id) = self.peers.get(index).and_then(|peer| {
                (peer.presence.departure()?.checked_add(1) == Some(tick)).then_some(peer.id)
            }) else {
                continue;
            };

            crate::tick::apply_leave_client(
                env.content,
                &mut self.state,
                env.world,
                &mut self.tick_buffers,
                id,
            )?;
        }
        Ok(outcomes)
    }

    /// Applies the sandbox commands of `tick` in client order, pushing the outcomes of the local client's.
    fn simulate_commands(&mut self, env: &Env<'_>, tick: u32, outcomes: &mut Vec<String>) {
        for index in 0..self.order.len() {
            let Some(id) = self.order.get(index).copied() else {
                break;
            };
            let local = id == self.local;
            let commands = if local {
                commands_at(&self.local_commands, tick)
            } else {
                self.peers
                    .iter()
                    .find(|peer| peer.id == id)
                    .map_or(&[][..], |peer| commands_at(&peer.commands, tick))
            };

            for (_, command) in commands {
                // T-183: a refused command changes nothing it has not checked; both peers refuse it alike.
                let result = crate::tick::apply_debug_command(
                    env.content,
                    &mut self.state,
                    env.world,
                    &mut self.tick_buffers,
                    command,
                );

                if local {
                    outcomes
                        .push(result.map_or_else(|error| error.to_string(), |()| String::new()));
                }
            }
        }
    }

    /// Takes the peer's message: its inputs, its acknowledgement, its hashes and its delay signals.
    ///
    /// # Errors
    ///
    /// A [`NetError::Sim`] when a rollback fails; the session must be discarded afterwards.
    pub fn receive(
        &mut self,
        env: &Env<'_>,
        now_ms: u32,
        message: &NetMessage,
    ) -> Result<(), NetError> {
        self.receive_from(env, self.only_peer()?, now_ms, message)
    }

    /// Accepts only the inputs owned by the authenticated sender slot.
    ///
    /// # Errors
    /// Returns a setup error for an unknown peer, or a simulation error if reconciliation fails.
    pub fn receive_from(
        &mut self,
        env: &Env<'_>,
        id: u8,
        now_ms: u32,
        message: &NetMessage,
    ) -> Result<(), NetError> {
        let sandbox = self.is_sandbox();
        let peer = self
            .peers
            .iter_mut()
            .find(|peer| peer.id == id)
            .ok_or(NetError::Setup("unknown peer slot"))?;
        if !peer.live() {
            // A departed client's last inputs came with its departure.
            return Ok(());
        }
        self.stats.received += 1;
        self.controller.on_message(id, now_ms, message);
        // A receiver rebuilt from a checkpoint can legitimately acknowledge less than before.
        peer.ack = message.ack.min(self.stamped_through);
        if !sandbox && !message.commands.is_empty() {
            // A normal match never takes a debug command from a peer.
            self.stats.rejected += 1;
        }
        for frame in &message.frames {
            let valid = frame.tick > self.confirmed
                && frame.tick <= self.confirmed.saturating_add(MAX_AHEAD)
                && matches!(frame.inputs.as_slice(), [only] if only.client_id == id);

            match (valid, frame.inputs.first()) {
                (true, Some(input)) if !peer.inputs.contains(frame.tick) => {
                    peer.inputs.insert(frame.tick, *input);
                    if sandbox {
                        accept_commands(
                            &mut peer.commands,
                            &mut self.commands_dirty,
                            self.state.tick,
                            frame.tick,
                            &message.commands,
                        );
                    }
                }
                (false, _) if frame.tick > self.confirmed => self.stats.rejected += 1,
                _ => {}
            }
        }
        peer.extend_contiguous();
        self.reconcile(env)?;
        self.advance_confirmed();
        for (tick, hash) in &message.hashes {
            self.check_hash(id, *tick, *hash);
        }

        Ok(())
    }

    /// Re-simulates from the first unconfirmed tick whose inputs are no longer the best known.
    fn reconcile(&mut self, env: &Env<'_>) -> Result<(), NetError> {
        let changed = self
            .records
            .iter()
            .find(|record| record.used != self.desired(record.tick))
            .map(|record| record.tick);
        let commanded = self
            .commands_dirty
            .take()
            .filter(|tick| *tick > self.confirmed && *tick <= self.state.tick);
        let first = match (changed, commanded) {
            (Some(one), Some(other)) => Some(one.min(other)),
            (one, other) => one.or(other),
        };

        if let Some(tick) = first {
            self.resimulate(env, tick)?;
        }

        Ok(())
    }

    /// Restores the state before `from` and runs every tick up to the latest again with the best known inputs.
    fn resimulate(&mut self, env: &Env<'_>, from: u32) -> Result<(), NetError> {
        let latest = self.state.tick;
        let depth = latest - from + 1;
        let before = from - 1;

        self.ring.restore(before, &mut self.state)?;
        for tick in from..=latest {
            let used = self.desired(tick);
            let outcomes = self.simulate(env, tick, used.split_at(self.order.len()).0)?;
            let events = self.take_tick_events();
            let hash = state_hash(&self.state);
            let base = self.records.front().map_or(tick, |record| record.tick);
            let index = usize::try_from(tick - base).unwrap_or(usize::MAX);

            self.ring.save(&self.state);
            let replaced = match self.records.get_mut(index) {
                Some(record) => {
                    core::mem::replace(
                        record,
                        Record {
                            tick,
                            hash,
                            events,
                            used,
                            outcomes,
                        },
                    )
                    .events
                }
                None => events,
            };

            self.give_back_events(replaced);
        }
        self.ring.restore(latest - 1, &mut self.prev)?;
        self.stats.rollbacks += 1;
        self.stats.resimulated += depth;
        self.stats.max_depth = self.stats.max_depth.max(depth);
        self.controller.note_rollback(depth);

        Ok(())
    }

    /// Moves the events of the tick just run out of the tick's buffers into spare storage, without copying them; the
    /// buffers keep the emptied storage for the next tick.
    fn take_tick_events(&mut self) -> Vec<TickEvent> {
        let mut events = self.spare_events.pop().unwrap_or_default();

        core::mem::swap(&mut events, &mut self.tick_buffers.events);
        events
    }

    /// Returns the text of `events` (a replaced record's) to the tick's pool and keeps their storage as a spare.
    fn give_back_events(&mut self, mut events: Vec<TickEvent>) {
        for event in events.drain(..) {
            self.tick_buffers.recycle_event(event.kind);
        }
        self.spare_events.push(events);
    }

    /// Confirms every leading tick whose inputs are all real, then drops what is no longer needed.
    fn advance_confirmed(&mut self) {
        while self.confirmed < self.state.tick && self.remote_known(self.confirmed + 1) {
            let Some(record) = self.records.pop_front() else {
                break;
            };

            self.confirmed = record.tick;
            self.hash_log.push((record.tick, record.hash));
            if self.hash_log.len() > HASH_LOG_CAP {
                drop(self.hash_log.drain(..HASH_LOG_CAP / 2));
            }
            for (runs, input) in self.history.iter_mut().zip(&record.used) {
                if runs.last().is_none_or(|(_, last)| last != input) {
                    runs.push((record.tick, *input));
                }
            }
            if let Some(recorder) = self.recorder.as_mut() {
                recorder.record(
                    record.tick,
                    record.hash,
                    record.used.split_at(self.order.len()).0,
                );
            }
            self.commands_done += record.outcomes.len();
            if let Some(last) = record.outcomes.last() {
                last.clone_into(&mut self.command_refusal);
            }
            if self.is_sandbox() {
                self.record_commands(record.tick);
            }
            let mut events = record.events;

            self.confirmed_events.append(&mut events);
            self.spare_events.push(events);
            #[cfg(test)]
            if self.test_logs {
                self.confirmed_log.push(TickInputs {
                    tick: record.tick,
                    inputs: record.used.split_at(self.order.len()).0.to_vec(),
                });
            }
            if record.tick % HASH_EVERY == 0 {
                self.checkpoints
                    .push_back((record.tick, record.hash ^ self.salt));
                while self.checkpoints.len() > MAX_HASHES {
                    let _ = self.checkpoints.pop_front();
                }
                for index in 0..self.peers.len() {
                    if let Some(remote) = self
                        .peers
                        .get_mut(index)
                        .and_then(|peer| peer.hashes.remove(record.tick))
                    {
                        self.compare(record.tick, record.hash ^ self.salt, remote);
                    }
                }
            }
        }
        let mut floor = self.confirmed;
        let confirmed = self.confirmed;
        let sandbox = self.is_sandbox();

        for peer in &mut self.peers {
            peer.contiguous = peer.contiguous.max(confirmed);
            peer.inputs.retain_from(confirmed);
            if sandbox {
                peer.commands.retain(|(tick, _)| *tick > confirmed);
            }
            if peer.live() {
                floor = floor.min(peer.ack);
            }
        }
        self.local_inputs.retain_from(floor);
        if sandbox {
            self.local_commands.retain(|(tick, _)| *tick >= floor);
        }
    }

    /// Moves the sandbox commands of confirmed `tick` into the command history (and the test log), in client order.
    fn record_commands(&mut self, tick: u32) {
        for index in 0..self.order.len() {
            let Some(id) = self.order.get(index).copied() else {
                break;
            };
            let held = if id == self.local {
                &self.local_commands
            } else {
                self.peers
                    .iter()
                    .find(|peer| peer.id == id)
                    .map_or(&[][..], |peer| peer.commands.as_slice())
            };

            for (at, command) in commands_at(held, tick) {
                self.command_history.push((*at, id, command.clone()));
                #[cfg(test)]
                self.command_log.push((*at, id, command.clone()));
            }
        }
    }

    /// Checks the peer's checkpoint hash against ours, or keeps it until our tick is confirmed.
    fn check_hash(&mut self, id: u8, tick: u32, remote: u64) {
        match self
            .hash_log
            .binary_search_by_key(&tick, |(logged, _)| *logged)
        {
            Ok(index) => {
                if let Some((_, local)) = self.hash_log.get(index).copied() {
                    self.compare(tick, local ^ self.salt, remote);
                }
            }
            Err(_) if tick > self.confirmed => {
                if let Some(peer) = self
                    .peers
                    .iter_mut()
                    .find(|p| p.id == id && p.hashes.len() < MAX_PENDING_HASHES)
                {
                    peer.hashes.insert(tick, remote);
                }
            }
            Err(_) => {}
        }
    }

    /// Records a checkpoint mismatch.
    fn compare(&mut self, tick: u32, local: u64, remote: u64) {
        if local != remote && self.desync.is_none() {
            self.desync = Some(Desync {
                tick,
                local,
                remote,
            });
            botzin_log::logger::error(
                "sim.net",
                "desync",
                &[Value::Map(vec![
                    ("tick".to_owned(), Value::Int(i64::from(tick))),
                    ("local".to_owned(), Value::Str(format!("{local:016x}"))),
                    ("remote".to_owned(), Value::Str(format!("{remote:016x}"))),
                ])],
            );
        }
    }

    /// The message to send now, or `None` when there is nothing new and the heartbeat is not due.
    pub fn outgoing(&mut self, now_ms: u32) -> Option<NetMessage> {
        self.outgoing_to(self.only_peer().ok()?, now_ms)
    }

    /// Produces input retransmissions and timing feedback for one receiver.
    pub fn outgoing_to(&mut self, id: u8, now_ms: u32) -> Option<NetMessage> {
        let sandbox = self.is_sandbox();
        let peer = self
            .peers
            .iter_mut()
            .find(|peer| peer.id == id && peer.live())?;
        let ack = peer.contiguous;
        let due = peer.last_sent.is_none_or(|sent| {
            sent.stamped != self.stamped_through
                || sent.ack != ack
                || now_ms.saturating_sub(sent.at_ms) >= HEARTBEAT_MS
        });

        if !due {
            return None;
        }
        let first = peer.ack + 1;
        let mut last = self.stamped_through.min(
            peer.ack
                .saturating_add(u32::try_from(MAX_FRAMES).unwrap_or(100)),
        );
        let mut commands = Vec::new();

        if sandbox {
            // Every command of a carried tick goes with its frame, so stop before a tick whose commands do not fit.
            for tick in first..=last {
                let before = commands.len();
                if tick <= self.confirmed && self.local_inputs.get(tick).is_none() {
                    let start = self
                        .command_history
                        .partition_point(|(at, _, _)| *at < tick);
                    commands.extend(
                        self.command_history
                            .get(start..)
                            .unwrap_or_default()
                            .iter()
                            .take_while(|(at, _, _)| *at == tick)
                            .filter(|(_, client, _)| *client == self.local)
                            .map(|(at, _, command)| (*at, command.clone())),
                    );
                } else {
                    commands.extend_from_slice(commands_at(&self.local_commands, tick));
                }
                if commands.len() > MAX_COMMANDS {
                    commands.truncate(before);
                    last = tick - 1;
                    break;
                }
            }
        }
        let frames = (first..=last)
            .filter_map(|tick| {
                let input = self.local_inputs.get(tick).copied().or_else(|| {
                    if tick > self.confirmed {
                        return None;
                    }
                    let column = self.order.iter().position(|id| *id == self.local)?;
                    let runs = self.history.get(column)?;
                    let end = runs.partition_point(|(at, _)| *at <= tick);
                    runs.get(end.checked_sub(1)?).map(|(_, input)| *input)
                })?;
                Some(TickInputs {
                    tick,
                    inputs: vec![input],
                })
            })
            .collect();
        let targets = self.controller.own_targets();

        peer.seq = peer.seq.wrapping_add(1);
        peer.last_sent = Some(SentMark {
            at_ms: now_ms,
            stamped: self.stamped_through,
            ack,
        });

        Some(NetMessage {
            seq: peer.seq,
            sent: now_ms,
            echo: self.controller.echo_for(id, now_ms),
            delay: self.applied_delay,
            rise: targets.rise,
            fall: targets.fall,
            ack,
            hashes: self.checkpoints.iter().copied().collect(),
            frames,
            commands,
        })
    }
}

/// Keeps the peer's commands of a frame just accepted for `tick`, marking the tick for re-simulation when it
/// already ran without them (`state_tick` is the latest simulated tick).
fn accept_commands(
    held: &mut Vec<(u32, DebugCommand)>,
    dirty: &mut Option<u32>,
    state_tick: u32,
    tick: u32,
    commands: &[(u32, DebugCommand)],
) {
    let mut any = false;
    let at = held.partition_point(|(kept, _)| *kept <= tick);

    for (offset, (_, command)) in commands.iter().filter(|(at, _)| *at == tick).enumerate() {
        held.insert(at + offset, (tick, command.clone()));
        any = true;
    }
    if any && tick <= state_tick {
        *dirty = Some(dirty.map_or(tick, |kept| kept.min(tick)));
    }
}

/// The commands of `tick` in a tick-ascending command list.
fn commands_at(commands: &[(u32, DebugCommand)], tick: u32) -> &[(u32, DebugCommand)] {
    let start = commands.partition_point(|(at, _)| *at < tick);
    let end = commands.partition_point(|(at, _)| *at <= tick);

    commands.get(start..end).unwrap_or_default()
}

/// A signed header's seats agree with the session: one per human client, valid and distinct keys, a committed level
/// of 1 to 3, a non-empty account id when there is one, and a commit-reveal that gives the header's seed. An
/// unsigned header (no seats) passes.
///
/// # Errors
///
/// [`NetError::Setup`] naming the first failure.
// INV-NET-007, INV-NET-009, ADR 0062
fn check_seats(header: &ReplayHeader, clients: usize) -> Result<(), NetError> {
    use super::integrity::{check_seed, key_is_valid};

    let seats = &header.seats;

    if seats.is_empty() {
        return Ok(());
    }
    if seats.len() != clients {
        return Err(NetError::Setup(
            "a signed replay names one seat per human client",
        ));
    }
    for (index, seat) in seats.iter().enumerate() {
        if !key_is_valid(&seat.key) {
            return Err(NetError::Setup(
                "a seat key is not a valid Ed25519 public key",
            ));
        }
        if seats
            .iter()
            .skip(index + 1)
            .any(|other| other.key == seat.key)
        {
            return Err(NetError::Setup("two seats share a key"));
        }
        if !(1..=3).contains(&seat.level) {
            return Err(NetError::Setup("a seat's committed level is not 1 to 3"));
        }
        if seat.account.as_deref() == Some("") {
            return Err(NetError::Setup("a seat's account id is empty"));
        }
    }
    check_seed(seats, header.seed)
        .map_err(|_| NetError::Setup("the seed is not the commit-reveal of the seats"))
}
