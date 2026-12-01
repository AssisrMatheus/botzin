//! The shipped sim `.wasm`, run by `wasmtime` and named by its hash (ADR 0020, Decision 4: "the validator runs the
//! same `.wasm` artifact the clients ran").
//!
//! Library choice (T-135): `wasmtime` over `wasmi`. `wasmtime` is already pinned at `=50.0.1` with the same
//! features by `botzin-rollback-gate` and `botzin-determinism-spike`, so the workspace builds it once, and its
//! compiler (Cranelift) keeps the sim near native speed on Windows, Linux and macOS. `wasmi` is an interpreter:
//! smaller, but one to two orders of magnitude slower, which would put the 100x real-time bar at risk.
//!
//! The engine drives only the exports the shell uses (`botzin_sim_alloc`, `botzin_sim_create_with_shapes`,
//! `botzin_sim_error`, `botzin_sim_tick_ms`, `botzin_sim_step`, `botzin_sim_state_hash`, `botzin_sim_dealloc`,
//! `botzin_sim_free`), and `botzin_sim_replay_leave` for a replay with departures (T-528; a module without it
//! re-simulates only replays nobody left). Its id is the `SHA-256` of the module bytes.

use botzin_game_schema::input::ClientInput;
use wasmtime::{Engine as Runtime, Instance, Memory, Module, Store, TypedFunc};

use crate::content_image;
use crate::docs::{Documents, sha256_hex};
use crate::engine::{CONTENT_UNREADABLE, Engine, INPUT_BYTES, encode_inputs};
use crate::verdict::Outcome;

/// The code reported when the module traps or an export is missing.
const TRAP: u32 = 1000;

/// The arguments of `botzin_sim_create_with_shapes`: four (pointer, length) pairs.
type CreateArgs = (u32, u32, u32, u32, u32, u32, u32, u32);

/// A sim module compiled once, to be instantiated for every replay (compiling dominates a short replay).
pub struct WasmModule {
    /// The runtime that compiled it.
    runtime: Runtime,
    /// The compiled module.
    module: Module,
    /// The hash of the module's bytes.
    build: String,
}

impl WasmModule {
    /// Compiles the sim module `wasm`; its build id is the hash of those bytes.
    ///
    /// # Errors
    ///
    /// Why the module did not compile.
    pub fn compile(wasm: &[u8]) -> Result<Self, String> {
        let runtime = Runtime::default();
        let module = Module::new(&runtime, wasm).map_err(|error| error.to_string())?;

        Ok(Self {
            runtime,
            module,
            build: sha256_hex(wasm),
        })
    }

    /// The hash of the module's bytes.
    #[must_use]
    pub fn build_id(&self) -> &str {
        &self.build
    }
}

/// A sim `.wasm` instance.
pub struct WasmEngine {
    /// The module's hash.
    build: String,
    /// The store that owns the instance.
    store: Store<()>,
    /// The module's linear memory.
    memory: Memory,
    /// `botzin_sim_alloc`.
    alloc: TypedFunc<u32, u32>,
    /// `botzin_sim_dealloc`.
    dealloc: TypedFunc<(u32, u32), ()>,
    /// `botzin_sim_create_with_shapes`.
    create: TypedFunc<CreateArgs, u32>,
    /// `botzin_sim_error`.
    error: TypedFunc<u32, u32>,
    /// `botzin_sim_tick_ms`.
    tick_ms: TypedFunc<u32, u32>,
    /// `botzin_sim_step`.
    step: TypedFunc<(u32, u32, u32), u32>,
    /// `botzin_sim_state_hash`.
    hash: TypedFunc<u32, u64>,
    /// `botzin_sim_free`.
    free: TypedFunc<u32, ()>,
    /// `botzin_sim_replay_leave`, when the module exports it (T-528).
    leave: Option<TypedFunc<(u32, u32), u32>>,
    /// The session handle, once created.
    handle: Option<u32>,
    /// The input buffer inside the module, reused every tick.
    input: u32,
}

impl core::fmt::Debug for WasmEngine {
    /// The build id only.
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        out.debug_struct("WasmEngine")
            .field("build", &self.build)
            .finish_non_exhaustive()
    }
}

impl WasmEngine {
    /// Compiles and instantiates the sim module `wasm`; its build id is the hash of those bytes.
    ///
    /// # Errors
    ///
    /// Why the module did not load: it does not compile, imports something, or lacks an export.
    pub fn new(wasm: &[u8]) -> Result<Self, String> {
        Self::instantiate(&WasmModule::compile(wasm)?)
    }

