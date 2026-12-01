//! The simulation a re-simulation runs: one trait, two engines.
//!
//! - [`NativeEngine`] links the sim crate (`botzin_sim::ffi::Session`) and ticks it in place; the
//!   `.wasm` validator entry is this engine compiled to WebAssembly, so its build id is the hash of the shipped
//!   sim `.wasm` it was built with ([`BUILD_ID`]).
//! - `WasmEngine` (`host.rs`, host builds only) loads the shipped sim `.wasm` itself, named by its hash, and
//!   drives its exports (`botzin_sim_*`), including `botzin_sim_state_hash`.
//!
//! Both are driven the same way by [`crate::validate::validate`]: `create`, then one `step` per tick and a
//! `state_hash` at each checkpoint. A step allocates nothing on the validator's side: the inputs are written
//! into storage reserved up front.

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_sim::ffi::Session;

use crate::content_image;
use crate::docs::Documents;
use crate::verdict::{Outcome, SeatFacts};

/// The build id of the sim compiled into this validator: the `SHA-256` of the shipped `botzin_sim.wasm`, computed
/// by `build.rs` (`unset` when `packages/sim/dist/botzin_sim.wasm` did not exist, which no replay names).
pub const BUILD_ID: &str = env!("BOTZIN_SIM_BUILD");

/// The creation error code for a content document that is neither a content pack's JSON nor its image: the sim's own
/// code for content that is not a pack (`botzin_sim::ffi`, `CONTENT_JSON`).
pub const CONTENT_UNREADABLE: u32 = 1;

/// A simulation a replay can be re-run on.
pub trait Engine {
    /// The hash that names this sim build; a replay's `header.build.sim` must equal it.
    fn build_id(&self) -> &str;

    /// Starts the match from the derived documents and the setup JSON. The content document is the pack's JSON or its
    /// image ([`crate::content_image`]).
    ///
    /// # Errors
    ///
    /// The sim's creation error code.
    fn create(&mut self, docs: &Documents<'_>, setup: &[u8]) -> Result<(), u32>;

    /// Milliseconds per tick of the content, 0 before [`Engine::create`].
    fn tick_ms(&mut self) -> u32;

    /// Advances to tick `tick` with both clients' inputs (in client order).
    ///
    /// # Errors
    ///
    /// The sim's error code.
    fn step(&mut self, tick: u32, inputs: &[ClientInput; 2]) -> Result<(), u32>;

    /// Removes client `client` right after the tick just stepped: a replay's agreed departure (T-528).
    ///
    /// # Errors
    ///
    /// The sim's error code.
    fn leave(&mut self, client: u8) -> Result<(), u32>;

    /// The desync hash of the latest state.
    fn state_hash(&mut self) -> u64;

    /// The match result from the engine's own state, when it can read it.
    fn outcome(&mut self, ticks: u32) -> Outcome;

    /// Appends everything the engine needs to go on from the latest tick on another instance (T-530): the sim state
    /// and what the engine itself carries between ticks. Equal states write equal bytes.
    ///
    /// # Errors
    ///
    /// Why the state cannot be written; an engine that cannot persist its state says so (the default).
    fn export_state(&mut self, out: &mut Vec<u8>) -> Result<(), &'static str> {
        let _ = out;
        Err("this engine cannot persist its state")
    }

    /// Replaces the latest state with one [`Engine::export_state`] wrote, on an engine created from the same documents
    /// and setup (T-530).
    ///
    /// # Errors
    ///
    /// Why the bytes are not a state of this engine; the engine must then be dropped.
    fn import_state(&mut self, bytes: &[u8]) -> Result<(), &'static str> {
        let _ = bytes;
        Err("this engine cannot persist its state")
    }
}

/// The sim linked into this binary.
pub struct NativeEngine {
    /// The build id replays must name.
    build: String,
    /// The match, once created.
    session: Option<Session>,
    /// The inputs of the next tick, reused every tick.
    scratch: TickInputs,
    /// One bit per client id that was the turn's `FireClient` on some re-simulated tick (ADR 0062, Decision 1).
    fired: [u64; 4],
}

impl core::fmt::Debug for NativeEngine {
    /// The build id only.
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        out.debug_struct("NativeEngine")
            .field("build", &self.build)
            .finish_non_exhaustive()
    }
}

impl NativeEngine {
    /// An engine whose build id is `build`.
    #[must_use]
    pub fn new(build: &str) -> Self {
        let neutral = |client_id| ClientInput {
            client_id,
            axes: [0.0; 3],
            yaw: 0.0,
            pitch: 0.0,
            fire: false,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: None,
        };

        Self {
            build: build.to_owned(),
            session: None,
            scratch: TickInputs {
                tick: 0,
                inputs: vec![neutral(0), neutral(1)],
            },
            fired: [0; 4],
        }
    }

