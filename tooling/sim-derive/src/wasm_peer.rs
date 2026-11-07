//! A rollback peer that is the shipped sim `.wasm`, run by `wasmtime` through the exports the browser shell uses
//! (`botzin_net_*`). The native and the WebAssembly builds of the sim do not agree bit for bit in the real
//! world (their `sin`, `cos` and `acos` come from different libms, see `docs/research/headless-resimulator.md`),
//! so a replay that the `.wasm` validator must accept has to be recorded by `.wasm` peers, as in the browser.

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::TurnPhase;
use botzin_input_codec::encode_tick_inputs;
use botzin_snapshot::{ContentIndex, read};
use wasmtime::{Engine, Instance, Memory, Module, Store, TypedFunc};

use crate::record::{Peer, View};

/// The arguments of `botzin_net_create_with_shapes`: four (pointer, length) pairs and the local client.
type CreateArgs = (u32, u32, u32, u32, u32, u32, u32, u32, u32);

/// A `wasmtime` error as text.
fn text(error: &wasmtime::Error) -> String {
    error.to_string()
}

/// One peer of a rollback match, living in a `.wasm` instance.
pub struct WasmPeer {
    /// The store that owns the instance.
    store: Store<()>,
    /// Linear memory.
    memory: Memory,
    /// `botzin_sim_alloc`.
    alloc: TypedFunc<u32, u32>,
    /// `botzin_sim_dealloc`.
    dealloc: TypedFunc<(u32, u32), ()>,
    /// `botzin_net_step`.
    step: TypedFunc<(u32, u32, u32, u32), u32>,
    /// `botzin_net_ready`.
    ready: TypedFunc<u32, u32>,
    /// `botzin_net_receive`.
    receive: TypedFunc<(u32, u32, u32, u32), u32>,
    /// `botzin_net_outgoing`.
    outgoing: TypedFunc<(u32, u32), u32>,
    /// `botzin_net_outgoing_ptr`.
    outgoing_ptr: TypedFunc<u32, u32>,
    /// `botzin_net_outgoing_len`.
    outgoing_len: TypedFunc<u32, u32>,
    /// `botzin_net_stats`.
    stats: TypedFunc<u32, u32>,
    /// `botzin_net_hashes`.
    hashes: TypedFunc<(u32, u32), u32>,
    /// `botzin_net_words_ptr`.
    words_ptr: TypedFunc<(u32, u32), u32>,
    /// `botzin_sim_snapshot`.
    snapshot: TypedFunc<(u32, f32), u32>,
    /// `botzin_sim_snapshot_ptr`.
    snapshot_ptr: TypedFunc<u32, u32>,
    /// `botzin_sim_snapshot_len`.
    snapshot_len: TypedFunc<u32, u32>,
    /// `botzin_sim_tick_ms`.
    tick_ms: TypedFunc<u32, u32>,
    /// `botzin_net_set_limit`.
    set_limit: TypedFunc<(u32, u32), u32>,
    /// The session handle.
    handle: u32,
    /// Content key positions for reading snapshots.
    index: ContentIndex,
    /// The last snapshot read (the reader follows the writer's tail rule).
    last: Option<botzin_game_schema::snapshot::RenderSnapshot>,
}

