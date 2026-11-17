// TypeScript shell side of the movie crate (T-110, ADR 0007): it instantiates the module, copies a decoded movie into
// linear memory and reads poses back. The pose rule (key lookup, spline, slerp, pivot, loop) is Rust; the shell only
// moves numbers. No wasm-bindgen glue is involved.

/** The `ParticleEmitterData` fields the Rust emitter reads, with the one particle datablock it names. */
export type EmitterDataInput = {
  readonly ejectionOffset: number;
  readonly ejectionPeriodMs: number;
  readonly ejectionVelocity: number;
  readonly lifetimeMs: number;
  readonly lifetimeVarianceMs: number;
  readonly overrideAdvance: boolean;
  readonly particle: ParticleDataInput;
  readonly periodVarianceMs: number;
  readonly phiReferenceVel: number;
  readonly phiVariance: number;
  readonly thetaMax: number;
  readonly thetaMin: number;
  readonly velocityVariance: number;
};

/** One `fxSunLight` animation channel (`Anim*`, `Lerp*`, `Min*`, `Max*`, `*Keys`, `*Time`). */
export type FlareChannelInput = {
  readonly animate: boolean;
  readonly cycleSeconds: number;
  readonly interpolate: boolean;
  /** Upper-case letters `A`..`Z`, at most 16. */
  readonly keys: string;
  readonly max: number;
  readonly min: number;
};

/** What a flare frame returns (`fxSunLight::renderObject`'s inputs): all in Torque axes where a vector. */
export type FlareFrame = {
  /** The colour times the brightness (`glColor3f`). */
  readonly colour: readonly [number, number, number];
  /** The unit vector from the eye toward the sun. */
  readonly direction: readonly [number, number, number];
  /** The local flare's fade scale, 0 to 1. */
  readonly localScale: number;
  readonly rotationDegrees: number;
  /** The factor of the billboard's half-size. */
  readonly size: number;
};

/** The `fxSunLight` fields the Rust flare reads. */
export type FlareInput = {
  readonly azimuth: FlareChannelInput;
  readonly blueKeys: string;
  readonly brightness: FlareChannelInput;
  readonly brightnessStatic: number;
  readonly colour: FlareChannelInput;
  readonly colourStatic: readonly [number, number, number];
  readonly elevation: FlareChannelInput;
  readonly fadeTime: number;
  readonly flareSize: number;
  readonly greenKeys: string;
  readonly linkFlareSize: boolean;
  readonly lockToRealSun: boolean;
  readonly maxColour: readonly [number, number, number];
  readonly minColour: readonly [number, number, number];
  readonly rotation: FlareChannelInput;
  readonly singleColourKeys: boolean;
  readonly size: FlareChannelInput;
  readonly sunAzimuth: number;
  readonly sunElevation: number;
};

/** A movie to play: the path and the settings of the mission's `Movie`, `MoviePivot` and `Actor`. */
export type MovieInput = {
  /** The mission `Actor`'s `cyclic`. */
  readonly cyclic: boolean;
  readonly keys: readonly MovieKey[];
  /** The mission `Actor`'s `length`, in ticks. */
  readonly lengthTicks: number;
  /** The `MoviePivot`'s mission transform: position, axis and angle in degrees. */
  readonly pivot: {
    readonly axis: readonly [number, number, number];
    readonly degrees: number;
    readonly position: readonly [number, number, number];
  };
};

/** One transform key of an actor path, as `tooling/asset-headers` writes it (ticks of 32 ms, Torque axes). */
export type MovieKey = {
  readonly interpolation: number;
  readonly position: readonly [number, number, number];
  /** Quaternion `x, y, z, w`. */
  readonly rotation: readonly [number, number, number, number];
  readonly tick: number;
};

/** A pose in Torque axes: position and the rotation matrix, row by row. */
export type MoviePose = {
  readonly position: readonly [number, number, number];
  /** `m[row * 3 + column]`; Torque's convention (a positive angle turns clockwise). */
  readonly rotation: readonly number[];
};

