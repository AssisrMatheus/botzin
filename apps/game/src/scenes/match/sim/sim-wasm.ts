// TypeScript side of the simulation module (T-059, ADR 0007): instantiates `packages/sim`'s WebAssembly, hands it
// the content, the terrain and the match setup as bytes, and then only moves bytes: inputs in, snapshot bytes out.
// No rule lives here (INV-STRUCTURE-005). No wasm-bindgen glue is involved.

import type { InputBatch } from './input-block.ts';

import { WRITABLE_INPUT_LAYOUTS } from '../../../engine/versions/abi.ts';
import {
  INPUT_FLAG_FIRST_PERSON,
  INPUT_FLAG_FREE_LOOK,
  INPUT_RECORD_BYTES,
  writeInputs
} from './input-block.ts';

/** One confirmed tick's state hash, as 16 lower-case hex digits. */
export type ConfirmedHash = { readonly hash: string; readonly tick: number };

/**
 * A CPU seat's loadout as the simulation rolled it at the start (`packages/sim/src/cpu/loadout.rs`, ADR 0061): the shell
 * shows it in the warm-up stage and never rolls one itself (spec: cpu-players.md, "Loadout").
 */
export type CpuLoadout = {
  readonly attributes: {
    readonly dx: number;
    readonly ht: number;
    readonly iq: number;
    readonly st: number;
  };
  readonly botDef: string;
  readonly clientId: number;
  readonly difficulty: CpuLoadoutDifficulty;
  readonly items: readonly string[];
};

/** A CPU seat's difficulty, as the setup document and the simulation name it (ADR 0061). */
export type CpuLoadoutDifficulty = 'advanced' | 'novice' | 'pro';

/** The outcome of the latest sandbox command processed by a simulation tick. */
export type DebugOutcome = {
  readonly applied: boolean;
  readonly message: string;
  readonly sequence: number;
};

/** What a rollback session reports about itself. `desyncTick` is 0 while the peers agree on every checkpoint. */
export type NetStats = {
  readonly confirmedTick: number;
  readonly delay: number;
  readonly delayChanges: number;
  readonly desyncTick: number;
  readonly maxDelay: number;
  readonly maxDepth: number;
  readonly predicted: number;
  readonly received: number;
  readonly rejected: number;
  readonly resimulated: number;
  readonly rollbacks: number;
  readonly stalls: number;
  readonly tick: number;
};

/**
 * A seat that left the match on purpose: its real inputs count through its stamped `tick`, and it is removed right after
 * the tick after that (spec: match.md, "Reconnecting").
 */
export type SeatDeparture = { readonly seat: number; readonly tick: number };

/** Whether `value` is a number. */
const isNumber = (value: unknown): value is number => typeof value === 'number';

/** The fields of a JSON object, or undefined for anything else. */
const fieldsOf = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? { ...value }
    : undefined;

/** Whether `value` is one rolled CPU loadout of the simulation's JSON. */
const isCpuLoadout = (value: unknown): value is CpuLoadout => {
  const entry = fieldsOf(value);
  const attributes = fieldsOf(entry?.attributes);
  const items: unknown = entry?.items;
  const difficulty: unknown = entry?.difficulty;

  return (
    entry !== undefined &&
    attributes !== undefined &&
    isNumber(entry.clientId) &&
    typeof entry.botDef === 'string' &&
    (difficulty === 'novice' ||
      difficulty === 'advanced' ||
      difficulty === 'pro') &&
    Array.isArray(items) &&
    items.every((item: unknown) => typeof item === 'string') &&
    ['st', 'dx', 'iq', 'ht'].every((key) => isNumber(attributes[key]))
  );
};

/** Floats per sample of the trajectory aid's path (`SAMPLE_FLOATS` in `packages/sim/src/trajectory.rs`). */
export const PATH_SAMPLE_FLOATS = 8;

/** Floats of the aid's end record (`END_FLOATS` in `packages/sim/src/trajectory.rs`): `hit, x, y, z, nx, ny, nz, 0`. */
export const PATH_END_FLOATS = 8;

/** The most samples the aid keeps (`MAX_SAMPLES` in `packages/sim/src/trajectory.rs`). */
export const PATH_MAX_SAMPLES = 80;

/** Floats of the lightning parameter block (`PARAM_FLOATS` in `packages/sim/src/lightning.rs`). */
const LIGHTNING_PARAM_FLOATS = 20;
/** Floats of one lightning segment record (`RECORD_FLOATS` in `packages/sim/src/lightning.rs`). */
const LIGHTNING_RECORD_FLOATS = 20;
/** Floats of the lightning exports' small output (a strike's eight, a thunder's three). */
const LIGHTNING_SMALL_FLOATS = 8;

/** The step code that means "cannot advance yet", which is not a failure. */
const STALLED = 10;

/** The step code for inputs the module does not accept (`INPUTS` in `ffi.rs`). */
const INPUTS_REFUSED = 6;

/** No inputs: the neutral tick. Shared, so a neutral step allocates no array. */
const NO_INPUTS: InputBatch = [];

/** What the lobby hands the module: documents it parses itself. */
export type SimDocuments = {
  /** The content pack JSON. */
  readonly content: string;
  /** The match setup JSON (`mapId`, `seed`, `settings`, `clients`). */
  readonly setup: string;
  /** The map's collision documents as one MessagePack blob; without it statics do not collide. */
  readonly shapes?: Uint8Array;
  /** The terrain document; the match supplies the heights-only derived `.ter`. */
  readonly terrain: Uint8Array;
};

/** Indicates that the module refused to start the match; `reason` is `botzin_sim_error`'s code. */
export class SimCreateError extends Error {
  readonly code = 'sim-create' as const;
  readonly name = 'SimCreateError';

  /** Creates the failure from the Rust code (1 content, 2 content invalid, 3 terrain, 4 setup, 5 setup rule). */
  constructor(readonly reason: number) {
    super(`the simulation refused to start (code ${String(reason)})`);
  }
}

/** Indicates that the module lacks an export, or an export returned something that is not a number. */
export class SimExportError extends Error {
  readonly code = 'sim-export' as const;
  readonly name = 'SimExportError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(
      `WebAssembly export ${exportName} is missing or returned a non-number`
    );
  }
}

/**
 * Indicates that a step, a received message or a snapshot failed; `reason` is the Rust code (6 inputs, 7 tick,
 * 8 snapshot, 9 none, 11 peer message, 12 wrong kind of session).
 */
export class SimStepError extends Error {
  readonly code = 'sim-step' as const;
  readonly name = 'SimStepError';

  /** Creates the failure from the Rust code. */
  constructor(
    readonly what:
      'debug' | 'receive' | 'replay' | 'resume' | 'snapshot' | 'step',
    readonly reason: number
  ) {
    super(`the simulation ${what} failed (code ${String(reason)})`);
  }
}

/**
 * The `seat` of `observeMessage` that infers the sender from the frames: each frame's own client owns it. For a source
 * that plays several clients over one authenticated link (hot-seat) and for a slot that is not assigned; a message
 * without frames (a heartbeat) is then ignored.
 */
export const ANY_SEAT = 255;

/** Narrows an export to a callable over numbers. */
const isWasmFunction = (
  value: unknown
): value is (...args: number[]) => unknown => typeof value === 'function';

/** The latest module digest and compilation, shared by concurrent loads and rematches. */
let compiled:
  undefined | { digest: string; module: Promise<WebAssembly.Module> };

