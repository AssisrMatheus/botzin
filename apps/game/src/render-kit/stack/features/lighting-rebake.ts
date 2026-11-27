// The lighting rebake scheduler (ADR 0028; lighting-rebakes.md, T-458): every lighting change (the sun and ambient the
// `sky` levers move, a `rebake`-style lever, a bake-size setting) is one event with an input mask; events are debounced,
// then every registered entry whose inputs meet the mask runs once, in table order: CPU entries stage their values,
// GPU entries run in fixed chunks within a per-frame budget, and the result crosses over `blendMs` from the old one,
// advanced by the frame's own time (INV-PLATFORM-007). Latest wins with progress guaranteed: an event cancels a bake
// only while it has done less than half its chunks, and never when `maxWaitMs` forced its start (a burst that never goes
// quiet would otherwise cancel every bake after its first frame). Nothing here touches the GPU or the simulation (ADR 0028 Decision
// 12): an entry's `runChunk` does, and the scheduler only counts. Pure: no three.js, so Bun tests run it with a fake
// clock and fake chunks. No allocation per event or per frame: the active list and the record are reused.
// spec: docs/modern-rendering/lighting-rebakes.md#the-scheduler
import { defineLevers } from '@botzin/levers/schema';

/** One bit per lighting input (lighting-rebakes.md, "The record"). */
export const LightingInput = {
  AmbientLook: 1 << 6,
  Coverage: 1 << 1,
  FogLook: 1 << 5,
  GiLook: 1 << 7,
  Lights: 1 << 3,
  Size: 1 << 8,
  SkyLook: 1 << 4,
  Sun: 1 << 0,
  Wetness: 1 << 2
} as const;

/** One row of the dependency table (lighting-rebakes.md, "The dependency table"). */
export type DependentRow = {
  /** The task that builds it; `null` while no task has. */
  readonly builtBy: null | string;
  readonly id: string;
  /** OR of `LightingInput` bits it reads. */
  readonly inputs: number;
  readonly kind: 'cpu' | 'gpu';
  /** The order the entry runs in, the table's number. */
  readonly order: number;
};

const {
  AmbientLook,
  Coverage,
  FogLook,
  GiLook,
  Lights,
  SkyLook,
  Sun,
  Wetness
} = LightingInput;

/**
 * `LIGHTING_DEPENDENTS`: the whole table as data, built or not. A Modern feature that creates a lighting-dependent
 * resource registers an entry with one of these ids; the completeness test fails on an id that is not here.
 */
// spec: docs/modern-rendering/lighting-rebakes.md#the-dependency-table-lighting_dependents
export const LIGHTING_DEPENDENTS: readonly DependentRow[] = [
  { builtBy: null, id: 'light-direction', inputs: Sun, kind: 'cpu', order: 1 },
  { builtBy: null, id: 'sun-colour', inputs: Sun, kind: 'cpu', order: 2 },
  {
    builtBy: null,
    id: 'sky-tables',
    inputs: Sun | SkyLook,
    kind: 'gpu',
    order: 3
  },
  {
    builtBy: null,
    id: 'cloud-map-rga',
    inputs: Coverage,
    kind: 'gpu',
    order: 4
  },
  {
    builtBy: null,
    id: 'cloud-map-b',
    inputs: Sun | Coverage,
    kind: 'gpu',
    order: 5
  },
  {
    builtBy: null,
    id: 'cloud-shadow',
    inputs: Sun | Coverage,
    kind: 'gpu',
    order: 6
  },
  {
    builtBy: 'T-466',
    id: 'sky-cube',
    inputs: Sun | Coverage | SkyLook,
    kind: 'gpu',
    order: 7
  },
  {
    builtBy: 'T-458',
    id: 'sky-ambient',
    inputs: Sun | Coverage | SkyLook | AmbientLook,
    kind: 'cpu',
    order: 8
  },
  {
    builtBy: null,
    id: 'fog-colours',
    inputs: Sun | Coverage | FogLook,
    kind: 'cpu',
    order: 9
  },
  {
    builtBy: null,
    id: 'exposure',
    inputs: Sun | Coverage,
    kind: 'cpu',
    order: 10
  },
  {
    builtBy: 'T-458',
    id: 'static-sun-shadow',
    inputs: Sun,
    kind: 'gpu',
    order: 11
  },
  {
    builtBy: null,
    id: 'cached-shadow-maps',
    inputs: Sun,
    kind: 'gpu',
    order: 12
  },
  {
    builtBy: 'T-464',
    id: 'probe-gi',
    inputs: Sun | Coverage | Lights | SkyLook | AmbientLook | GiLook,
    kind: 'gpu',
    order: 13
  },
  { builtBy: null, id: 'wetness', inputs: Wetness, kind: 'cpu', order: 14 },
  {
    builtBy: null,
    id: 'fog-densities',
    inputs: Coverage | Wetness | FogLook,
    kind: 'cpu',
    order: 15
  },
  { builtBy: null, id: 'static-lights', inputs: Lights, kind: 'cpu', order: 16 }
];