/** A pose that a movie's `poseInto` fills: made once by the caller (`position` three numbers, `rotation` nine). */
export type MutableMoviePose = {
  readonly position: [number, number, number];
  readonly rotation: number[];
};

/** The `ParticleData` fields the Rust emitter reads (`script:base/server/fxdata.cs:34 "datablock ParticleData"`). */
export type ParticleDataInput = {
  /** Four colour keys, `colors[0..3]`, each red, green, blue, alpha. */
  readonly colors: readonly (readonly [number, number, number, number])[];
  readonly constantAcceleration: number;
  readonly dragCoefficient: number;
  readonly gravityCoefficient: number;
  readonly inheritedVelFactor: number;
  readonly lifetimeMs: number;
  readonly lifetimeVarianceMs: number;
  /** Four size keys. */
  readonly sizes: readonly number[];
  readonly spinRandomMax: number;
  readonly spinRandomMin: number;
  readonly spinSpeed: number;
  /** Four key times, fractions of the lifetime. */
  readonly times: readonly number[];
  readonly windCoefficient: number;
};

/** An effect: `slots` emitters of one datablock, and the cap on live particles across them (a port-only pool rule). */
export type ParticlesInput = {
  readonly cap: number;
  readonly emitter: EmitterDataInput;
  readonly slots: number;
};

/** Floats of one particle record: position (3), size, colour (4), spin radians. */
export const PARTICLE_RECORD_FLOATS = 9;

/** Floats of one oriented particle record: position (3), size, colour (4), velocity (3) (`ORIENTED_FLOATS`, `particles.rs`). */
export const ORIENTED_RECORD_FLOATS = 11;

/**
 * The cells of the trail block `createTrail` hands out (`f64` each, `trail.rs` `CELL_*`): the dry and wet emitters' particle
 * handles and slots, the mode, the emission's milliseconds, the segment's start and end and the water crossing (3 each).
 */
export const TRAIL = {
  cells: 16,
  crossing: 12,
  dryHandle: 0,
  drySlot: 1,
  from: 6,
  mode: 4,
  ms: 5,
  to: 9,
  wetHandle: 2,
  wetSlot: 3
} as const;

/** What a tick's trail segment emits (`trail.rs` `Mode`), the value of the {@link TRAIL} `mode` cell. */
export const TRAIL_MODE = {
  dry: 1,
  entering: 4,
  leaving: 3,
  none: 0,
  wet: 2
} as const;

/** Bytes of one flare key string in the encoded datablock: a count word and sixteen bytes. */
const FLARE_KEYS_BYTES = 20;

/** Floats a flare frame returns. */
const FLARE_FRAME_FLOATS = 9;

/** Indicates that the module lacks an export the shell needs, or that it returned the wrong kind. */
export class MovieWasmError extends Error {
  readonly code = 'movie-wasm' as const;
  readonly name = 'MovieWasmError';
}

/** Bytes of the header and of one key in the encoded movie (`ffi.rs`). */
const HEADER_BYTES = 40;
const KEY_BYTES = 36;

/** Floats of one pose record. */
const POSE_FLOATS = 12;

/** What `poseInto` and `pose` report for a time that is not finite, made once so the report allocates nothing (T-329). */
const POSE_NOT_FINITE = new MovieWasmError('the pose time is not finite');

/** Narrows an export to a callable. */
const isWasmFunction = (
  value: unknown
): value is (...args: number[]) => unknown => typeof value === 'function';

/** Encodes a movie in the layout `botzin_movie_create` reads. */
const encode = (movie: MovieInput) => {
  const buffer = new ArrayBuffer(HEADER_BYTES + movie.keys.length * KEY_BYTES);
  const view = new DataView(buffer);
  let cursor = 0;
  /** Writes a little-endian word. */
  const word = (value: number) => {
    view.setUint32(cursor, value, true);
    cursor += 4;
  };
  /** Writes a little-endian float. */
  const float = (value: number) => {
    view.setFloat32(cursor, value, true);
    cursor += 4;
  };

  word(movie.keys.length);
  word(movie.lengthTicks);
  word(movie.cyclic ? 1 : 0);
  movie.pivot.position.forEach(float);
  movie.pivot.axis.forEach(float);
  float(movie.pivot.degrees);
  for (const key of movie.keys) {
    word(key.tick);
    word(key.interpolation);
    key.position.forEach(float);
    key.rotation.forEach(float);
  }

  return new Uint8Array(buffer);
};

