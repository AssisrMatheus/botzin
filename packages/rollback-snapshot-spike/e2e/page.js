import create from '/spike.mjs';
window.result = 'running';

const MIB = 1048576;
const SLOTS = 9; // depth 8 needs the states at ticks T-8..T
const WARMUP = 16; // rollbacks whose timings are discarded (JIT warm-up); every hash is still checked
const ROLLBACKS = 1000;

/** Instantiates a fresh module and returns its exports. */
async function instantiate() {
  let exports;
  const mod = await create({
    instantiateWasm(imports, receive) {
      fetch('/spike.wasm')
        .then((r) => r.arrayBuffer())
        .then((b) => WebAssembly.instantiate(b, imports))
        .then(({ instance }) => {
          exports = instance.exports;
          receive(instance);
        })
        .catch((error) => {
          window.result = `ERROR ${String(error)}`;
        });
      return {};
    }
  });
  return { mod, exports };
}

/** Mutable globals, table entries and memory size: the part of a snapshot every strategy keeps in JS. */
function jsState(exports) {
  const globals = Object.entries(exports)
    .filter(
      ([n, v]) =>
        n.startsWith('snapshot_global_') && v instanceof WebAssembly.Global
    )
    .map(([, v]) => v);
  const table = exports.__indirect_function_table;
  const memory = exports.memory;
  if (
    !globals.length ||
    !(table instanceof WebAssembly.Table) ||
    !(memory instanceof WebAssembly.Memory)
  )
    throw Error('missing state exports');
  return {
    globals,
    table,
    memory,
    capture: () => ({
      globals: globals.map((g) => g.value),
      table: Array.from({ length: table.length }, (_, i) => table.get(i)),
      size: memory.buffer.byteLength
    }),
    /** Rejects restoring across memory or table growth: Wasm cannot shrink either. */
    restore(saved) {
      if (
        memory.buffer.byteLength !== saved.size ||
        table.length !== saved.table.length
      )
        throw Error('memory or table size changed since the snapshot');
      globals.forEach((g, i) => {
        g.value = saved.globals[i];
      });
      saved.table.forEach((v, i) => table.set(i, v));
    }
  };
}

/**
 * Strategy factories. Each returns { save(tick), restore(tick), bytes() }.
 */
const strategies = {
  /** Attempt 2's method: a fresh ArrayBuffer copy of all linear memory per save, made through JS. */
  'full-copy-js': ({ mod, js }) => {
    const mem = [];
    const meta = [];
    return {
      bytes: () => js.memory.buffer.byteLength,
      save(t) {
        mem[t % SLOTS] = js.memory.buffer.slice(0);
        meta[t % SLOTS] = js.capture();
      },
      restore(t) {
        js.restore(meta[t % SLOTS]);
        new Uint8Array(js.memory.buffer).set(new Uint8Array(mem[t % SLOTS]));
      }
    };
  },
  /** Copy only [first static datum, allocator break) through JS into preallocated buffers. */
  'used-heap-js-ring': ({ mod, js }) => {
    const base = 1024;
    const used = mod._botzin_snapshot_break() - base;
    const ring = Array.from({ length: SLOTS }, () => new Uint8Array(used));
    const meta = [];
    return {
      bytes: () => used,
      save(t) {
        ring[t % SLOTS].set(new Uint8Array(js.memory.buffer, base, used));
        meta[t % SLOTS] = js.capture();
      },
      restore(t) {
        js.restore(meta[t % SLOTS]);
        new Uint8Array(js.memory.buffer, base, used).set(ring[t % SLOTS]);
      }
    };
  },
  /** memory.copy of the same region into a ring that lives in linear memory, below nothing it saves. */
  'in-wasm-ring': ({ mod, js }) => {
    const region = mod._botzin_snapshot_ring_init(SLOTS);
    if (!region) throw Error('ring allocation failed');
    const meta = [];
    return {
      bytes: () => region,
      save(t) {
        mod._botzin_snapshot_ring_save(t % SLOTS);
        meta[t % SLOTS] = js.capture();
      },
      restore(t) {
        js.restore(meta[t % SLOTS]);
        mod._botzin_snapshot_ring_restore(t % SLOTS);
      }
    };
  },
  /** Software write barrier plus per-tick undo log of 256-byte blocks (incremental). */
  'dirty-block-undo': ({ mod, js }) => {
    if (!mod._botzin_snapshot_log_init(SLOTS)) throw Error('log failed');
    const meta = [];
    let current = 0;
    let logged = 0;
    let seals = 0;
    return {
      bytes: () => Math.round((logged / Math.max(seals, 1)) * (256 + 4)),
      save(t) {
        logged += mod._botzin_snapshot_log_seal(t % SLOTS);
        seals++;
        meta[t % SLOTS] = js.capture();
        current = t;
      },
      restore(t) {
        js.restore(meta[t % SLOTS]);
        mod._botzin_snapshot_log_undo_open();
        for (let k = current; k > t; k--)
          mod._botzin_snapshot_log_undo(k % SLOTS);
        current = t;
      }
    };
  }
};

