//! What a local (solo) run keeps so an observer can follow it with the data a rollback match already exchanges: the
//! hand-over of [`super::resume`] and the per-seat input messages of [`super::message`]. Nothing here is a format of its
//! own, and nothing is written while a tick runs beyond comparing each client's input with its last run.
//!
//! The run's confirmed history is the same change runs a [`super::NetSession`] keeps (`first tick, input`, one list per
//! client in client order, a repeated input costs nothing); [`SoloHistory::resume`] writes them as a [`Resume`] with the
//! run as author and every tick confirmed, and [`SoloHistory::frames`] writes the message a player seat would have sent
//! for the ticks after `since`. A local run has no departures; a sandbox run's operator commands go with the first
//! client, the one that owns the console.

use botzin_game_schema::input::{ClientInput, DebugCommand, TickInputs};
use botzin_game_schema::state::MatchState;

use super::error::NetError;
use super::message::{MAX_COMMANDS, MAX_FRAMES, NetMessage, encode_message};
use super::resume::{Resume, encode_resume};
use crate::hash::state_hash;

/// Change runs the history reserves up front, shared by the clients.
const RUNS: usize = 16_384;

/// A client's input when a tick carried none for it.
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

/// The inputs and operator commands of every tick a local run played.
#[derive(Debug)]
pub struct SoloHistory {
    /// Client ids in client order.
    order: Vec<u8>,
    /// The tick the run started at.
    base: u32,
    /// The last tick recorded.
    tick: u32,
    /// The inputs as change runs `(first tick, input)`, one list per client in client order.
    runs: Vec<Vec<(u32, ClientInput)>>,
    /// The operator commands `(tick, client, command)` in the order applied (sandbox runs only).
    commands: Vec<(u32, u8, DebugCommand)>,
}

impl SoloHistory {
    /// A history of a run that starts at `initial`.
    #[must_use]
    pub fn new(initial: &MatchState) -> Self {
        // People only: a CPU seat's inputs are the simulation's own on every replay (ADR 0061).
        let order = crate::cpu::human_ids(initial);
        let share = RUNS / order.len().max(1);

        Self {
            runs: order.iter().map(|_| Vec::with_capacity(share)).collect(),
            order,
            base: initial.tick,
            tick: initial.tick,
            commands: Vec::new(),
        }
    }

    /// The tick the run started at.
    #[must_use]
    pub const fn base_tick(&self) -> u32 {
        self.base
    }

    /// The client ids in client order.
    #[must_use]
    pub fn clients(&self) -> &[u8] {
        &self.order
    }

    /// Records the tick `tick` that ran with `inputs` (a client without one ran neutral) and then `commands`.
    pub fn record(&mut self, tick: u32, inputs: &[ClientInput], commands: &[DebugCommand]) {
        for (runs, id) in self.runs.iter_mut().zip(&self.order) {
            let input = inputs
                .iter()
                .find(|input| input.client_id == *id)
                .copied()
                .unwrap_or_else(|| neutral(*id));

            if runs.last().is_none_or(|(_, last)| *last != input) {
                runs.push((tick, input));
            }
        }
        if let Some(owner) = self.order.first() {
            self.commands.extend(
                commands
                    .iter()
                    .map(|command| (tick, *owner, command.clone())),
            );
        }
        self.tick = tick;
    }

    /// The hand-over of the run as it stands: every recorded tick confirmed, with `state` (the run's latest) hashed.
    /// `sandbox` says whether the run is one, as a [`Resume`] must.
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when it does not encode.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn resume(&self, state: &MatchState, sandbox: bool) -> Result<Vec<u8>, NetError> {
        encode_resume(&Resume {
            tick: self.tick,
            hash: if self.tick > self.base {
                state_hash(state)
            } else {
                0
            },
            from: self.order.first().copied().unwrap_or(0),
            runs: self.runs.clone(),
            pending: vec![Vec::new(); self.order.len()],
            gone: Vec::new(),
            commands: sandbox.then(|| self.commands.clone()),
        })
    }

    /// The message seat `seat` would send for the ticks after `since` (at most [`MAX_FRAMES`], and only as many as keep
    /// its commands within [`MAX_COMMANDS`]): its own inputs as frames, and its commands. `None` when nothing is newer.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for a seat the room does not have; [`NetError::Message`] when it does not encode.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn frames(&self, seat: u8, since: u32, sandbox: bool) -> Result<Option<Vec<u8>>, NetError> {
        let column = self
            .order
            .iter()
            .position(|id| *id == seat)
            .ok_or(NetError::Setup("unknown seat"))?;
        let runs = self.runs.get(column).map_or(&[][..], Vec::as_slice);
        let first = since.max(self.base).saturating_add(1);
        let last = self
            .tick
            .min(first.saturating_add(u32::try_from(MAX_FRAMES).unwrap_or(100) - 1));
        let mut cursor = runs
            .partition_point(|(start, _)| *start <= first)
            .saturating_sub(1);
        let mut frames = Vec::new();
        let mut commands = Vec::new();

        for tick in first..=last {
            while runs
                .get(cursor + 1)
                .is_some_and(|(start, _)| *start <= tick)
            {
                cursor += 1;
            }
            let Some((_, input)) = runs.get(cursor).filter(|(start, _)| *start <= tick) else {
                break;
            };
            let held: Vec<_> = if sandbox && column == 0 {
                self.commands
                    .iter()
                    .filter(|(at, _, _)| *at == tick)
                    .map(|(at, _, command)| (*at, command.clone()))
                    .collect()
            } else {
                Vec::new()
            };

            if commands.len() + held.len() > MAX_COMMANDS {
                break;
            }
            commands.extend(held);
            frames.push(TickInputs {
                tick,
                inputs: vec![*input],
            });
        }
        if frames.is_empty() {
            return Ok(None);
        }

        encode_message(&NetMessage {
            seq: last,
            sent: 0,
            echo: None,
            delay: 0,
            rise: 0,
            fall: 0,
            ack: 0,
            hashes: Vec::new(),
            frames,
            commands,
        })
        .map(Some)
    }
}