/** A registered entry: its table row's id and the work. Every hook runs at a frame boundary, never inside a render. */
export type RebakeEntry = {
  /** At the blend's start: keep what is displayed as the previous value. */
  readonly beginBlend: () => void;
  /** Blend step, `t` in [0, 1] eased; `t = 1` shows exactly the new result. */
  readonly blend: (t: number) => void;
  /** GPU entries: the fixed chunk count of a bake (0 for a CPU entry). */
  readonly chunks: () => number;
  readonly id: string;
  /** GPU entries: runs chunk `index` into the target copy. */
  readonly runChunk: (index: number) => void;
  /** At the bake's start: a CPU entry computes its staged value; a GPU entry may reset its target. */
  readonly stage: () => void;
};

/** The scheduler's levers (group `rebake`); production uses these defaults (INV-LEVERS-001). */
export type RebakeTuning = {
  blendMs: number;
  debounceMs: number;
  frameBudgetMs: number;
  maxLatencyMs: number;
  maxWaitMs: number;
  trace: boolean;
};

/** The `rebake` group (lighting-rebakes.md, "Levers"); proposals until the closing phase tunes them. */
// spec: docs/modern-rendering/lighting-rebakes.md#levers
export const rebakeLevers = defineLevers(
  'rebake',
  {
    blendMs: {
      cite: 'crossfade from the old to the new lighting, ms of frame time (ADR 0028 Decision 7); 0 swaps at once',
      number: [600, 0, 2000, 10]
    },
    debounceMs: {
      cite: 'quiet time after the last lighting event before a bake starts, ms (ADR 0028 Decision 5)',
      number: [150, 0, 1000, 10]
    },
    frameBudgetMs: {
      cite: 'estimated GPU time per frame for bake chunks, ms on the host (ADR 0028 Decision 6)',
      number: [1, 0.25, 8, 0.05]
    },
    maxLatencyMs: {
      cite: 'debounced start to end of blend; the budget is raised to meet it, ms (ADR 0028 Decision 9)',
      number: [2000, 500, 5000, 50]
    },
    maxWaitMs: {
      cite: 'longest a burst of events can delay a bake, ms (ADR 0028 Decision 5)',
      number: [500, 0, 2000, 10]
    },
    trace: {
      cite: 'log each bake: its mask, the entries run, chunks per frame and timings (lighting-rebakes.md, "Levers")',
      flag: false
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/lighting-rebake.ts'
  }
);

/** The source defaults. */
export const DEFAULT_REBAKE_TUNING: Readonly<RebakeTuning> = {
  blendMs: 600,
  debounceMs: 150,
  frameBudgetMs: 1,
  maxLatencyMs: 2000,
  maxWaitMs: 500,
  trace: false
};

/** The state machine's states (lighting-rebakes.md, "The scheduler"). */
export type RebakeState = 'baking' | 'blending' | 'debouncing' | 'idle';

/** A chunk's estimated GPU time before calibration, ms. */
const DEFAULT_CHUNK_MS = 0.25;

/** Smoothstep easing of the blend parameter. */
const ease = (t: number) => t * t * (3 - 2 * t);

/** One entry as the scheduler keeps it. */
type Slot = {
  chunkMs: number;
  entry: RebakeEntry;
  inputs: number;
  order: number;
};

/** Creates the scheduler over a clock (ms) and the live tuning record (the `rebake` levers write it in place). */
// spec: docs/modern-rendering/lighting-rebakes.md#the-scheduler
export const createRebakeScheduler = ({
  log,
  now,
  tuning
}: {
  /** Where `trace` writes; absent in tests. */
  readonly log?: (
    line: string,
    data: Readonly<Record<string, unknown>>
  ) => void;
  readonly now: () => number;
  readonly tuning: Readonly<RebakeTuning>;
}) => {
  /** Registered entries, in table order. */
  const slots: Slot[] = [];
  /** The entries of the running bake, reused. */
  const active: Slot[] = [];
  let state: RebakeState = 'idle';
  /** The pending mask (accumulated while debouncing, or held during a bake past half or a blend). */
  let pending = 0;
  let firstEventAt = 0;
  let lastEventAt = 0;
  /** The running bake. */
  let activeMask = 0;
  let bakeStartedAt = 0;
  let totalChunks = 0;
  let doneChunks = 0;
  /** Index into `active` and the next chunk of that entry. */
  let entryCursor = 0;
  let chunkCursor = 0;
  let blendT = 0;
  /** The running bake was forced by `maxWaitMs` (a continuous burst): it is never cancelled, so a burst cannot starve it. */
  let forced = false;
  // The last frame's clock (NaN: none yet) in a typed-array cell: a double stored in a closure variable is a new heap
  // number per frame (T-466, `docs/research/hud-allocation.md`).
  const frameClock = new Float64Array([Number.NaN]);
  const counters = {
    bakesCancelled: 0,
    bakesCompleted: 0,
    bakesStarted: 0,
    chunksRun: 0,
    events: 0,
    lastBakeChunks: 0,
    lastBakeFrames: 0,
    lastBakeMs: 0
  };
  let bakeFrames = 0;

  /** The row of a registered id, or an error: an unknown id is a resource the table does not list. */
  const rowOf = (id: string) =>
    LIGHTING_DEPENDENTS.find((row) => row.id === id) ??
    new Error(
      `lighting dependent "${id}" is not in LIGHTING_DEPENDENTS (lighting-rebakes.md)`
    );

  /** Starts the bake of `pending`. */
  const start = () => {
    activeMask = pending;
    pending = 0;
    active.length = 0;
    totalChunks = 0;
    for (const slot of slots) {
      if ((slot.inputs & activeMask) !== 0) {
        active.push(slot);
        totalChunks += slot.entry.chunks();
      }
    }
    for (const slot of active) slot.entry.stage();
    doneChunks = 0;
    entryCursor = 0;
    chunkCursor = 0;
    bakeFrames = 0;
    bakeStartedAt = now();
    counters.bakesStarted += 1;
    state = 'baking';
    if (tuning.trace) {
      log?.('rebake start', {
        chunks: totalChunks,
        entries: active.map((slot) => slot.entry.id),
        mask: activeMask
      });
    }
  };

  /** Ends the bake and begins its blend (or, at `blendMs` 0, shows the result at once). */
  const finishBake = () => {
    counters.bakesCompleted += 1;
    counters.lastBakeChunks = totalChunks;
    counters.lastBakeFrames = bakeFrames;
    counters.lastBakeMs = now() - bakeStartedAt;
    for (const slot of active) slot.entry.beginBlend();
    blendT = 0;
    state = 'blending';
    if (tuning.blendMs <= 0) endBlend();
  };

  /** Shows the new result and goes idle, or back to debouncing when an event waited. */
  const endBlend = () => {
    for (const slot of active) slot.entry.blend(1);
    if (tuning.trace) {
      log?.('rebake done', {
        bakeMs: counters.lastBakeMs,
        chunks: counters.lastBakeChunks,
        frames: counters.lastBakeFrames
      });
    }
    active.length = 0;
    state = pending === 0 ? 'idle' : 'debouncing';
  };

  /** The estimated time of the chunks the running bake has left, ms. */
  const remainingMs = (): number => {
    let sum = 0;

    for (let index = entryCursor; index < active.length; index += 1) {
      const slot = active[index];

      if (slot === undefined) continue;
      const chunks =
        slot.entry.chunks() - (index === entryCursor ? chunkCursor : 0);

      sum += chunks * slot.chunkMs;
    }

    return sum;
  };

  /** Runs chunks for one frame within the budget (raised to meet the latency bound). */
  const runChunks = (frameMs: number) => {
    bakeFrames += 1;

    let budget = tuning.frameBudgetMs;
    const allowed =
      tuning.maxLatencyMs - tuning.blendMs - (now() - bakeStartedAt);
    const remaining = remainingMs();
    const frameStep = Math.max(1, frameMs);

    // Frames left before the bound at this frame time; spread what remains over them.
    if (remaining > 0) {
      const framesLeft = Math.max(1, Math.floor(allowed / frameStep));

      budget = Math.max(budget, remaining / framesLeft);
    }

    let spent = 0;

    while (entryCursor < active.length) {
      const slot = active[entryCursor];

      if (slot === undefined) break;
      if (chunkCursor >= slot.entry.chunks()) {
        entryCursor += 1;
        chunkCursor = 0;
        continue;
      }
      // At least one chunk per frame, then while the estimate fits.
      if (spent > 0 && spent + slot.chunkMs > budget) break;
      slot.entry.runChunk(chunkCursor);
      chunkCursor += 1;
      doneChunks += 1;
      counters.chunksRun += 1;
      spent += slot.chunkMs;
    }

    if (entryCursor >= active.length) finishBake();
  };

  return {
    /** Counters and the state, plain data (`window.botzin` reads them). */
    describe: () => ({
      ...counters,
      done: doneChunks,
      entries: slots.map((slot) => slot.entry.id),
      pending,
      state,
      total: totalChunks
    }),
    /**
     * A lighting change: ORs its mask into the pending record. While baking, it cancels the bake when less than half
     * of its chunks are done (the bake's mask joins the pending one), else waits; while blending, it waits.
     */
    event: (mask: number) => {
      if (mask === 0) return;
      counters.events += 1;

      const at = now();

      pending |= mask;
      lastEventAt = at;
      if (state === 'idle') {
        firstEventAt = at;
        state = 'debouncing';
      } else if (
        state === 'baking' &&
        !forced &&
        doneChunks * 2 < totalChunks
      ) {
        pending |= activeMask;
        active.length = 0;
        counters.bakesCancelled += 1;
        firstEventAt = at;
        state = 'debouncing';
      }
    },
    /**
     * Completes any pending or in-flight debounced/chunked rebake immediately with no blend and returns to `idle`.
     * Used when awaiting initial bakes after a transient graphics settings change (benchmark trials).
     */
    flushNow: () => {
      const mask = pending | activeMask;

      pending = 0;
      activeMask = 0;
      active.length = 0;
      state = 'idle';
      if (mask === 0) return;

      for (const slot of slots) {
        if ((slot.inputs & mask) === 0) continue;
        slot.entry.stage();
        const chunks = slot.entry.chunks();

        for (let index = 0; index < chunks; index += 1) {
          slot.entry.runChunk(index);
          counters.chunksRun += 1;
        }
        slot.entry.beginBlend();
        slot.entry.blend(1);
      }
    },
    /** One frame: starts a debounced bake, runs chunks, or advances the blend by the frame's own time. */
    frame: () => {
      const at = now();
      const last = frameClock[0] ?? Number.NaN;
      const frameMs = Number.isNaN(last) ? 0 : at - last;

      frameClock[0] = at;

      if (state === 'debouncing') {
        const quiet = at - lastEventAt >= tuning.debounceMs;

        if (quiet || at - firstEventAt >= tuning.maxWaitMs) {
          forced = !quiet;
          start();
        } else {
          return;
        }
      }

      if (state === 'baking') {
        runChunks(frameMs);

        return;
      }

      if (state === 'blending') {
        blendT = Math.min(1, blendT + frameMs / Math.max(1, tuning.blendMs));
        if (blendT >= 1) endBlend();
        else for (const slot of active) slot.entry.blend(ease(blendT));
      }
    },
    /** Registers an entry under its table row; an id the table does not list is an error. Returns the removal. */
    register: (entry: RebakeEntry) => {
      const row = rowOf(entry.id);

      if (row instanceof Error) return row;
      if (slots.some((slot) => slot.entry.id === entry.id)) {
        return new Error(
          `lighting dependent "${entry.id}" is already registered`
        );
      }

      const slot: Slot = {
        chunkMs: DEFAULT_CHUNK_MS,
        entry,
        inputs: row.inputs,
        order: row.order
      };

      slots.push(slot);
      slots.sort((left, right) => left.order - right.order);

      return () => {
        const index = slots.indexOf(slot);

        if (index >= 0) slots.splice(index, 1);
        const running = active.indexOf(slot);

        if (running >= 0) {
          // A bake that loses an entry is cancelled; its mask waits for the next start.
          pending |= activeMask;
          active.length = 0;
          state = pending === 0 ? 'idle' : 'debouncing';
        }
      };
    },
    /**
     * The load bake: every chunk of every entry meeting `mask` now, then the result shown with no blend (the
     * geometry-only bakes and a size change too). Pending events stay pending.
     */
    runNow: (mask: number) => {
      for (const slot of slots) {
        if ((slot.inputs & mask) === 0) continue;
        slot.entry.stage();
        const chunks = slot.entry.chunks();

        for (let index = 0; index < chunks; index += 1) {
          slot.entry.runChunk(index);
          counters.chunksRun += 1;
        }
        slot.entry.beginBlend();
        slot.entry.blend(1);
      }
    },
    /** Sets an entry's estimated chunk time from the load bake's measurement (ADR 0017 item 5). */
    setChunkMs: (id: string, ms: number) => {
      const slot = slots.find((known) => known.entry.id === id);

      if (slot !== undefined && ms > 0) slot.chunkMs = ms;
    },
    /** The state now. */
    state: () => state
  };
};

/** The scheduler: the success value of {@link createRebakeScheduler}. */
export type RebakeScheduler = ReturnType<typeof createRebakeScheduler>;