/**
 * Whether a strategy captures all linear memory that can differ with no help from the program. The undo log
 * only sees writes that pass its barrier, so it is not complete.
 */
const complete = {
  'full-copy-js': true,
  'used-heap-js-ring': true,
  'in-wasm-ring': true,
  'dirty-block-undo': false
};

/** One measured run: global/table checks, then 1 000 rollbacks of depth 1-8, each verified by hash. */
async function runOnce(name, mb, stride) {
  const { mod, exports } = await instantiate();
  const js = jsState(exports);
  if (!mod._botzin_snapshot_init(mb * MIB, stride))
    throw Error('allocation failed');
  const s = strategies[name]({ mod, js });
  const { table, globals } = js;
  if (table.length) table.set(0, exports.botzin_snapshot_tick);
  s.save(0);
  const before = js.capture();
  globals.forEach((g) => {
    g.value = Number(g.value) + 1;
  });
  if (table.length) table.set(0, null);
  s.restore(0);
  if (
    globals.some((g, i) => g.value !== before.globals[i]) ||
    before.table.some((v, i) => table.get(i) !== v)
  )
    throw Error('global/table restore failed');
  const saves = [];
  const ticks = [];
  const rollbacks = [];
  let tick = 0;
  const timedSave = (t, keep) => {
    const a = performance.now();
    s.save(t);
    if (keep) saves.push(performance.now() - a);
  };
  const timedTick = (t, keep) => {
    const a = performance.now();
    mod._botzin_snapshot_tick(t);
    if (keep) ticks.push(performance.now() - a);
  };
  for (let i = 0; i < 8; i++) {
    mod._botzin_snapshot_tick(++tick);
    s.save(tick);
  }
  for (let i = 0; i < ROLLBACKS; i++) {
    const depth = (i % 8) + 1;
    const keep = i >= WARMUP;
    const expected = mod._botzin_snapshot_hash();
    const start = performance.now();
    s.restore(tick - depth);
    for (let j = 0; j < depth; j++) {
      const t = tick - depth + j + 1;
      timedTick(t, keep);
      timedSave(t, keep);
    }
    if (depth === 8 && keep) rollbacks.push(performance.now() - start);
    if (mod._botzin_snapshot_hash() !== expected)
      throw Error(`hash mismatch ${name} ${mb} MiB rollback ${i}`);
    timedTick(++tick, keep);
    timedSave(tick, keep);
  }
  const bytes = s.bytes();
  // Memory growth after a save must be rejected by restore (Wasm memory cannot shrink).
  s.save(tick);
  js.memory.grow(1);
  let rejected = false;
  try {
    s.restore(tick);
  } catch {
    rejected = true;
  }
  if (!rejected) throw Error('memory growth was not rejected');
  return {
    bytes,
    saves,
    ticks,
    rollbacks,
    globals: globals.length,
    table: table.length
  };
}

/** Resolution of performance.now() here, to state it with the numbers. */
function timerResolution() {
  let best = Infinity;
  for (let i = 0; i < 20000; i++) {
    const a = performance.now();
    let b = performance.now();
    while (b === a) b = performance.now();
    best = Math.min(best, b - a);
  }
  return best;
}

try {
  const plan = JSON.parse(
    new URLSearchParams(location.search).get('plan') ?? '[]'
  );
  const out = {
    isolated: crossOriginIsolated,
    resolutionMs: timerResolution(),
    cores: navigator.hardwareConcurrency,
    experiments: []
  };
  for (const { name, mb, stride, runs } of plan) {
    const results = [];
    for (let r = 0; r < runs; r++)
      results.push(await runOnce(name, mb, stride));
    out.experiments.push({
      name,
      mb,
      stride,
      complete: complete[name],
      results
    });
  }
  window.result = JSON.stringify(out);
} catch (e) {
  window.result = `ERROR ${String(e)} ${e.stack}`;
}