/** Encodes particle datablocks in the layout `botzin_particles_create` reads (`effects_ffi.rs`). */
const encodeParticles = (input: ParticlesInput) => {
  const { emitter } = input;
  const { particle } = emitter;
  const buffer = new ArrayBuffer(48 * 4);
  const view = new DataView(buffer);
  let cursor = 0;
  /** Writes an unsigned word. */
  const word = (value: number) => {
    view.setUint32(cursor, value, true);
    cursor += 4;
  };
  /** Writes a signed word. */
  const int = (value: number) => {
    view.setInt32(cursor, value, true);
    cursor += 4;
  };
  /** Writes a float. */
  const float = (value: number) => {
    view.setFloat32(cursor, value, true);
    cursor += 4;
  };

  word(input.slots);
  word(input.cap);
  float(emitter.ejectionOffset);
  int(emitter.ejectionPeriodMs);
  float(emitter.ejectionVelocity);
  int(emitter.lifetimeMs);
  int(emitter.lifetimeVarianceMs);
  word(emitter.overrideAdvance ? 1 : 0);
  int(emitter.periodVarianceMs);
  float(emitter.phiReferenceVel);
  float(emitter.phiVariance);
  float(emitter.thetaMax);
  float(emitter.thetaMin);
  float(emitter.velocityVariance);
  for (const color of particle.colors) {
    color.forEach(float);
  }
  particle.sizes.forEach(float);
  particle.times.forEach(float);
  float(particle.constantAcceleration);
  float(particle.dragCoefficient);
  float(particle.gravityCoefficient);
  float(particle.inheritedVelFactor);
  int(particle.lifetimeMs);
  int(particle.lifetimeVarianceMs);
  float(particle.spinRandomMax);
  float(particle.spinRandomMin);
  float(particle.spinSpeed);
  float(particle.windCoefficient);

  return new Uint8Array(buffer);
};

/** Encodes the flare datablock in the layout `botzin_flare_create` reads (`effects_ffi.rs`). */
const encodeFlare = (input: FlareInput) => {
  const channels = [
    input.colour,
    input.brightness,
    input.rotation,
    input.size,
    input.azimuth,
    input.elevation
  ];
  const buffer = new ArrayBuffer(
    (3 + 3 + 5 + 3 + 3) * 4 +
      channels.length * (5 * 4 + FLARE_KEYS_BYTES) +
      2 * FLARE_KEYS_BYTES
  );
  const view = new DataView(buffer);
  let cursor = 0;
  /** Writes an unsigned word. */
  const word = (value: number) => {
    view.setUint32(cursor, value, true);
    cursor += 4;
  };
  /** Writes a float. */
  const float = (value: number) => {
    view.setFloat32(cursor, value, true);
    cursor += 4;
  };
  /** Writes a key string: its length and sixteen bytes, zero padded. */
  const keys = (letters: string) => {
    word(letters.length);
    for (let index = 0; index < 16; index += 1) {
      view.setUint8(cursor + index, letters.charCodeAt(index) || 0);
    }
    cursor += 16;
  };

  word(input.lockToRealSun ? 1 : 0);
  word(input.linkFlareSize ? 1 : 0);
  word(input.singleColourKeys ? 1 : 0);
  input.colourStatic.forEach(float);
  float(input.brightnessStatic);
  float(input.flareSize);
  float(input.fadeTime);
  float(input.sunAzimuth);
  float(input.sunElevation);
  input.minColour.forEach(float);
  input.maxColour.forEach(float);
  for (const channel of channels) {
    word(channel.animate ? 1 : 0);
    word(channel.interpolate ? 1 : 0);
    float(channel.cycleSeconds);
    float(channel.min);
    float(channel.max);
    keys(channel.keys);
  }
  keys(input.greenKeys);
  keys(input.blueKeys);

  return new Uint8Array(buffer);
};