/** Compiles a stable snapshot of the supplied byte range once per simulation version. */
const compileSim = async (bytes: BufferSource) => {
  const source = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
    : new Uint8Array(bytes.slice(0));
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', source))
  ).join(',');
  if (compiled?.digest === digest) return compiled.module;
  const module = WebAssembly.compile(source);
  const entry = { digest, module };
  compiled = entry;
  try {
    return await module;
  } catch (cause) {
    if (compiled === entry) compiled = undefined;
    throw cause;
  }
};

/** Instantiates the simulation module from its bytes and returns its API. */
export const loadSimWasm = async (bytes: BufferSource) => {
  // Typed explicitly: `bun lint`'s type checker loses this overload's return type.
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(
    await compileSim(bytes)
  );
  const { exports } = instance;
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    return new SimExportError('memory');
  }

  /** Calls an export and returns whatever it returns; a missing export throws for the enclosing `try`. */
  const invoke = (name: string, ...args: number[]) => {
    const exported = exports[name];

    if (!isWasmFunction(exported)) {
      throw new SimExportError(name);
    }

    return exported(...args);
  };

  /** Calls a numeric export; a non-number result throws for the enclosing `try`. */
  const must = (name: string, ...args: number[]) => {
    const result = invoke(name, ...args);

    if (typeof result !== 'number') {
      throw new SimExportError(name);
    }

    return result;
  };

  /**
   * Resolves an export once, for a call made every tick or frame. Calling the returned function directly builds no
   * rest-argument array per call (`must(name, ...args)` does, and boxes each double argument into it): T-335.
   */
  const bind = (name: string) => {
    const exported = exports[name];

    if (!isWasmFunction(exported)) {
      throw new SimExportError(name);
    }

    return exported;
  };

  /** A result of a bound export that must be a number. */
  const number = (name: string, result: unknown) => {
    if (typeof result !== 'number') {
      throw new SimExportError(name);
    }

    return result;
  };

  /** Copies bytes into a fresh module buffer; the caller frees it with `botzin_sim_dealloc`. */
  const put = (data: Uint8Array) => {
    const pointer = must('botzin_sim_alloc', data.length);

    new Uint8Array(memory.buffer, pointer, data.length).set(data);

    return { length: data.length, pointer };
  };

  /** Frees a buffer made by `put`. */
  const release = (buffer: { length: number; pointer: number }) => {
    invoke('botzin_sim_dealloc', buffer.pointer, buffer.length);
  };

  /**
   * Creates a session with the export `creator` (`botzin_sim_create`, or `botzin_net_create` with the local client id
   * as `extra`) and returns its handle, or the failure. With `shapes`, the `_with_shapes` export of the same name
   * takes the blob after the setup.
   */
  const open = (
    creator: string,
    { content, setup, shapes, terrain }: SimDocuments,
    extra: readonly number[]
  ) => {
    const encoder = new TextEncoder();
    const buffers = [
      put(encoder.encode(content)),
      put(terrain),
      put(encoder.encode(setup)),
      ...(shapes === undefined ? [] : [put(shapes)])
    ];

    try {
      const handle = must(
        shapes === undefined ? creator : `${creator}_with_shapes`,
        ...buffers.flatMap((buffer) => [buffer.pointer, buffer.length]),
        ...extra
      );
      const reason = must('botzin_sim_error', handle);

      if (reason !== 0) {
        invoke('botzin_sim_free', handle);

        return new SimCreateError(reason);
      }

      return handle;
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    } finally {
      for (const buffer of buffers) {
        release(buffer);
      }
    }
  };

  /** A view of linear memory for writing input records, kept until memory grows (the `frameView` pattern). */
  let inputView: DataView | undefined;

  /** A byte view of linear memory for copying a source's record image, kept until memory grows. */
  let inputBytes: Uint8Array | undefined;

  /**
   * Where a session's input block is (ADR 0029): checks the module's layout version, then reads the block's address and
   * capacity once (the address stays the same for the session's life). Returns the failure instead when the layout
   * differs or an export is missing.
   */
  const inputBlock = (handle: number, stepName: string) => {
    try {
      const layout = must('botzin_sim_inputs_layout');
      if (!WRITABLE_INPUT_LAYOUTS.includes(layout)) {
        return new SimExportError('botzin_sim_inputs_layout');
      }

      return {
        base: must('botzin_sim_inputs_ptr', handle),
        capacity: must('botzin_sim_inputs_capacity', handle),
        layout,
        stepInputs: bind(stepName)
      };
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  };

  /**
   * Writes one tick's inputs into the block and returns how many records it holds, or the refusal when they do not fit.
   * It allocates nothing: the view is rebuilt only after memory grows.
   */
  const stage = (
    block: {
      readonly base: number;
      readonly capacity: number;
      readonly layout: number;
    },
    inputs: InputBatch
  ) => {
    const { image } = inputs;
    const count =
      image === undefined ? inputs.length : image.length / INPUT_RECORD_BYTES;
    if (count > block.capacity) {
      return new SimStepError('step', INPUTS_REFUSED);
    }

    if (image !== undefined) {
      if (inputBytes?.buffer !== memory.buffer) {
        inputBytes = new Uint8Array(memory.buffer);
      }
      inputBytes.set(image, block.base);
    } else {
      if (inputView?.buffer !== memory.buffer) {
        inputView = new DataView(memory.buffer);
      }
      writeInputs(inputView, block.base, inputs);
    }

    if (block.layout === 1) {
      // v1 lacks these two camera buttons. Preserve unknown bits for the module's strict decoder.
      if (inputView?.buffer !== memory.buffer) {
        inputView = new DataView(memory.buffer);
      }
      for (let row = 0; row < count; row += 1) {
        const offset = block.base + INPUT_RECORD_BYTES * row + 8;
        const flags = inputView.getUint32(offset, true);
        inputView.setUint32(
          offset,
          flags & ~(INPUT_FLAG_FIRST_PERSON | INPUT_FLAG_FREE_LOOK),
          true
        );
      }
    }
    return count;
  };

  /** What both kinds of session offer: the tick, the snapshot and the release. */
  const common = (handle: number) => {
    const tickMs = must('botzin_sim_tick_ms', handle);

    const tickExport = bind('botzin_sim_tick');
    const frameExport = bind('botzin_sim_frame');
    const framePtrExport = bind('botzin_sim_frame_ptr');
    const frameLenExport = bind('botzin_sim_frame_len');
    const castIntoExport = bind('botzin_sim_cast_ray_into');
    // The ray block: 6 floats of segment the shell writes, then `t` and the normal (`botzin_sim_cast_block_ptr`).
    const castBlock = must('botzin_sim_cast_block_ptr', handle);
    let castView: Float32Array | undefined;
    // The tick fraction cell (`botzin_sim_frame_alpha_ptr`, T-400): one double `botzin_sim_frame_at` reads, so no double is
    // boxed for the call.
    // A sim released before T-400 has no cell export: `frameAt` then passes the fraction by value, as it did before.
    const cellExport = exports.botzin_sim_frame_at;
    const frameAtExport = isWasmFunction(cellExport) ? cellExport : undefined;
    const alphaCell =
      frameAtExport === undefined
        ? 0
        : must('botzin_sim_frame_alpha_ptr', handle);
    let alphaView: Float64Array | undefined;

    /** The latest simulated tick. */
    const tick = () => number('botzin_sim_tick', tickExport(handle));

    /**
     * Writes the snapshot of the latest tick with the tick fraction `alpha` and returns a copy of its bytes (a
     * copy, so a later growth of linear memory cannot invalidate them).
     */
    const snapshot = (alpha: number) => {
      const reason = must('botzin_sim_snapshot', handle, alpha);

      if (reason !== 0) {
        return new SimStepError('snapshot', reason);
      }

      const pointer = must('botzin_sim_snapshot_ptr', handle);
      const length = must('botzin_sim_snapshot_len', handle);

      return new Uint8Array(memory.buffer.slice(pointer, pointer + length));
    };

    /**
     * Writes the frame of the latest tick with the tick fraction `alpha` (`botzin_sim_frame`, T-165) and hands its place
     * in linear memory to `read` (the frame reader), which reads it in place: nothing is copied. Returns what `read`
     * returns, or the failure. A session reads either frames or snapshots, not both (they share the pending events).
     */
    const frame = <T>(
      alpha: number,
      read: (memory: ArrayBufferLike, pointer: number, length: number) => T
    ): SimStepError | T =>
      readFrame(number('botzin_sim_frame', frameExport(handle, alpha)), read);

    /**
     * {@link frame} with the tick fraction in `block.alpha` written into the module's fraction cell instead of passed as
     * an argument, so the double is not boxed for the call (T-400). The same frame bytes and the same `f32` rounding.
     */
    const frameAt = <T>(
      block: { readonly alpha: number },
      read: (memory: ArrayBufferLike, pointer: number, length: number) => T
    ): SimStepError | T => {
      if (frameAtExport === undefined) {
        return readFrame(
          number('botzin_sim_frame', frameExport(handle, block.alpha)),
          read
        );
      }

      if (alphaView?.buffer !== memory.buffer) {
        alphaView = new Float64Array(memory.buffer, alphaCell, 1);
      }

      alphaView[0] = block.alpha;

      return readFrame(
        number('botzin_sim_frame_at', frameAtExport(handle)),
        read
      );
    };

    /** What both frame calls do after the export ran: the failure, or the frame read in place. */
    const readFrame = <T>(
      reason: number,
      read: (memory: ArrayBufferLike, pointer: number, length: number) => T
    ): SimStepError | T => {
      if (reason !== 0) {
        return new SimStepError('snapshot', reason);
      }

      const pointer = number('botzin_sim_frame_ptr', framePtrExport(handle));
      const length = number('botzin_sim_frame_len', frameLenExport(handle));

      if (frameView?.buffer !== memory.buffer) {
        frameView = new Uint8Array(memory.buffer);
      }

      // Bit 0 of the flags (`frame::FLAG_TAIL`, byte 6): this frame carries the tick's HUD and events.
      if (((frameView[pointer + 6] ?? 0) & 1) !== 0) {
        tickFrameLength = length;
      }

      return read(memory.buffer, pointer, length);
    };

    /**
     * The byte length of the last frame that carried a tick's tail (the whole frame the shell reads once per tick), 0
     * before the first; for the dev Inspector's snapshot size.
     */
    const frameBytes = () => tickFrameLength;

    /**
     * The camera's pull-in ray (`botzin_sim_cast_ray`, Torque coordinates): the fraction `t` of the segment from
     * `(x0, y0, z0)` to `(x1, y1, z1)` at the first terrain or static surface, or `-1` for a miss. It allocates
     * nothing and changes nothing.
     */
    const castRay = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number
    ) => must('botzin_sim_cast_ray', handle, x0, y0, z0, x1, y1, z1);

    /**
     * The camera's and the debris' ray in one call with no double crossing it (`botzin_sim_cast_ray_into`, T-340): the segment
     * goes through the module's ray block (a `Float32Array` store is the same rounding to `f32` as the by-value export's
     * parameters), and the result comes back into `out`: `out[0]` the fraction (`-1` for a miss), `out[1..3]` the unit normal
     * (zeros for a miss). It allocates nothing and changes nothing.
     */
    const castRayInto = (
      from: readonly [number, number, number],
      to: readonly [number, number, number],
      out: Float64Array
    ) => {
      if (castView?.buffer !== memory.buffer) {
        castView = new Float32Array(memory.buffer, castBlock, 10);
      }

      castView[0] = from[0];
      castView[1] = from[1];
      castView[2] = from[2];
      castView[3] = to[0];
      castView[4] = to[1];
      castView[5] = to[2];
      castIntoExport(handle, 0);
      out[0] = castView[6] ?? -1;
      out[1] = castView[7] ?? 0;
      out[2] = castView[8] ?? 0;
      out[3] = castView[9] ?? 0;
    };

    /** One component of the unit normal at the surface `castRay` hits for the same segment (`axis` 0, 1, 2). */
    const castRayNormal = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      axis: number
    ) =>
      must('botzin_sim_cast_ray_normal', handle, x0, y0, z0, x1, y1, z1, axis);

    /**
     * The footprint's ray (`botzin_sim_cast_terrain_ray`, T-185): `castRay` over the terrain alone, the only surface a print is
     * left on (`player.cc:2138`). `-1` for a miss. It allocates nothing and changes nothing.
     */
    const castTerrainRay = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number
    ) => must('botzin_sim_cast_terrain_ray', handle, x0, y0, z0, x1, y1, z1);

    /** One component of the unit normal at the terrain surface `castTerrainRay` hits for the same segment (`axis` 0, 1, 2). */
    const castTerrainRayNormal = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      axis: number
    ) =>
      must(
        'botzin_sim_cast_terrain_ray_normal',
        handle,
        x0,
        y0,
        z0,
        x1,
        y1,
        z1,
        axis
      );

    /**
     * The bot strike `index` ends on in the latest state (`botzin_sim_lightning_target`, T-235; `lightning::pick_bot_target`):
     * writes its centre (Torque x, y, z) into `out` and returns true, or returns false for no target. `rule` is the
     * lightning bridge's parameter block. It reads the state and the world only and allocates nothing.
     */
    const lightningTarget = (
      rule: { readonly length: number; readonly pointer: number },
      seed: readonly [number, number],
      index: number,
      out: Float32Array
    ) => {
      /** One number of the answer (`axis` 0 is the found flag, 1 to 3 the centre). */
      const read = (axis: number) =>
        must(
          'botzin_sim_lightning_target',
          handle,
          rule.pointer,
          rule.length,
          seed[0] >>> 0,
          seed[1] >>> 0,
          index,
          axis
        );

      if (read(0) !== 1) {
        return false;
      }
      out[0] = read(1);
      out[1] = read(2);
      out[2] = read(3);

      return true;
    };

    /** A byte view of linear memory for the frame flags, kept until memory grows. */
    let frameView: Uint8Array | undefined;

    /** See {@link frameBytes}. */
    let tickFrameLength = 0;

    /** The module's view of the aid's samples, kept while linear memory keeps the same buffer and address. */
    let pathView: Float32Array | undefined;

    /** The module's view of the aid's end record, kept like `pathView`. */
    let endView: Float32Array | undefined;

    /**
     * Traces the trajectory aid's path for the turn client's bot (`botzin_sim_trajectory`, `GuiTrajectoryHud`, T-156) and
     * copies its samples into `target` (`x, y, z, fraction, dx, dy, dz, 0` per sample, 8 floats). Returns the number
     * of samples, 0 when the aid draws nothing. It changes no match state, and allocates nothing once `target` is sized
     * for the original's 80 samples (the view over linear memory is kept until memory grows).
     */
    const trajectory = (target: Float32Array) => {
      const count = must('botzin_sim_trajectory', handle);

      if (count === 0) {
        return 0;
      }

      const pointer = must('botzin_sim_trajectory_ptr', handle);
      const floats = Math.min(count * PATH_SAMPLE_FLOATS, target.length);

      if (
        pathView?.buffer !== memory.buffer ||
        pathView.byteOffset !== pointer
      ) {
        pathView = new Float32Array(
          memory.buffer,
          pointer,
          PATH_MAX_SAMPLES * PATH_SAMPLE_FLOATS
        );
      }

      target.set(pathView.subarray(0, floats));

      return Math.floor(floats / PATH_SAMPLE_FLOATS);
    };

    /**
     * Copies the end record of the last `trajectory` call into `target` (`PATH_END_FLOATS` floats: `hit` 1 or 0, the hit
     * point, the surface normal, 0; T-172, the end marker of `bin:0x4e8229..0x4e8321`). Returns whether the path ended on a hit.
     */
    const trajectoryEnd = (target: Float32Array) => {
      const pointer = must('botzin_sim_trajectory_end_ptr', handle);

      if (endView?.buffer !== memory.buffer || endView.byteOffset !== pointer) {
        endView = new Float32Array(memory.buffer, pointer, PATH_END_FLOATS);
      }

      target.set(endView);

      return target[0] === 1;
    };

    /**
     * The shapes every client's `fxShapeReplicator`s create (T-230), as a copy: `REPLICA_FLOATS` (17) floats each, the
     * replicator's index, the 3 x 4 object-to-world rows, the scale and a zero (`packages/sim/src/replicator.rs`). Empty for
     * a map without replicators or a session without shape files. Called once when the scene is built.
     */
    const replicas = () => {
      const length = must('botzin_sim_replicas_len', handle);

      if (length === 0) {
        return new Float32Array(0);
      }

      return new Float32Array(
        memory.buffer,
        must('botzin_sim_replicas_ptr', handle),
        length
      ).slice();
    };

    /**
     * The CPU seats' loadouts the simulation rolled at the start (`botzin_sim_cpu_loadouts_*`, ADR 0061), in client
     * order; empty without CPU seats. Called once for the warm-up stage.
     */
    const cpuLoadouts = (): readonly CpuLoadout[] => {
      const length = must('botzin_sim_cpu_loadouts_len', handle);

      if (length === 0) {
        return [];
      }
      const text = new TextDecoder().decode(
        new Uint8Array(
          memory.buffer,
          must('botzin_sim_cpu_loadouts_ptr', handle),
          length
        )
      );
      const parsed: unknown = JSON.parse(text);

      return Array.isArray(parsed) ? parsed.filter(isCpuLoadout) : [];
    };

    /**
     * The CPU tuning tables (`botzin_sim_cpu_tuning_*`, T-521) for the debug `cpu` lever group: `read` is the tables in
     * force as the simulation's JSON; `write` sets them (an empty string restores the defaults) and returns 0 when set,
     * else the refusal (9: no session, 12: a rollback session, 1: not the tables' JSON, 2: a value out of range).
     */
    const cpuTuning = {
      /** The tables in force, as JSON. */
      read: () => {
        const length =
          exports.botzin_sim_cpu_tuning_session_len === undefined
            ? must('botzin_sim_cpu_tuning_len')
            : must('botzin_sim_cpu_tuning_session_len', handle);

        return new TextDecoder().decode(
          new Uint8Array(
            memory.buffer,
            must('botzin_sim_cpu_tuning_ptr'),
            length
          )
        );
      },
      /** Sets the tables from `json`; 0 when set, else the simulation's refusal code. */
      write: (json: string) => {
        const buffer = put(new TextEncoder().encode(json));

        try {
          return must(
            'botzin_sim_cpu_tuning_set',
            handle,
            buffer.pointer,
            buffer.length
          );
        } finally {
          release(buffer);
        }
      }
    };

    /** Releases the match. The session must not be used afterwards. */
    const free = () => {
      invoke('botzin_sim_free', handle);
    };

    return {
      castRay,
      castRayInto,
      castRayNormal,
      castTerrainRay,
      castTerrainRayNormal,
      cpuLoadouts,
      cpuTuning,
      frame,
      frameAt,
      frameBytes,
      free,
      lightningTarget,
      replicas,
      snapshot,
      tick,
      tickMs,
      trajectory,
      trajectoryEnd
    };
  };

  /**
   * The sandbox command calls of a session (T-183): `debug` queues a command and `debugOutcome` reads the latest result.
   * A local sandbox applies the command after its next tick; a rollback sandbox applies it on both peers after the same
   * tick and reports this peer's own commands once that tick is confirmed. Any other session refuses with a code.
   */
  const sandboxCommands = (handle: number) => {
    /**
     * Queues a debug command (JSON of the schema's `DebugCommand`, T-183) for after the next tick: a sandbox session only
     * (6: does not parse, 12 or 15: not a sandbox, 17: a rollback sandbox cannot queue more). Returns undefined, or the
     * module's refusal code.
     */
    const debug = (command: string) => {
      const buffer = put(new TextEncoder().encode(command));

      try {
        const reason = must(
          'botzin_sim_debug',
          handle,
          buffer.pointer,
          buffer.length
        );

        return reason === 0 ? undefined : new SimStepError('debug', reason);
      } finally {
        release(buffer);
      }
    };

    let latest: DebugOutcome | null = null;
    /** Reads the sandbox's completed command count, decoding a refusal only when the count changes. */
    const debugOutcome = (): DebugOutcome | null => {
      const sequence = must('botzin_sim_debug_outcome', handle, 0);
      if (sequence === 0 || sequence === latest?.sequence) {
        return latest;
      }
      const length = must('botzin_sim_debug_outcome', handle, 2);
      latest = {
        applied: length === 0,
        message:
          length === 0
            ? 'Applied'
            : new TextDecoder().decode(
                new Uint8Array(
                  memory.buffer,
                  must('botzin_sim_debug_outcome', handle, 1),
                  length
                )
              ),
        sequence
      };
      return latest;
    };

    return {
      debug,
      ...(isWasmFunction(exports.botzin_sim_debug_outcome)
        ? { debugOutcome }
        : {})
    };
  };

  /** Copies the bytes the module left in its outgoing buffer after `reason` (0: written), or the failure. */
  const takeBytes = (handle: number, reason: number) => {
    if (reason !== 0) {
      return new SimStepError('resume', reason);
    }

    const length = must('botzin_net_outgoing_len', handle);
    const pointer = must('botzin_net_outgoing_ptr', handle);

    return new Uint8Array(memory.buffer.slice(pointer, pointer + length));
  };

  /** Passes `bytes` to the export `name(handle, ...before, pointer, length)`; undefined, or the failure. */
  const sendBytes = (
    name: string,
    what: 'receive' | 'resume',
    handle: number,
    before: readonly number[],
    bytes: Uint8Array
  ) => {
    const buffer = put(bytes);

    try {
      const reason = must(
        name,
        handle,
        ...before,
        buffer.pointer,
        buffer.length
      );

      return reason === 0 ? undefined : new SimStepError(what, reason);
    } finally {
      release(buffer);
    }
  };

  // spec: docs/specs/networking/classic-directory.md
  /**
   * Following a match without a seat, with the data the players already exchange and nothing else. A local session of the
   * same setup is the observer: it runs the same `MatchState` and tick function, with no extra client in the room. It
   * takes the match's hand-over once (`observeResume`), then the regular messages of every player (`observeMessage`) and
   * their departures (`observeDeparture`); the module simulates each tick as soon as every client's input for it is
   * final, and its snapshots and frames read the observer's latest state like a player's. A local session that already
   * stepped cannot observe, and an observer cannot step.
   *
   * A local session is also a source: `spectatorHandOver` and `spectatorFrames` write the same records a rollback
   * session writes (`checkpoint` and the messages of `outgoing`), for the clients it plays, sandbox commands included.
   */
  const spectator = (handle: number) => {
    /** The hand-over of this match (`botzin_sim_spectator_export_resume`): every tick played, as the players' own record. */
    const spectatorHandOver = () =>
      takeBytes(handle, must('botzin_sim_spectator_export_resume', handle));

    /**
     * The regular message seat `seat` would send for the ticks after `sinceTick`, at most 100 (`botzin_sim_spectator_export_frames`);
     * undefined when nothing is newer. Hand it to `observeMessage` with the same seat, or with `ANY_SEAT`.
     */
    const spectatorFrames = (seat: number, sinceTick: number) => {
      const bytes = takeBytes(
        handle,
        must(
          'botzin_sim_spectator_export_frames',
          handle,
          seat,
          sinceTick >>> 0
        )
      );

      return bytes instanceof Error || bytes.length > 0 ? bytes : undefined;
    };

    /** Takes the match's hand-over (a player's `checkpoint`, or `spectatorHandOver`), then simulates what it makes final. */
    const observeResume = (bytes: Uint8Array) =>
      sendBytes('botzin_sim_spectator_resume', 'resume', handle, [], bytes);

    /**
     * Takes the regular message player `seat` sent (the bytes a rollback session's `outgoing` wrote, or `spectatorFrames`),
     * `seat` `ANY_SEAT` inferring the sender from the frames, then simulates what it makes final. `nowMs` is a monotonic
     * clock. A gap (messages the observer never got) stalls it; take a new hand-over to go on.
     */
    const observeMessage = (seat: number, bytes: Uint8Array, nowMs: number) =>
      sendBytes(
        'botzin_sim_spectator_receive',
        'receive',
        handle,
        [seat, Math.trunc(nowMs) >>> 0],
        bytes
      );

    /** Takes the departure bytes of a seat that left on purpose (a rollback session's `farewell`). */
    const observeDeparture = (bytes: Uint8Array) =>
      sendBytes('botzin_sim_spectator_departure', 'resume', handle, [], bytes);

    return {
      observeDeparture,
      observeMessage,
      observeResume,
      spectatorFrames,
      spectatorHandOver
    };
  };

  /** Starts a local match; the session it returns owns the module's handle until `free`. */
  const createSession = (documents: SimDocuments) => {
    const handle = open('botzin_sim_create', documents, []);

    if (handle instanceof Error) {
      return handle;
    }

    const block = inputBlock(handle, 'botzin_sim_step_inputs');

    if (block instanceof Error) {
      invoke('botzin_sim_free', handle);

      return block;
    }

    const { stepInputs } = block;
    const latestTick = bind('botzin_sim_tick');

    /**
     * Advances one tick with `inputs` written into the module's input block (ADR 0029): nothing is encoded or allocated.
     * `tick` is the tick being run (`tick() + 1`, the default); without inputs the module steps with neutral inputs.
     * Returns undefined, or the failure.
     */
    const step = (tick?: number, inputs: InputBatch = NO_INPUTS) => {
      const count = stage(block, inputs);

      if (count instanceof Error) {
        return count;
      }

      const reason = number(
        'botzin_sim_step_inputs',
        stepInputs(
          handle,
          tick ?? number('botzin_sim_tick', latestTick(handle)) + 1,
          count
        )
      );

      return reason === 0 ? undefined : new SimStepError('step', reason);
    };

    /**
     * Advances one tick from one MessagePack `TickInputs` for `tick() + 1` (`botzin_sim_step`, the validator's and the
     * tools' path); without it the module steps with neutral inputs. Kept for the parity tests; no match path uses it.
     */
    const stepEncoded = (inputs?: Uint8Array) => {
      const buffer = inputs === undefined ? undefined : put(inputs);

      try {
        const reason = must(
          'botzin_sim_step',
          handle,
          buffer?.pointer ?? 0,
          buffer?.length ?? 0
        );

        return reason === 0 ? undefined : new SimStepError('step', reason);
      } finally {
        if (buffer !== undefined) {
          release(buffer);
        }
      }
    };

    return {
      ...common(handle),
      ...sandboxCommands(handle),
      ...spectator(handle),
      step,
      stepEncoded
    };
  };

  /** Reads `count` `u32` words the module wrote (`botzin_net_stats` or `botzin_net_hashes`), as a copy. */
  const words = (handle: number, which: number, count: number) => {
    const pointer = must('botzin_net_words_ptr', handle, which);

    return new Uint32Array(memory.buffer.slice(pointer, pointer + count * 4));
  };

  /**
   * Starts a rollback session for the client `localClient` of a setup of two to ten clients (ADR 0006, ADR 0010). The
   * shell calls `step` with the local input, `receive` with each message a peer sent and `outgoing` for what to
   * send; prediction, rollback, delay and the confirmed hashes are the module's. `nowMs` is a monotonic clock in
   * whole milliseconds, which only the module's delay controller reads.
   */
  const createNetSession = (documents: SimDocuments, localClient: number) => {
    const handle = open('botzin_net_create', documents, [localClient]);

    if (handle instanceof Error) {
      return handle;
    }

    const block = inputBlock(handle, 'botzin_net_step_inputs');

    if (block instanceof Error) {
      invoke('botzin_sim_free', handle);

      return block;
    }

    const { stepInputs } = block;

    /** Whole milliseconds as the unsigned 32-bit number the module takes. */
    const clock = (nowMs: number) => Math.trunc(nowMs) >>> 0;

    /** Whether the next `step` would run a tick; false while the window is full or the limit is reached. */
    const ready = () => must('botzin_net_ready', handle) === 1;

    /**
     * Runs one tick with the local player's input written into the module's input block (ADR 0029; the module takes the
     * record of the local client, or the neutral input when there is none), or reports `'stalled'` when the module
     * cannot advance yet. Nothing is encoded or allocated.
     */
    const step = (nowMs: number, inputs: InputBatch = NO_INPUTS) => {
      const count = stage(block, inputs);

      if (count instanceof Error) {
        return count;
      }

      const reason = number(
        'botzin_net_step_inputs',
        stepInputs(handle, clock(nowMs), count)
      );

      if (reason === STALLED) {
        return 'stalled' as const;
      }

      return reason === 0
        ? ('advanced' as const)
        : new SimStepError('step', reason);
    };

    /**
     * Runs one tick from one MessagePack `TickInputs` (`botzin_net_step`; its tick label is ignored). Kept for the parity
     * tests; no match path uses it.
     */
    const stepEncoded = (nowMs: number, inputs?: Uint8Array) => {
      const buffer = inputs === undefined ? undefined : put(inputs);

      try {
        const reason = must(
          'botzin_net_step',
          handle,
          clock(nowMs),
          buffer?.pointer ?? 0,
          buffer?.length ?? 0
        );

        if (reason === STALLED) {
          return 'stalled' as const;
        }

        return reason === 0
          ? ('advanced' as const)
          : new SimStepError('step', reason);
      } finally {
        if (buffer !== undefined) {
          release(buffer);
        }
      }
    };

    /** Hands over one message from the other peer; a damaged message is dropped and returned as the failure. */
    const receive = (nowMs: number, message: Uint8Array, peer?: number) => {
      const buffer = put(message);

      try {
        const time = clock(nowMs);
        const reason =
          peer === undefined
            ? must(
                'botzin_net_receive',
                handle,
                time,
                buffer.pointer,
                buffer.length
              )
            : must(
                'botzin_net_receive_from',
                handle,
                time,
                buffer.pointer,
                buffer.length,
                peer
              );

        return reason === 0 ? undefined : new SimStepError('receive', reason);
      } finally {
        release(buffer);
      }
    };

    /** The message to send to the other peer now, or undefined when there is nothing to say. */
    const outgoing = (nowMs: number, peer?: number) => {
      const reason =
        peer === undefined
          ? must('botzin_net_outgoing', handle, clock(nowMs))
          : must('botzin_net_outgoing_to', handle, clock(nowMs), peer);

      if (reason !== 0) {
        return new SimStepError('step', reason);
      }

      const length = must('botzin_net_outgoing_len', handle);

      if (length === 0) {
        return undefined;
      }

      const pointer = must('botzin_net_outgoing_ptr', handle);

      return new Uint8Array(memory.buffer.slice(pointer, pointer + length));
    };

    /** The session's counters, read from the words `botzin_net_stats` writes (its doc comment gives the order). */
    const stats = (): NetStats => {
      const [
        tick = 0,
        confirmedTick = 0,
        delay = 0,
        rollbacks = 0,
        resimulated = 0,
        maxDepth = 0,
        stalls = 0,
        predicted = 0,
        received = 0,
        rejected = 0,
        delayChanges = 0,
        maxDelay = 0,
        desyncTick = 0
      ] = words(handle, 0, must('botzin_net_stats', handle));

      return {
        confirmedTick,
        delay,
        delayChanges,
        desyncTick,
        maxDelay,
        maxDepth,
        predicted,
        received,
        rejected,
        resimulated,
        rollbacks,
        stalls,
        tick
      };
    };

    /** The state hash of every confirmed tick from `fromTick` on, oldest first. */
    const hashes = (fromTick = 0): readonly ConfirmedHash[] => {
      const count = must('botzin_net_hashes', handle, fromTick);
      const values = words(handle, 1, count);

      return Array.from({ length: Math.floor(count / 3) }, (_, row) => ({
        hash: `${(values[row * 3 + 2] ?? 0).toString(16).padStart(8, '0')}${(
          values[row * 3 + 1] ?? 0
        )
          .toString(16)
          .padStart(8, '0')}`,
        tick: values[row * 3] ?? 0
      }));
    };

    /** Stops the module from simulating beyond `tick` (0 lifts the limit). */
    const limit = (tick: number) => {
      must('botzin_net_set_limit', handle, tick);
    };

    /** Copies the bytes the module left in its outgoing buffer after `reason` (0: written), or the failure. */
    const takeOutgoing = (reason: number) => {
      if (reason !== 0) {
        return new SimStepError('resume', reason);
      }

      const length = must('botzin_net_outgoing_len', handle);
      const pointer = must('botzin_net_outgoing_ptr', handle);

      return new Uint8Array(memory.buffer.slice(pointer, pointer + length));
    };

    // spec: docs/specs/game/scenes/match.md#reconnecting
    /** This peer's durable checkpoint of the match (`botzin_net_checkpoint`): what it knows of the match's inputs. */
    const checkpoint = () =>
      takeOutgoing(must('botzin_net_checkpoint', handle));

    /** The hand-over an observer takes (`observeResume` of a local session): the same record as `checkpoint`. */
    const spectatorHandOver = () => checkpoint();

    /**
     * The hand-over for the peer of seat `peer` (the only other one when omitted), which joined again
     * (`botzin_net_export_resume_to`); it may re-simulate a tick, so the caller reads the latest snapshot again.
     */
    const exportResume = (peer?: number) =>
      takeOutgoing(
        peer === undefined
          ? must('botzin_net_export_resume', handle)
          : must('botzin_net_export_resume_to', handle, peer)
      );

    /**
     * This seat's departure (`botzin_net_farewell`): its last stamped tick and the inputs the other seats may still
     * lack, at most 4 KiB, for every other seat and the directory.
     */
    const farewell = () => takeOutgoing(must('botzin_net_farewell', handle));

    /**
     * Merges another seat's departure (`botzin_net_receive_departure`); a rollback it causes changes the latest
     * state, so the caller reads the latest snapshot again.
     */
    const receiveDeparture = (bytes: Uint8Array) => {
      const buffer = put(bytes);

      try {
        const reason = must(
          'botzin_net_receive_departure',
          handle,
          buffer.pointer,
          buffer.length
        );

        return reason === 0 ? undefined : new SimStepError('resume', reason);
      } finally {
        release(buffer);
      }
    };

    /** Records that `seat` left after its stamped tick `tick`, learned without its bytes (`botzin_net_depart_at`). */
    const departAt = (seat: number, tick: number) => {
      const reason = must('botzin_net_depart_at', handle, seat, tick >>> 0);

      return reason === 0 ? undefined : new SimStepError('resume', reason);
    };

    /** The agreed departures, `{ seat, tick }`, ascending by seat (`botzin_net_departures`). */
    const departures = (): readonly SeatDeparture[] => {
      const values = words(handle, 2, must('botzin_net_departures', handle));

      return Array.from(
        { length: Math.floor(values.length / 2) },
        (_, row) => ({
          seat: values[row * 2] ?? 0,
          tick: values[row * 2 + 1] ?? 0
        })
      );
    };

    /** Merges the other peer's hand-over, or this peer's own checkpoint, into the session (`botzin_net_resume`). */
    const mergeResume = (bytes: Uint8Array, localTail = false) => {
      // Earlier pinned builds restore the elected checkpoint without the optional local tail.
      if (localTail && !isWasmFunction(exports.botzin_net_restore_local_tail))
        return undefined;
      const buffer = put(bytes);

      try {
        const reason = must(
          localTail ? 'botzin_net_restore_local_tail' : 'botzin_net_resume',
          handle,
          buffer.pointer,
          buffer.length
        );

        return reason === 0 ? undefined : new SimStepError('resume', reason);
      } finally {
        release(buffer);
      }
    };

    // spec: docs/specs/networking/match-report.md#signed-replay
    /**
     * Starts recording the signed replay (`botzin_net_start_replay`, T-526): the header document of
     * `packages/sim/src/ffi/replay.rs`, room for `maxTicks` ticks and `maxRuns` input runs per client. Before the first
     * tick only. Returns the failure, or undefined.
     */
    const startReplay = (header: string, maxTicks: number, maxRuns: number) => {
      const buffer = put(new TextEncoder().encode(header));

      try {
        const reason = must(
          'botzin_net_start_replay',
          handle,
          buffer.pointer,
          buffer.length,
          maxTicks >>> 0,
          maxRuns >>> 0
        );

        return reason === 0 ? undefined : new SimStepError('replay', reason);
      } finally {
        release(buffer);
      }
    };

    /** Sets the local seat's signer from its 32-byte per-match secret (`botzin_net_replay_signer`, INV-NET-007). */
    const replaySigner = (secret: Uint8Array) => {
      const buffer = put(secret);

      try {
        const reason = must('botzin_net_replay_signer', handle, buffer.pointer);

        return reason === 0 ? undefined : new SimStepError('replay', reason);
      } finally {
        release(buffer);
      }
    };

    /**
     * Seat `client`'s 64-byte signature of the checkpoint at `tick` when the recorder holds it
     * (`botzin_net_replay_signature`); undefined when it holds none.
     */
    const replaySignature = (client: number, tick: number) => {
      const buffer = put(new Uint8Array(64));

      try {
        const reason = must(
          'botzin_net_replay_signature',
          handle,
          client,
          tick >>> 0,
          buffer.pointer
        );

        return reason === 0
          ? new Uint8Array(
              memory.buffer.slice(buffer.pointer, buffer.pointer + 64)
            )
          : undefined;
      } finally {
        release(buffer);
      }
    };

    /**
     * Verifies and keeps seat `client`'s signature of the checkpoint at `tick` (`botzin_net_replay_add_signature`).
     * Returns the module's code: 0 kept, 21 not confirmed here yet (offer it again later), 23 forged, else refused.
     */
    const addReplaySignature = (
      client: number,
      tick: number,
      signature: Uint8Array
    ) => {
      if (signature.length !== 64) return 11;
      const buffer = put(signature);

      try {
        return must(
          'botzin_net_replay_add_signature',
          handle,
          client,
          tick >>> 0,
          buffer.pointer
        );
      } finally {
        release(buffer);
      }
    };

    /** The last tick the recorder recorded, 0 when not recording (`botzin_net_replay_tick`). */
    const replayTick = () => must('botzin_net_replay_tick', handle) >>> 0;

    /** The 32-byte match id every chunk signature signs (`botzin_net_replay_match_id`), or the failure. */
    const replayMatchId = () => {
      const buffer = put(new Uint8Array(32));

      try {
        const reason = must(
          'botzin_net_replay_match_id',
          handle,
          buffer.pointer
        );

        return reason === 0
          ? new Uint8Array(
              memory.buffer.slice(buffer.pointer, buffer.pointer + 32)
            )
          : new SimStepError('replay', reason);
      } finally {
        release(buffer);
      }
    };

    /** Signs the tail checkpoint with the local key once the verdict is confirmed (`botzin_net_replay_sign_end`). */
    const replaySignEnd = () => {
      const reason = must('botzin_net_replay_sign_end', handle);

      return reason === 0 ? undefined : new SimStepError('replay', reason);
    };

    /** The replay up to `endTick` with the end `reason` (`botzin_net_export_replay`), or the failure. */
    const exportReplay = (endTick: number, reason: string) => {
      const buffer = put(new TextEncoder().encode(reason));

      try {
        const code = must(
          'botzin_net_export_replay',
          handle,
          endTick >>> 0,
          buffer.pointer,
          buffer.length
        );

        if (code !== 0) return new SimStepError('replay', code);

        const length = must('botzin_net_outgoing_len', handle);
        const pointer = must('botzin_net_outgoing_ptr', handle);

        return new Uint8Array(memory.buffer.slice(pointer, pointer + length));
      } finally {
        release(buffer);
      }
    };

    /** Receipt signing is optional on earlier pinned simulations. All output buffers are copied before release. */
    const recovery = !isWasmFunction(exports.botzin_ranked_epoch_begin)
      ? undefined
      : {
          /** Verifies a peer receipt, or keeps it pending until its inputs are confirmed. */
          add: (client: number, receipt: Uint8Array) => {
            if (receipt.length !== 76) return 11;
            const bytes = put(receipt);
            try {
              return must(
                'botzin_ranked_receipt_add',
                handle,
                client,
                bytes.pointer
              );
            } finally {
              release(bytes);
            }
          },
          /** Opens an authored input epoch; the module returns its first tick after the installed history. */
          begin: (header: string, secret: Uint8Array, epoch: number) => {
            if (secret.length !== 32) return new SimStepError('replay', 11);
            const doc = put(new TextEncoder().encode(header));
            const seed = put(secret);
            const out = put(new Uint8Array(4));
            try {
              const code = must(
                'botzin_ranked_epoch_begin',
                handle,
                doc.pointer,
                doc.length,
                seed.pointer,
                epoch,
                out.pointer
              );
              return code === 0
                ? new DataView(memory.buffer).getUint32(out.pointer, true)
                : new SimStepError('replay', code);
            } finally {
              release(out);
              release(seed);
              release(doc);
            }
          },
          /** Exports only proof material held by the recorder for transfer beside the corresponding history. */
          exportProof: () => {
            if (!isWasmFunction(exports.botzin_ranked_proof_export))
              return undefined;
            const proof = takeOutgoing(
              must('botzin_ranked_proof_export', handle)
            );
            return proof instanceof Error ? undefined : proof;
          },
          /** Stages proofs for re-verification as the fresh recorder replays the survivor's history. */
          importProof: (proof: Uint8Array) => {
            if (!isWasmFunction(exports.botzin_ranked_proof_import)) return 13;
            const bytes = put(proof);
            try {
              return must(
                'botzin_ranked_proof_import',
                handle,
                bytes.pointer,
                bytes.length
              );
            } finally {
              release(bytes);
            }
          },
          /** Registers the public key independently certified for a returning seat. */
          key: (client: number, epoch: number, key: Uint8Array) => {
            if (key.length !== 32) return 11;
            const bytes = put(key);
            try {
              return must(
                'botzin_ranked_epoch_key',
                handle,
                client,
                epoch,
                bytes.pointer
              );
            } finally {
              release(bytes);
            }
          },
          /** Cuts a disconnected seat at its last certified input tick. Incomplete proof still allows play. */
          lost: (client: number) => {
            const out = put(new Uint8Array(4));
            try {
              const code = must(
                'botzin_ranked_peer_lost',
                handle,
                client,
                out.pointer
              );
              return {
                boundary: new DataView(memory.buffer).getUint32(
                  out.pointer,
                  true
                ),
                code
              };
            } finally {
              release(out);
            }
          },
          /** Returns zero when the recorder has every signature and receipt for this report. */
          ready: (end: number) => {
            const out = put(new Uint8Array(6));
            try {
              return must(
                'botzin_ranked_report_ready',
                handle,
                end,
                out.pointer
              );
            } finally {
              release(out);
            }
          },
          /** Signs a tick stamped by this device; zero requests the most recent stamp. */
          receipt: (tick: number) => {
            const out = put(new Uint8Array(76));
            try {
              const code = must(
                'botzin_ranked_receipt',
                handle,
                tick,
                out.pointer
              );
              return code === 0
                ? new Uint8Array(
                    memory.buffer.slice(out.pointer, out.pointer + 76)
                  )
                : undefined;
            } finally {
              release(out);
            }
          }
        };

    /** Tells the module the other peer left. */
    const peerLeft = (peer?: number) => {
      const reason =
        peer === undefined
          ? must('botzin_net_peer_left', handle)
          : must('botzin_net_departed', handle, peer);

      return reason === 0 ? undefined : new SimStepError('step', reason);
    };

    return {
      ...common(handle),
      ...sandboxCommands(handle),
      addReplaySignature,
      checkpoint,
      departAt,
      departures,
      exportReplay,
      exportResume,
      farewell,
      hashes,
      limit,
      mergeResume,
      outgoing,
      /** Last gap-free tick authored by the named peer, before neutral fills its absence. */
      peerContiguous: (seat: number) =>
        isWasmFunction(exports.botzin_net_peer_contiguous)
          ? must('botzin_net_peer_contiguous', handle, seat) >>> 0
          : stats().confirmedTick,
      peerLeft,
      ready,
      receive,
      receiveDeparture,
      recovery,
      replayMatchId,
      replaySignature,
      replaySignEnd,
      replaySigner,
      replayTick,
      spectatorHandOver,
      startReplay,
      stats,
      step,
      stepEncoded
    };
  };

  /**
   * The pure lightning rules (T-203, `packages/sim/src/lightning.rs`): the strike clock and points, the thunder and the
   * bolt segments as the module's `botzin_lightning_*` exports compute them from the match seed. `capacity` is the most
   * segment records one `emit` may write. The bridge owns three scratch buffers in linear memory, freed by `dispose`; a
   * view over one is kept while memory keeps its buffer. Nothing here reads a session or changes one.
   */
  const createLightningBridge = (capacity: number) => {
    const block = put(new Uint8Array(LIGHTNING_PARAM_FLOATS * 4));
    const small = put(new Uint8Array(LIGHTNING_SMALL_FLOATS * 4));
    const records = put(new Uint8Array(capacity * LIGHTNING_RECORD_FLOATS * 4));

    if ([block, small, records].some((buffer) => buffer.pointer % 4 !== 0)) {
      return new SimExportError('botzin_sim_alloc (4-byte aligned)');
    }

    let views:
      | undefined
      | {
          block: Float32Array;
          buffer: ArrayBufferLike;
          records: Float32Array;
          small: Float32Array;
        };
    /** The views over the three buffers, made again only when memory has grown. */
    const current = () => {
      if (views?.buffer !== memory.buffer) {
        views = {
          block: new Float32Array(
            memory.buffer,
            block.pointer,
            LIGHTNING_PARAM_FLOATS
          ),
          buffer: memory.buffer,
          records: new Float32Array(
            memory.buffer,
            records.pointer,
            capacity * LIGHTNING_RECORD_FLOATS
          ),
          small: new Float32Array(
            memory.buffer,
            small.pointer,
            LIGHTNING_SMALL_FLOATS
          )
        };
      }

      return views;
    };
    /** Strike seeds are two `u32`s. */
    const word = (value: number) => value >>> 0;

    return {
      /** `Strike::deathAge`, seconds. */
      deathAge: () => must('botzin_lightning_death_age'),
      /** Frees the scratch buffers; the bridge must not be used afterwards. */
      dispose: () => {
        release(block);
        release(small);
        release(records);
      },
      /** Writes the segments of strike `index` at `age` and returns how many records; read them with `records`. */
      emit: (
        seed: readonly [number, number],
        index: number,
        age: number,
        end: readonly [number, number, number]
      ) =>
        must(
          'botzin_lightning_emit',
          block.pointer,
          block.length,
          word(seed[0]),
          word(seed[1]),
          index,
          age,
          end[0],
          end[1],
          end[2],
          records.pointer,
          records.length
        ),
      /** The record buffer of the last `emit`, valid until the next call. */
      records: () => current().records,
      /** Where the parameter block lies in linear memory, for a session's `lightningTarget`. */
      ruleBuffer: block,
      /** Writes the parameter block (`lightning::Rule::from_le_bytes`). */
      setRule: (floats: Float32Array) => {
        current().block.set(floats);
      },
      /** Strike `index`'s eight geometry floats (`lightning::strike_geometry`) into `out`; the module's code, 0 on success. */
      strike: (
        seed: readonly [number, number],
        index: number,
        out: Float32Array
      ) => {
        const code = must(
          'botzin_lightning_strike',
          block.pointer,
          block.length,
          word(seed[0]),
          word(seed[1]),
          index,
          small.pointer,
          small.length
        );

        out.set(current().small.subarray(0, 8));

        return code;
      },
      /** Strikes fired after `ticks` server ticks. */
      strikesByTick: (perMinute: number, ticks: number) =>
        must('botzin_lightning_strikes_by_tick', perMinute, ticks) >>> 0,
      /** The thunder of strike `index` (`after`, seconds, sound) into `out`; the module's code, 0 on success. */
      thunder: (
        seed: readonly [number, number],
        index: number,
        camera: readonly [number, number],
        strike: readonly [number, number],
        sounds: number,
        out: Float32Array
      ) => {
        const code = must(
          'botzin_lightning_thunder',
          word(seed[0]),
          word(seed[1]),
          index,
          camera[0],
          camera[1],
          strike[0],
          strike[1],
          sounds,
          small.pointer,
          small.length
        );

        out.set(current().small.subarray(0, 3));

        return code;
      }
    };
  };

  /** Runs a 32-byte-in, 32-byte-out export (`botzin_seat_public_key`, `botzin_seed_commitment`). */
  const derive32 = (name: string, input: Uint8Array) => {
    if (input.length !== 32) return new SimStepError('replay', 11);
    const source = put(input);
    const out = put(new Uint8Array(32));

    try {
      const code = must(name, source.pointer, out.pointer);

      return code === 0
        ? new Uint8Array(memory.buffer.slice(out.pointer, out.pointer + 32))
        : new SimStepError('replay', code);
    } finally {
      release(source);
      release(out);
    }
  };

  // spec: docs/specs/networking/match-report.md#commit-reveal-at-launch
  /**
   * The ranked match's pure integrity functions (T-526, `packages/sim/src/ffi/replay.rs`; INV-NET-007, INV-NET-009): a
   * seat's public key from its 32-byte secret, the commitment of a 32-byte nonce, and the seed of every seat's
   * revealed nonce. The shell supplies the randomness; nothing here reads or changes a session.
   */
  const rankedCrypto = {
    /** `SHA-256(nonce)` (`botzin_seed_commitment`), or the failure. */
    commitment: (nonce: Uint8Array) =>
      derive32('botzin_seed_commitment', nonce),
    /** The Ed25519 public key of `secret` (`botzin_seat_public_key`), or the failure. */
    publicKey: (secret: Uint8Array) =>
      derive32('botzin_seat_public_key', secret),
    /**
     * The seed of the seats' commit-reveal, in ascending client order (`botzin_seed_reveal`): the two `u32` words, the
     * index of the first seat whose reveal does not hash to its commitment, or the failure.
     */
    seed: (
      commits: readonly Uint8Array[],
      reveals: readonly Uint8Array[]
    ): Error | readonly [number, number] | { readonly badSeat: number } => {
      if (
        commits.length === 0 ||
        commits.length !== reveals.length ||
        [...commits, ...reveals].some((bytes) => bytes.length !== 32)
      )
        return new SimStepError('replay', 11);
      /** The 32-byte items laid end to end in a module buffer. */
      const joined = (list: readonly Uint8Array[]) => {
        const bytes = new Uint8Array(list.length * 32);
        list.forEach((item, index) => {
          bytes.set(item, index * 32);
        });
        return put(bytes);
      };
      const commitBuffer = joined(commits);
      const revealBuffer = joined(reveals);
      const out = put(new Uint8Array(8));

      try {
        const code = must(
          'botzin_seed_reveal',
          commitBuffer.pointer,
          revealBuffer.pointer,
          commits.length,
          out.pointer
        );

        if (code === 11) return new SimStepError('replay', code);
        if (code !== 0) return { badSeat: code - 1 };

        const words = new DataView(memory.buffer, out.pointer, 8);

        return [words.getUint32(0, true), words.getUint32(4, true)] as const;
      } finally {
        release(commitBuffer);
        release(revealBuffer);
        release(out);
      }
    }
  };

  return {
    createLightningBridge,
    createNetSession,
    createSession,
    ok: true as const,
    rankedCrypto
  };
};

/** A rollback session: the success value of `createNetSession`. */
export type NetSession = Exclude<
  ReturnType<SimModule['createNetSession']>,
  Error
>;

/** The ranked match's pure integrity functions: `SimModule['rankedCrypto']`. */
export type RankedCrypto = SimModule['rankedCrypto'];

/** The loaded module: the success value of `loadSimWasm`. */
export type SimModule = Exclude<Awaited<ReturnType<typeof loadSimWasm>>, Error>;

/** A running match session: the success value of `createSession`. */
export type SimSession = Exclude<ReturnType<SimModule['createSession']>, Error>;