    /// The engine the `.wasm` entry uses: [`BUILD_ID`].
    #[must_use]
    pub fn embedded() -> Self {
        Self::new(BUILD_ID)
    }
}

impl Engine for NativeEngine {
    /// The id given to [`NativeEngine::new`].
    fn build_id(&self) -> &str {
        &self.build
    }

    /// Builds the re-simulation's [`Session`] ([`Session::create_replay`]) over the documents, from the pack the content
    /// image holds or the content JSON parses to.
    fn create(&mut self, docs: &Documents<'_>, setup: &[u8]) -> Result<(), u32> {
        let pack = if content_image::is_image(docs.content) {
            content_image::decode(docs.content).ok()
        } else {
            serde_json::from_slice(docs.content).ok()
        };
        let pack = pack.ok_or(CONTENT_UNREADABLE)?;
        let session = Session::create_replay(pack, docs.terrain, setup, docs.shapes);

        match session.error() {
            0 => {
                self.session = Some(session);
                self.fired = [0; 4];
                Ok(())
            }
            code => Err(code),
        }
    }

    /// The content's tick length.
    fn tick_ms(&mut self) -> u32 {
        self.session.as_ref().map_or(0, Session::tick_ms)
    }

    /// One in-place tick ([`Session::replay_step`]); allocates nothing once warm.
    fn step(&mut self, tick: u32, inputs: &[ClientInput; 2]) -> Result<(), u32> {
        let Some(session) = self.session.as_mut() else {
            return Err(9);
        };

        self.scratch.tick = tick;
        for (slot, input) in self.scratch.inputs.iter_mut().zip(inputs) {
            *slot = *input;
        }
        match session.replay_step(&self.scratch) {
            0 => {
                // A seat fired when it became the turn's `FireClient` (`turn::on_start_fire`); read every tick so
                // a shot whose turn ends in the same tick is still seen. Allocates nothing.
                if let Some(id) = session.state().and_then(|state| state.turn.fire_client)
                    && let Some(word) = self.fired.get_mut(usize::from(id / 64))
                {
                    *word |= 1 << (id % 64);
                }
                Ok(())
            }
            code => Err(code),
        }
    }

    /// [`Session::replay_leave`].
    fn leave(&mut self, client: u8) -> Result<(), u32> {
        let Some(session) = self.session.as_mut() else {
            return Err(9);
        };

        match session.replay_leave(client) {
            0 => Ok(()),
            code => Err(code),
        }
    }

    /// [`Session::state_hash`].
    fn state_hash(&mut self) -> u64 {
        self.session.as_ref().map_or(0, Session::state_hash)
    }

    /// The winner, the scores and each human seat's end-of-match values of the final state.
    // ADR 0062
    fn outcome(&mut self, ticks: u32) -> Outcome {
        let final_hash = self.state_hash();
        let state = self.session.as_ref().and_then(Session::state);
        let fired = |id: u8| {
            self.fired
                .get(usize::from(id / 64))
                .is_some_and(|word| word & (1 << (id % 64)) != 0)
        };

        Outcome {
            ticks,
            final_hash,
            winner_team: state.and_then(|state| state.winner_team),
            scores: state.map_or_else(Vec::new, |state| {
                state
                    .clients
                    .iter()
                    .map(|client| (client.id, client.score))
                    .collect()
            }),
            signed: false,
            round: state.map_or(0, |state| state.turn.round_num),
            bots_per_client: state.map_or(0, |state| state.settings.players_per_client),
            cpu_seats: state.map_or(0, |state| {
                let cpus = botzin_sim::report::end_report(state)
                    .iter()
                    .filter(|report| report.cpu)
                    .count();

                u32::try_from(cpus).unwrap_or(u32::MAX)
            }),
            seats: state.map_or_else(Vec::new, |state| {
                botzin_sim::report::end_report(state)
                    .into_iter()
                    .filter(|report| !report.cpu)
                    .map(|report| SeatFacts {
                        client: report.client,
                        team: report.team,
                        account: None,
                        level: 0,
                        kills: report.kills,
                        alive: report.alive,
                        dropped: report.dropped,
                        won: report.won,
                        fired: fired(report.client),
                    })
                    .collect()
            }),
        }
    }

    /// The `fired` words and the state hash (little-endian), then the [`botzin_game_schema::state::MatchState`] as
    /// `MessagePack` with named fields: self-describing, so the state's optional fields round-trip, and every float
    /// is written with its exact bits. The state is the whole rollback state (ADR 0006), so a session created from the
    /// same documents and setup and given it steps on exactly as this one would (T-530).
    // ADR 0062
    fn export_state(&mut self, out: &mut Vec<u8>) -> Result<(), &'static str> {
        let session = self.session.as_ref().ok_or("no match")?;
        let state = session.state().ok_or("no match")?;