/** Instantiates the movie module from its bytes and returns its API, or the reason it cannot. */
export const loadMovieWasm = async (bytes: BufferSource) => {
  // Typed explicitly: `bun lint`'s type checker loses this overload's return type.
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(
    await WebAssembly.compile(bytes)
  );
  const { exports } = instance;
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    return new MovieWasmError('export memory is missing');
  }

  /**
   * Calls an export with up to four numeric arguments; a missing export is a bug in the module and fails the whole load.
   * Fixed arity, not rest and spread: those build an array per call, and the particle step, flare frame and movie pose
   * call this every frame (T-329). A WebAssembly export ignores the arguments past the ones it declares.
   */
  const call = (name: string, a: number, b: number, c: number, d: number) => {
    const exported = exports[name];

    if (!isWasmFunction(exported)) {
      throw new MovieWasmError(`export ${name} is missing`);
    }

    return exported(a, b, c, d);
  };

  /** Calls a numeric export. */
  const must = (name: string, a = 0, b = 0, c = 0, d = 0) => {
    const result = call(name, a, b, c, d);

    if (typeof result !== 'number') {
      throw new MovieWasmError(`export ${name} did not return a number`);
    }

    return result;
  };

  /** Calls an export that returns nothing. */
  const run = (name: string, a = 0, b = 0, c = 0, d = 0) => {
    call(name, a, b, c, d);
  };

  /** Builds a movie in Rust from decoded keys, or reports why it was refused. */
  const createMovie = (movie: MovieInput) => {
    try {
      const encoded = encode(movie);
      const input = must('botzin_movie_alloc', encoded.length);

      new Uint8Array(memory.buffer, input, encoded.length).set(encoded);

      const handle = must('botzin_movie_create', input, encoded.length);

      run('botzin_movie_dealloc', input, encoded.length);

      if (handle === 0) {
        return new MovieWasmError('the movie was refused as malformed');
      }

      let freed = false;
      /** The pose record in linear memory, re-made only when memory grew or the record moved. */
      const poseView = floatViewer();
      /** The time `poseInto` was given, as a cell for {@link poseFrom}. */
      const elapsedCell = new Float64Array(1);
      const poseExport = exports.botzin_movie_pose;
      const poseCellExport = exports.botzin_movie_pose_cell;
      const timeCellExport = exports.botzin_movie_time_cell;
      /** The handle's time cell in linear memory (Rust `botzin_movie_time_cell`), or 0 when the module has none. */
      const timeCellAddress: unknown = isWasmFunction(timeCellExport)
        ? timeCellExport(handle)
        : 0;
      let timeView: Float64Array | undefined;
      /**
       * Writes the pose at `cell[0]` ms into `target`. The time goes into the module's own cell and `botzin_movie_pose_cell`
       * reads it there, so no double crosses the call (the browser boxes one: 12 B per call, T-329). A module without the
       * cell exports falls back to `botzin_movie_pose`. Returns `true`, or the error `pose` would.
       */
      const poseFrom = (
        cell: Float64Array,
        target: MutableMoviePose
      ): MovieWasmError | true => {
        let pointer: unknown;

        if (
          typeof timeCellAddress === 'number' &&
          timeCellAddress > 0 &&
          isWasmFunction(poseCellExport)
        ) {
          if (timeView?.buffer !== memory.buffer) {
            timeView = new Float64Array(memory.buffer, timeCellAddress, 1);
          }

          timeView[0] = cell[0] ?? 0;
          pointer = poseCellExport(handle);
        } else {
          pointer = isWasmFunction(poseExport)
            ? poseExport(handle, cell[0] ?? 0)
            : undefined;
        }

        if (typeof pointer !== 'number') {
          throw new MovieWasmError(
            'export botzin_movie_pose did not return a number'
          );
        }

        if (pointer === 0) {
          return POSE_NOT_FINITE;
        }

        const record = poseView(pointer, POSE_FLOATS);
        const { position, rotation } = target;

        position[0] = record[0] ?? 0;
        position[1] = record[1] ?? 0;
        position[2] = record[2] ?? 0;
        for (let index = 0; index < 9; index += 1) {
          rotation[index] = record[3 + index] ?? 0;
        }

        return true;
      };

      return {
        /** Releases the Rust movie. */
        dispose: () => {
          if (!freed) {
            freed = true;
            run('botzin_movie_free', handle);
          }
        },
        /** The loop length in milliseconds (`length << 5`). */
        durationMs: must('botzin_movie_duration_ms', handle),
        /** The pose `elapsedMs` after playback began, at time scale 1: a new object each call. */
        pose: (elapsedMs: number): MoviePose | MovieWasmError => {
          const pointer = must('botzin_movie_pose', handle, elapsedMs);

          if (pointer === 0) {
            return new MovieWasmError('the pose time is not finite');
          }

          const [x = 0, y = 0, z = 0, ...rotation] = new Float32Array(
            memory.buffer.slice(
              pointer,
              pointer + POSE_FLOATS * Float32Array.BYTES_PER_ELEMENT
            )
          );

          return { position: [x, y, z], rotation };
        },
        /** {@link poseInto} with the time in `cell[0]`: a typed cell, so no freshly computed number is passed boxed. */
        poseFrom,
        /**
         * The pose `elapsedMs` after playback began, at time scale 1, written into `target` (the same numbers as
         * {@link pose}). Allocates nothing once `target` exists: `pose` makes a copy of the record, an array and an object
         * per call (T-329). Returns `true`, or the error `pose` would.
         */
        poseInto: (
          elapsedMs: number,
          target: MutableMoviePose
        ): MovieWasmError | true => {
          elapsedCell[0] = elapsedMs;

          return poseFrom(elapsedCell, target);
        }
      };
    } catch (error: unknown) {
      return error instanceof MovieWasmError
        ? error
        : new MovieWasmError(String(error));
    }
  };

  /** Copies encoded bytes into the module and returns the pointer, run through `create`, then frees the copy. */
  const createFrom = (name: string, encoded: Uint8Array) => {
    const input = must('botzin_movie_alloc', encoded.length);

    new Uint8Array(memory.buffer, input, encoded.length).set(encoded);

    const handle = must(name, input, encoded.length);

    run('botzin_movie_dealloc', input, encoded.length);

    return handle;
  };

  /** Makes a reader of one float block of linear memory; the view is re-made only when memory grew or the block moved. */
  const floatViewer = () => {
    let cached: Float32Array | undefined;

    return (pointer: number, count: number) => {
      if (
        cached?.buffer === memory.buffer &&
        cached.byteOffset === pointer &&
        cached.length === count
      ) {
        return cached;
      }

      cached = new Float32Array(memory.buffer, pointer, count);

      return cached;
    };
  };

  /** All of linear memory as floats, re-made only when memory grew; the reads of {@link copyFloats} index into it. */
  let memoryFloats: Float32Array | undefined;

  /**
   * Copies `count` floats from byte address `pointer` of linear memory to the start of `target`, with no view made per call
   * (a `Float32Array` over the block would be a new object whenever its length changed, which a particle count does every
   * frame, T-329). `pointer` is four-byte aligned, as every block the module hands out is.
   */
  const copyFloats = (pointer: number, count: number, target: Float32Array) => {
    if (memoryFloats?.buffer !== memory.buffer) {
      memoryFloats = new Float32Array(memory.buffer);
    }

    const all = memoryFloats;
    const from = pointer / Float32Array.BYTES_PER_ELEMENT;

    for (let index = 0; index < count; index += 1) {
      target[index] = all[from + index] ?? 0;
    }
  };

  /** Builds the particle emitters in Rust, or reports why they were refused. */
  const createParticles = (input: ParticlesInput) => {
    try {
      const handle = createFrom(
        'botzin_particles_create',
        encodeParticles(input)
      );

      if (handle === 0) {
        return new MovieWasmError('the particle datablocks were refused');
      }

      let freed = false;
      const emitInput = must('botzin_particles_input', handle);
      const emitView = floatViewer();
      const outputView = floatViewer();

      return {
        /** Ages and moves every particle by `ms` whole milliseconds (`ParticleEmitter::advanceTime`). */
        advance: (ms: number) => {
          run('botzin_particles_advance', handle, ms);
        },
        /**
         * Emits `count` particles at once from `slot` in the hemisphere of `radius` above `normal`
         * (`ParticleEmitter::emitParticles(center, normal, radius, velocity, count)`, `particleEngine.cc:1317`).
         */
        burst: (
          slot: number,
          center: readonly [number, number, number],
          normal: readonly [number, number, number],
          radius: number,
          velocity: readonly [number, number, number],
          count: number
        ) => {
          const block = emitView(emitInput, 9);

          block.set(center, 0);
          block.set(normal, 3);
          block.set(velocity, 6);
          run('botzin_particles_burst', handle, slot, count, radius);
        },
        /** Releases the Rust emitters. */
        dispose: () => {
          if (!freed) {
            freed = true;
            run('botzin_particles_free', handle);
          }
        },
        /** Emits from `slot` over `ms` ms at `point` along `axis` (Torque axes). */
        emit: (
          slot: number,
          point: readonly [number, number, number],
          axis: readonly [number, number, number],
          velocity: readonly [number, number, number],
          ms: number
        ) => {
          const block = emitView(emitInput, 9);

          block.set(point, 0);
          block.set(axis, 3);
          block.set(velocity, 6);
          run('botzin_particles_emit', handle, slot, ms);
        },
        /** The emitters' handle in linear memory, which a trail block names (see {@link TRAIL}). */
        handle,
        /**
         * The live particles as oriented records of {@link ORIENTED_RECORD_FLOATS} floats (an `orientParticles`
         * emitter's), valid until the next call.
         */
        orientedRecords: () => {
          const count = must('botzin_particles_render_oriented', handle);

          return outputView(
            must('botzin_particles_output', handle),
            count * ORIENTED_RECORD_FLOATS
          );
        },
        /**
         * The live oriented records written to the start of `target` (as many as fit), and how many records are live. The
         * same floats as {@link orientedRecords}; allocates nothing, where that makes a view per call (T-329).
         */
        orientedRecordsInto: (target: Float32Array) => {
          const count = must('botzin_particles_render_oriented', handle);

          copyFloats(
            must('botzin_particles_output', handle),
            Math.min(count * ORIENTED_RECORD_FLOATS, target.length),
            target
          );

          return count;
        },
        /**
         * Places a mission `ParticleEmitterNode` in `slot` (`Node::new`, `particles.rs`): its `position`, its `rotation`
         * (an axis and an angle in degrees), its `velocity` field and its datablock's `timeMultiple`.
         */
        place: (
          slot: number,
          node: {
            readonly axis: readonly [number, number, number];
            readonly degrees: number;
            readonly point: readonly [number, number, number];
            readonly speed: number;
            readonly timeMultiple: number;
          }
        ) => {
          const block = emitView(emitInput, 9);

          block.set(node.point, 0);
          block.set(node.axis, 3);
          block[6] = node.degrees;
          block[7] = node.speed;
          block[8] = node.timeMultiple;
          run('botzin_particles_place', handle, slot);
        },
        /**
         * The live particles as records of {@link PARTICLE_RECORD_FLOATS} floats, valid until the next call: a view into
         * the module's memory, so nothing is copied.
         */
        records: () => {
          const count = must('botzin_particles_render', handle);

          return outputView(
            must('botzin_particles_output', handle),
            count * PARTICLE_RECORD_FLOATS
          );
        },
        /**
         * The live records written to the start of `target` (as many as fit), and how many records are live. The same floats
         * as {@link records}; allocates nothing, where that makes a view per call (T-329).
         */
        recordsInto: (target: Float32Array) => {
          const count = must('botzin_particles_render', handle);

          copyFloats(
            must('botzin_particles_output', handle),
            Math.min(count * PARTICLE_RECORD_FLOATS, target.length),
            target
          );

          return count;
        },
        /** Forgets every particle and restarts the emitters and the generator. */
        reset: () => {
          run('botzin_particles_reset', handle);
        },
        /** Starts a new emitter in `slot` (`new ParticleEmitter`), dropping the one it replaces. */
        restart: (slot: number) => {
          run('botzin_particles_restart', handle, slot);
        },
        /**
         * Sizes the per-slot regions once and returns the readers of the particles `stepNodes` leaves in them: `view(slot)` is
         * the region of that slot (valid until the module's memory grows, which `view` checks) and `count(slot)` how many of
         * its records are live. Nothing is allocated after this call.
         */
        slots: (slots: number) => {
          const stride = must('botzin_particles_slots_prepare', handle);
          const recordsAt = must('botzin_particles_slot_records', handle);
          const countsAt = must('botzin_particles_slot_counts', handle);
          const boundsAt = must('botzin_particles_slot_bounds', handle);
          const boundsViews: (Float32Array | undefined)[] = Array.from(
            { length: slots },
            () => undefined
          );
          const views: (Float32Array | undefined)[] = Array.from(
            { length: slots },
            () => undefined
          );
          let counts = new Uint32Array(memory.buffer, countsAt, slots);

          return {
            /**
             * The emitter's object box in Torque axes, six floats (min x, y, z then max x, y, z): the bounds of its live
             * particles at the last emission that added one (`bin:0x508280`; `particles.rs` `refresh_bounds`). A view into the
             * module's memory, valid until it grows, which this checks.
             */
            bounds: (slot: number) => {
              let found = boundsViews[slot];

              if (found?.buffer !== memory.buffer) {
                found = new Float32Array(
                  memory.buffer,
                  boundsAt + slot * 6 * Float32Array.BYTES_PER_ELEMENT,
                  6
                );
                boundsViews[slot] = found;
              }

              return found;
            },
            /** The live records of `slot`. */
            count: (slot: number) => {
              if (counts.buffer !== memory.buffer) {
                counts = new Uint32Array(memory.buffer, countsAt, slots);
              }

              return counts[slot] ?? 0;
            },
            /** The region of `slot`: `stride` floats, of which the first `count(slot)` records are live. */
            view: (slot: number) => {
              let found = views[slot];

              if (found?.buffer !== memory.buffer) {
                found = new Float32Array(
                  memory.buffer,
                  recordsAt + slot * stride * Float32Array.BYTES_PER_ELEMENT,
                  stride
                );
                views[slot] = found;
              }

              return found;
            }
          };
        },
        /**
         * One frame of `ms` whole milliseconds for every placed node: each emits (`ParticleEmitterNode::advanceTime`), then the
         * particles age (`ParticleEmitter::advanceTime`); the regions of {@link slots} are refreshed.
         */
        stepNodes: (ms: number) => {
          run('botzin_particles_step_nodes', handle, ms);
        },
        /**
         * Sets the sky's wind (Torque axes, m/s) every later advance applies: each particle accelerates along it times its
         * `windCoefficient` (`ParticleEngine::windVelocity`; Botzin adds it, `bin:0x5084ca`; `particles.rs` `set_wind`).
         */
        wind: (x: number, y: number, z: number) => {
          run('botzin_particles_wind', handle, x, y, z);
        }
      };
    } catch (error: unknown) {
      return error instanceof MovieWasmError
        ? error
        : new MovieWasmError(String(error));
    }
  };

  /** Builds the sun flare in Rust, or reports why it was refused. */
  const createFlare = (input: FlareInput) => {
    try {
      const handle = createFrom('botzin_flare_create', encodeFlare(input));

      if (handle === 0) {
        return new MovieWasmError('the flare datablock was refused');
      }

      let freed = false;
      const frameInput = must('botzin_flare_input', handle);
      const inputView = floatViewer();
      const outputView = floatViewer();
      const colour: [number, number, number] = [0, 0, 0];
      const direction: [number, number, number] = [0, 0, 0];
      const frame = {
        colour,
        direction,
        localScale: 0,
        rotationDegrees: 0,
        size: 0
      };

      /** The seconds of `frame`'s `dt`, in a cell for {@link frameFrom}. */
      const dtCell = new Float64Array(1);
      /**
       * Runs one frame with `dt` in `cell[0]`: the caller computes it into a typed cell, so no freshly computed number is passed
       * boxed (T-329). The returned object is reused by the next call.
       */
      const frameFrom = (
        cell: Float64Array,
        lightDirection: readonly [number, number, number],
        lineOfSight: boolean
      ): FlareFrame => {
        const block = inputView(frameInput, 5);

        block[0] = cell[0] ?? 0;
        block.set(lightDirection, 1);
        block[4] = lineOfSight ? 1 : 0;

        const out = outputView(
          must('botzin_flare_frame', handle),
          FLARE_FRAME_FLOATS
        );

        colour[0] = out[0] ?? 0;
        colour[1] = out[1] ?? 0;
        colour[2] = out[2] ?? 0;
        direction[0] = out[3] ?? 0;
        direction[1] = out[4] ?? 0;
        direction[2] = out[5] ?? 0;
        frame.localScale = out[6] ?? 0;
        frame.rotationDegrees = out[7] ?? 0;
        frame.size = out[8] ?? 0;

        return frame;
      };

      return {
        /** Releases the Rust flare. */
        dispose: () => {
          if (!freed) {
            freed = true;
            run('botzin_flare_free', handle);
          }
        },
        /**
         * Runs one frame: `dt` seconds since the last, the sun light's direction (the way light travels, Torque axes) and
         * whether the local flare has line of sight. The returned object is reused by the next call.
         */
        frame: (
          dt: number,
          lightDirection: readonly [number, number, number],
          lineOfSight: boolean
        ): FlareFrame => {
          dtCell[0] = dt;

          return frameFrom(dtCell, lightDirection, lineOfSight);
        },
        /** {@link frame} with `dt` in `cell[0]` (a typed cell, T-329). */
        frameFrom,
        /** Starts the animation over, as a new flare would. */
        reset: () => {
          run('botzin_flare_reset', handle);
        }
      };
    } catch (error: unknown) {
      return error instanceof MovieWasmError
        ? error
        : new MovieWasmError(String(error));
    }
  };

  /** Makes a double viewer like {@link floatViewer}: re-made only when memory grew or the block moved. */
  const doubleViewer = () => {
    let cached: Float64Array | undefined;

    return (pointer: number, count: number) => {
      if (
        cached?.buffer === memory.buffer &&
        cached.byteOffset === pointer &&
        cached.length === count
      ) {
        return cached;
      }

      cached = new Float64Array(memory.buffer, pointer, count);

      return cached;
    };
  };

  /**
   * Makes a trail block (T-328): the shell writes a projectile segment's cells (`cells()`, indexed by {@link TRAIL}) and calls
   * `emit()`, which does the velocity, axis and emits in Rust with no number crossing the call. The cells are `f64`, so the
   * values the shell holds reach the arithmetic unrounded.
   */
  const createTrail = () => {
    const handle = must('botzin_trail_create');
    const input = must('botzin_trail_input', handle);
    const view = doubleViewer();
    let freed = false;

    return {
      /** The block's cells, valid until memory grows (the call re-makes the view then). */
      cells: () => view(input, TRAIL.cells),
      /** Releases the block. */
      dispose: () => {
        if (!freed) {
          freed = true;
          run('botzin_trail_free', handle);
        }
      },
      /** Emits the segment in the cells. */
      emit: () => {
        run('botzin_trail_emit', handle);
      }
    };
  };

  return { createFlare, createMovie, createParticles, createTrail };
};