impl WasmPeer {
    /// Instantiates the compiled sim `module` and creates the rollback session for `local` over the documents the
    /// peers play with.
    ///
    /// # Errors
    ///
    /// Why the module or the session did not start.
    pub fn new(
        engine: &Engine,
        module: &Module,
        content: &[u8],
        terrain: &[u8],
        setup: &[u8],
        shapes: &[u8],
        local: u8,
    ) -> Result<Self, String> {
        let mut store = Store::new(engine, ());
        let instance = Instance::new(&mut store, module, &[]).map_err(|e| text(&e))?;
        let memory = instance
            .get_memory(&mut store, "memory")
            .ok_or("no memory export")?;
        macro_rules! export {
            ($name:literal) => {
                instance
                    .get_typed_func(&mut store, $name)
                    .map_err(|e| text(&e))?
            };
        }
        let alloc: TypedFunc<u32, u32> = export!("botzin_sim_alloc");
        let dealloc: TypedFunc<(u32, u32), ()> = export!("botzin_sim_dealloc");
        let create: TypedFunc<CreateArgs, u32> = export!("botzin_net_create_with_shapes");
        let error: TypedFunc<u32, u32> = export!("botzin_sim_error");
        let put = |store: &mut Store<()>, bytes: &[u8]| -> Result<(u32, u32), String> {
            let len = u32::try_from(bytes.len()).map_err(|e| e.to_string())?;
            let ptr = alloc.call(&mut *store, len).map_err(|e| text(&e))?;

            memory
                .write(
                    &mut *store,
                    usize::try_from(ptr).map_err(|e| e.to_string())?,
                    bytes,
                )
                .map_err(|e| e.to_string())?;
            Ok((ptr, len))
        };
        let documents = [
            put(&mut store, content)?,
            put(&mut store, terrain)?,
            put(&mut store, setup)?,
            put(&mut store, shapes)?,
        ];
        let [c, t, s, h] = documents;
        let handle = create
            .call(
                &mut store,
                (c.0, c.1, t.0, t.1, s.0, s.1, h.0, h.1, u32::from(local)),
            )
            .map_err(|e| text(&e))?;

        for (ptr, len) in documents {
            dealloc.call(&mut store, (ptr, len)).map_err(|e| text(&e))?;
        }
        let code = error.call(&mut store, handle).map_err(|e| text(&e))?;

        if code != 0 {
            return Err(format!("net session creation failed ({code})"));
        }
        Ok(Self {
            step: export!("botzin_net_step"),
            ready: export!("botzin_net_ready"),
            receive: export!("botzin_net_receive"),
            outgoing: export!("botzin_net_outgoing"),
            outgoing_ptr: export!("botzin_net_outgoing_ptr"),
            outgoing_len: export!("botzin_net_outgoing_len"),
            stats: export!("botzin_net_stats"),
            hashes: export!("botzin_net_hashes"),
            words_ptr: export!("botzin_net_words_ptr"),
            snapshot: export!("botzin_sim_snapshot"),
            snapshot_ptr: export!("botzin_sim_snapshot_ptr"),
            snapshot_len: export!("botzin_sim_snapshot_len"),
            tick_ms: export!("botzin_sim_tick_ms"),
            set_limit: export!("botzin_net_set_limit"),
            index: ContentIndex::from_content_json(
                std::str::from_utf8(content).map_err(|e| e.to_string())?,
            )
            .map_err(|e| format!("{e:?}"))?,
            alloc,
            dealloc,
            store,
            memory,
            handle,
            last: None,
        })
    }

    /// Bytes of the module's memory.
    fn bytes(&self, ptr: u32, len: u32) -> Result<Vec<u8>, String> {
        let start = usize::try_from(ptr).map_err(|e| e.to_string())?;
        let end = start + usize::try_from(len).map_err(|e| e.to_string())?;

        self.memory
            .data(&self.store)
            .get(start..end)
            .map(<[u8]>::to_vec)
            .ok_or_else(|| "read outside the module's memory".to_owned())
    }

    /// `count` words at `ptr`.
    fn words(&self, ptr: u32, count: u32) -> Result<Vec<u32>, String> {
        Ok(self
            .bytes(ptr, count * 4)?
            .as_chunks::<4>()
            .0
            .iter()
            .map(|word| u32::from_le_bytes(*word))
            .collect())
    }

    /// Writes `bytes` into a temporary buffer of the module and calls `call` with its address and length.
    fn with_buffer(
        &mut self,
        bytes: &[u8],
        call: impl FnOnce(&mut Self, u32, u32) -> Result<u32, String>,
    ) -> Result<u32, String> {
        let len = u32::try_from(bytes.len()).map_err(|e| e.to_string())?;
        let ptr = self
            .alloc
            .call(&mut self.store, len)
            .map_err(|e| text(&e))?;

        self.memory
            .write(
                &mut self.store,
                usize::try_from(ptr).map_err(|e| e.to_string())?,
                bytes,
            )
            .map_err(|e| e.to_string())?;
        let code = call(self, ptr, len);

        self.dealloc
            .call(&mut self.store, (ptr, len))
            .map_err(|e| text(&e))?;
        code
    }

    /// Stops the session beyond `tick`.
    ///
    /// # Errors
    ///
    /// When the module refuses.
    pub fn limit(&mut self, tick: u32) -> Result<(), String> {
        match self
            .set_limit
            .call(&mut self.store, (self.handle, tick))
            .map_err(|e| text(&e))?
        {
            0 => Ok(()),
            code => Err(format!("set_limit returned {code}")),
        }
    }
}