        for word in self.fired {
            out.extend_from_slice(&word.to_le_bytes());
        }
        out.extend_from_slice(&session.state_hash().to_le_bytes());
        rmp_serde::encode::write_named(out, state).map_err(|_| "the state does not encode")
    }

    /// Reads what [`Self::export_state`] wrote, installs the state ([`Session::replay_restore`]) and checks that its
    /// hash is the one written with it.
    fn import_state(&mut self, bytes: &[u8]) -> Result<(), &'static str> {
        let session = self.session.as_mut().ok_or("no match")?;
        let (words, rest) = bytes.split_at_checked(STATE_HEAD).ok_or("short state")?;
        let (words, _) = words.as_chunks::<8>();
        let mut fired = [0_u64; 4];

        for (word, chunk) in fired.iter_mut().zip(words) {
            *word = u64::from_le_bytes(*chunk);
        }
        let hash = words
            .get(4)
            .map(|chunk| u64::from_le_bytes(*chunk))
            .ok_or("short state")?;
        let state = rmp_serde::from_slice(rest).map_err(|_| "the state does not decode")?;

        if session.replay_restore(state) != 0 {
            return Err("the session refused the state");
        }
        if session.state_hash() != hash {
            return Err("the state hash differs");
        }
        self.fired = fired;
        Ok(())
    }
}

/// Bytes before the `MessagePack` state in [`NativeEngine`]'s exported state: four `fired` words and the state hash.
const STATE_HEAD: usize = 4 * 8 + 8;

/// The most bytes one tick's inputs take in [`encode_inputs`].
pub const INPUT_BYTES: usize = 256;

/// A writer over a fixed buffer; it never grows, and a write past the end is a no-op that flags overflow.
struct Out<'a> {
    /// The buffer.
    buffer: &'a mut [u8; INPUT_BYTES],
    /// Bytes written.
    len: usize,
    /// A write did not fit.
    overflow: bool,
}

impl Out<'_> {
    /// Appends bytes.
    fn put(&mut self, bytes: &[u8]) {
        let end = self.len + bytes.len();

        match self.buffer.get_mut(self.len..end) {
            Some(target) => {
                target.copy_from_slice(bytes);
                self.len = end;
            }
            None => self.overflow = true,
        }
    }

    /// A string of up to 31 bytes (`fixstr`).
    fn text(&mut self, text: &str) {
        let length = u8::try_from(text.len()).unwrap_or(0);

        self.put(&[0xa0 | length]);
        self.put(text.as_bytes());
    }

    /// A float32 as the float64 with the same value.
    fn float(&mut self, number: f32) {
        self.put(&[0xcb]);
        self.put(&f64::from(number).to_be_bytes());
    }

    /// An unsigned byte.
    fn byte(&mut self, number: u8) {
        self.put(&[0xcc, number]);
    }

    /// A boolean.
    fn flag(&mut self, flag: bool) {
        self.put(&[if flag { 0xc3 } else { 0xc2 }]);
    }
}

/// Writes one tick's `TickInputs` (`{ tick, inputs: [ { clientId, axes, yaw, pitch, fire, jump, equipSlot } ... ] }`,
/// `botzin-input-codec`) as `MessagePack` into `buffer` without allocating; returns the length, or `None` when
/// it does not fit. Floats are always written as `float64`, which the sim's decoder accepts for any value the
/// codec would shrink to an integer.
#[must_use]
pub fn encode_inputs(
    tick: u32,
    inputs: &[ClientInput; 2],
    buffer: &mut [u8; INPUT_BYTES],
) -> Option<usize> {
    let mut out = Out {
        buffer,
        len: 0,
        overflow: false,
    };

    out.put(&[0x82]);
    out.text("tick");
    out.put(&[0xce]);
    out.put(&tick.to_be_bytes());
    out.text("inputs");
    out.put(&[0x92]);
    for input in inputs {
        out.put(&[0x87 + u8::from(input.first_person) + u8::from(input.free_look)]);
        out.text("clientId");
        out.byte(input.client_id);
        out.text("axes");
        out.put(&[0x93]);
        for axis in input.axes {
            out.float(axis);
        }
        out.text("yaw");
        out.float(input.yaw);
        out.text("pitch");
        out.float(input.pitch);
        out.text("fire");
        out.flag(input.fire);
        out.text("jump");
        out.flag(input.jump);
        for (field, held) in [
            ("firstPerson", input.first_person),
            ("freeLook", input.free_look),
        ] {
            if held {
                out.text(field);
                out.flag(true);
            }
        }
        out.text("equipSlot");
        match input.equip_slot {
            Some(slot) => out.byte(slot),
            None => out.put(&[0xc0]),
        }
    }
    (!out.overflow).then_some(out.len)
}