    /// A fresh instance of a compiled sim module.
    ///
    /// # Errors
    ///
    /// Why the module did not instantiate: it imports something, or lacks an export.
    pub fn instantiate(compiled: &WasmModule) -> Result<Self, String> {
        let mut store = Store::new(&compiled.runtime, ());
        let instance =
            Instance::new(&mut store, &compiled.module, &[]).map_err(|error| error.to_string())?;
        let memory = instance
            .get_memory(&mut store, "memory")
            .ok_or("the sim module exports no memory")?;
        let named = |error: wasmtime::Error| error.to_string();
        let alloc = instance
            .get_typed_func(&mut store, "botzin_sim_alloc")
            .map_err(named)?;
        let dealloc = instance
            .get_typed_func(&mut store, "botzin_sim_dealloc")
            .map_err(named)?;
        let create = instance
            .get_typed_func(&mut store, "botzin_sim_create_with_shapes")
            .map_err(named)?;
        let error = instance
            .get_typed_func(&mut store, "botzin_sim_error")
            .map_err(named)?;
        let tick_ms = instance
            .get_typed_func(&mut store, "botzin_sim_tick_ms")
            .map_err(named)?;
        let step = instance
            .get_typed_func(&mut store, "botzin_sim_step")
            .map_err(named)?;
        let hash = instance
            .get_typed_func(&mut store, "botzin_sim_state_hash")
            .map_err(named)?;
        let free = instance
            .get_typed_func(&mut store, "botzin_sim_free")
            .map_err(named)?;
        let leave = instance
            .get_typed_func(&mut store, "botzin_sim_replay_leave")
            .ok();
        let input_len = u32::try_from(INPUT_BYTES).map_err(|error| error.to_string())?;
        let input = alloc.call(&mut store, input_len).map_err(named)?;

        Ok(Self {
            build: compiled.build.clone(),
            store,
            memory,
            alloc,
            dealloc,
            create,
            error,
            tick_ms,
            step,
            hash,
            free,
            leave,
            handle: None,
            input,
        })
    }

    /// Copies `bytes` into a fresh buffer of the module; returns its address and length.
    fn put(&mut self, bytes: &[u8]) -> Result<(u32, u32), u32> {
        let len = u32::try_from(bytes.len()).map_err(|_| TRAP)?;
        let ptr = self.alloc.call(&mut self.store, len).map_err(|_| TRAP)?;
        let at = usize::try_from(ptr).map_err(|_| TRAP)?;

        self.memory
            .write(&mut self.store, at, bytes)
            .map_err(|_| TRAP)?;
        Ok((ptr, len))
    }
}

impl Engine for WasmEngine {
    /// The hash of the module's bytes.
    fn build_id(&self) -> &str {
        &self.build
    }

    /// Hands the documents to the module and creates the session.
    fn create(&mut self, docs: &Documents<'_>, setup: &[u8]) -> Result<(), u32> {
        // The shipped sim reads the pack as JSON: a content image (T-530) is handed over as the JSON of its pack, which
        // parses to the same pack.
        let json = if content_image::is_image(docs.content) {
            let pack = content_image::decode(docs.content).map_err(|_| CONTENT_UNREADABLE)?;

            Some(serde_json::to_vec(&pack).map_err(|_| CONTENT_UNREADABLE)?)
        } else {
            None
        };
        let content = self.put(json.as_deref().unwrap_or(docs.content))?;
        let terrain = self.put(docs.terrain)?;
        let setup = self.put(setup)?;
        let shapes = self.put(docs.shapes)?;
        let handle = self
            .create
            .call(
                &mut self.store,
                (
                    content.0, content.1, terrain.0, terrain.1, setup.0, setup.1, shapes.0,
                    shapes.1,
                ),
            )
            .map_err(|_| TRAP)?;

        for (ptr, len) in [content, terrain, setup, shapes] {
            self.dealloc
                .call(&mut self.store, (ptr, len))
                .map_err(|_| TRAP)?;
        }
        match self.error.call(&mut self.store, handle).map_err(|_| TRAP)? {
            0 => {
                self.handle = Some(handle);
                Ok(())
            }
            code => {
                self.free.call(&mut self.store, handle).map_err(|_| TRAP)?;
                Err(code)
            }
        }
    }

    /// `botzin_sim_tick_ms`.
    fn tick_ms(&mut self) -> u32 {
        self.handle.map_or(0, |handle| {
            self.tick_ms.call(&mut self.store, handle).unwrap_or(0)
        })
    }

    /// Encodes the inputs into the module's input buffer and calls `botzin_sim_step`.
    fn step(&mut self, tick: u32, inputs: &[ClientInput; 2]) -> Result<(), u32> {
        let handle = self.handle.ok_or(9_u32)?;
        let mut buffer = [0_u8; INPUT_BYTES];
        let length = encode_inputs(tick, inputs, &mut buffer).ok_or(TRAP)?;
        let bytes = buffer.get(..length).ok_or(TRAP)?;
        let at = usize::try_from(self.input).map_err(|_| TRAP)?;

        self.memory
            .write(&mut self.store, at, bytes)
            .map_err(|_| TRAP)?;
        match self
            .step
            .call(
                &mut self.store,
                (handle, self.input, u32::try_from(length).map_err(|_| TRAP)?),
            )
            .map_err(|_| TRAP)?
        {
            0 => Ok(()),
            code => Err(code),
        }
    }

    /// `botzin_sim_replay_leave`; the trap code (1000) when the module does not export it.
    fn leave(&mut self, client: u8) -> Result<(), u32> {
        let handle = self.handle.ok_or(9_u32)?;
        let leave = self.leave.as_ref().ok_or(TRAP)?;

        match leave
            .call(&mut self.store, (handle, u32::from(client)))
            .map_err(|_| TRAP)?
        {
            0 => Ok(()),
            code => Err(code),
        }
    }

    /// `botzin_sim_state_hash`.
    fn state_hash(&mut self) -> u64 {
        self.handle.map_or(0, |handle| {
            self.hash.call(&mut self.store, handle).unwrap_or(0)
        })
    }

    /// The hash only: the module exports no score reader.
    fn outcome(&mut self, ticks: u32) -> Outcome {
        Outcome {
            ticks,
            final_hash: self.state_hash(),
            winner_team: None,
            scores: Vec::new(),
            // The shipped `.wasm` exports no state reader: no per-seat facts here.
            ..Outcome::default()
        }
    }
}