impl Peer for WasmPeer {
    /// `botzin_sim_tick_ms`.
    fn tick_ms(&mut self) -> u32 {
        self.tick_ms.call(&mut self.store, self.handle).unwrap_or(0)
    }

    /// `botzin_net_ready`.
    fn ready(&mut self) -> bool {
        self.ready
            .call(&mut self.store, self.handle)
            .is_ok_and(|code| code != 0)
    }

    /// The latest snapshot's tick, phase and turn client.
    fn view(&mut self) -> Result<View, String> {
        let code = self
            .snapshot
            .call(&mut self.store, (self.handle, 0.0))
            .map_err(|e| text(&e))?;

        if code != 0 {
            return Err(format!("snapshot returned {code}"));
        }
        let ptr = self
            .snapshot_ptr
            .call(&mut self.store, self.handle)
            .map_err(|e| text(&e))?;
        let len = self
            .snapshot_len
            .call(&mut self.store, self.handle)
            .map_err(|e| text(&e))?;
        let bytes = self.bytes(ptr, len)?;
        let decoded =
            read(&bytes, &self.index, self.last.as_ref()).map_err(|e| format!("{e:?}"))?;
        let view = View {
            tick: decoded.tick,
            aiming: decoded.hud.phase == TurnPhase::Active,
            turn_client: decoded.hud.turn_client,
        };

        self.last = Some(decoded);
        Ok(view)
    }

    /// `botzin_net_step` with `input` stamped for the next tick.
    fn step(&mut self, now: u32, tick: u32, input: &ClientInput) -> Result<bool, String> {
        let encoded = encode_tick_inputs(&TickInputs {
            tick,
            inputs: vec![*input],
        })
        .map_err(|e| e.to_string())?;
        let handle = self.handle;
        let step = self.step.clone();
        let code = self.with_buffer(&encoded, |peer, ptr, len| {
            step.call(&mut peer.store, (handle, now, ptr, len))
                .map_err(|e| text(&e))
        })?;

        match code {
            0 => Ok(true),
            10 => Ok(false),
            other => Err(format!("net_step returned {other}")),
        }
    }

    /// `botzin_net_receive`.
    fn receive(&mut self, now: u32, bytes: &[u8]) -> Result<(), String> {
        let handle = self.handle;
        let receive = self.receive.clone();
        let code = self.with_buffer(bytes, |peer, ptr, len| {
            receive
                .call(&mut peer.store, (handle, now, ptr, len))
                .map_err(|e| text(&e))
        })?;

        if code == 0 {
            Ok(())
        } else {
            Err(format!("net_receive returned {code}"))
        }
    }

    /// `botzin_net_outgoing`, then the bytes it prepared.
    fn outgoing(&mut self, now: u32) -> Result<Vec<u8>, String> {
        let code = self
            .outgoing
            .call(&mut self.store, (self.handle, now))
            .map_err(|e| text(&e))?;

        if code != 0 {
            return Err(format!("net_outgoing returned {code}"));
        }
        let ptr = self
            .outgoing_ptr
            .call(&mut self.store, self.handle)
            .map_err(|e| text(&e))?;
        let len = self
            .outgoing_len
            .call(&mut self.store, self.handle)
            .map_err(|e| text(&e))?;

        self.bytes(ptr, len)
    }

    /// The confirmed tick, word 1 of the counters.
    fn confirmed(&mut self) -> Result<u32, String> {
        let count = self
            .stats
            .call(&mut self.store, self.handle)
            .map_err(|e| text(&e))?;
        let ptr = self
            .words_ptr
            .call(&mut self.store, (self.handle, 0))
            .map_err(|e| text(&e))?;

        self.words(ptr, count)?
            .get(1)
            .copied()
            .ok_or_else(|| "no counters".to_owned())
    }

    /// Every confirmed hash from tick 1.
    fn hashes(&mut self) -> Result<Vec<u64>, String> {
        let count = self
            .hashes
            .call(&mut self.store, (self.handle, 1))
            .map_err(|e| text(&e))?;
        let ptr = self
            .words_ptr
            .call(&mut self.store, (self.handle, 1))
            .map_err(|e| text(&e))?;

        Ok(self
            .words(ptr, count)?
            .as_chunks::<3>()
            .0
            .iter()
            .map(|[_, low, high]| u64::from(*high) << 32 | u64::from(*low))
            .collect())
    }
}
