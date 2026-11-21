// The Modern water's compute jobs (T-461, water.md sections 1 to 4, 11 and "Foam look and pattern"): the FFT wave
// cascades (spectrum evolution, the shared-memory Stockham inverse FFT over rows then columns, the assembly of
// displacement, slopes and the persistent Jacobian foam), the ripple field around the camera with its stamps, and the
// baked periodic foam pattern. Every resource is created once per built level and freed by `dispose`; nothing is
// allocated per frame. GPU-first: the CPU builds only `h0`, at build and on a spectrum lever change.
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import {
  clamp,
  cos,
  exp,
  float,
  floor,
  Fn,
  fract,
  globalId,
  If,
  instancedArray,
  ivec2,
  length,
  localId,
  Loop,
  max,
  min,
  mix,
  sin,
  smoothstep,
  storage,
  storageTexture,
  textureLoad,
  uniform,
  uniformArray,
  uvec2,
  vec2,
  vec4,
  workgroupArray,
  workgroupBarrier,
  workgroupId
} from 'three/tsl';
import {
  type ComputeNode,
  DataArrayTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  type Node,
  RepeatWrapping,
  RGBAFormat,
  StorageArrayTexture,
  StorageTexture,
  Vector2,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import {
  cascadeBands,
  cascadeTextures,
  initialSpectrum,
  type SpectrumParams
} from './water-reference.ts';

/**
 * A dispatch size in workgroups: r187 `compute( node, count, workgroupSize )` takes an array as the dispatch size
 * (`ComputeNode.js:300-312`), which its type declaration does not list.
 */
const dispatch = (size: readonly number[]) => size as unknown as number;

/** Field pairs packed two real fields per complex value (water.md section 2 table). */
const PAIRS = 4;

/** The FFT buffer of a level: `PAIRS x cascades x n x n` complex values. */
export type WaveCascades = ReturnType<typeof createWaveCascades>;

/** Seed of cascade `c`'s noise: fixed, so a level rebuild draws the same sea. */
const seedOf = (cascade: number) => 1000 + cascade * 7919;

/**
 * The FFT cascades of one level. `frame( seconds, dt )` dispatches evolution, rows, columns and assembly for every
 * cascade (or the next one in turn, `roundRobin`, Medium), named for the Inspector's per-pass timings.
 */
// spec: docs/modern-rendering/water.md#2-time-evolution-compute
export const createWaveCascades = ({
  lengths,
  n,
  roundRobin
}: {
  readonly lengths: readonly number[];
  readonly n: number;
  readonly roundRobin: boolean;
}) => {
  const cascades = lengths.length;
  const dispatched = roundRobin ? 1 : cascades;
  const texels = n * n;
  /** Builds a float array texture of one rgba32f layer per cascade (read with `textureLoad`, never filtered). */
  const dataLayers = () => {
    const data = new DataArrayTexture(
      new Float32Array(4 * texels * cascades),
      n,
      n,
      cascades
    );

    data.type = FloatType;
    data.format = RGBAFormat;
    data.minFilter = NearestFilter;
    data.magFilter = NearestFilter;
    data.generateMipmaps = false;

    return data;
  };
  const amplitudes = dataLayers();
  const waves = dataLayers();
  const fft = instancedArray(PAIRS * cascades * texels, 'vec2').setName(
    'waterFft'
  );
  const foamField = instancedArray(cascades * texels, 'float').setName(
    'waterFoam'
  );
  /** A sampled half-float layer per cascade, written by the assembly. */
  const outputLayers = () => {
    const layers = new StorageArrayTexture(n, n, cascades);

    layers.type = HalfFloatType;
    layers.wrapS = RepeatWrapping;
    layers.wrapT = RepeatWrapping;
    layers.minFilter = LinearFilter;
    layers.magFilter = LinearFilter;
    layers.generateMipmaps = false;

    return layers;
  };
  const displacement = outputLayers();
  const slopes = outputLayers();
  const u = {
    base: uniform(0, 'uint'),
    decay: uniform(0.6),
    dt: uniform(0),
    grow: uniform(2),
    lambda: uniform(0.8),
    seconds: uniform(0),
    whitecap: uniform(0.97)
  };

  // spec: docs/modern-rendering/water.md#2-time-evolution-compute
  const evolve = Fn(() => {
    const texel = globalId.xy;
    const cascade = globalId.z.add(u.base);
    const h0 = textureLoad(amplitudes, ivec2(texel)).depth(cascade);
    const wave = textureLoad(waves, ivec2(texel)).depth(cascade);
    const phase = wave.w.mul(u.seconds);
    const c = cos(phase);
    const s = sin(phase);
    // h = h0( k ) e^( iwt ) + conj h0( -k ) e^( -iwt ); h0.zw already holds conj h0( -k ).
    const hr = h0.x.mul(c).sub(h0.y.mul(s)).add(h0.z.mul(c)).add(h0.w.mul(s));
    const hi = h0.x.mul(s).add(h0.y.mul(c)).add(h0.w.mul(c)).sub(h0.z.mul(s));
    const kx = wave.x;
    const kz = wave.y;
    const invK = wave.z;
    // i h = ( -hi, hr ). Two real fields A and B packed as A + i B: ( a.x - b.y, a.y + b.x ).
    const shifted = uvec2(
      texel.x.add(n / 2).bitAnd(n - 1),
      texel.y.add(n / 2).bitAnd(n - 1)
    );
    const index = cascade.mul(texels).add(shifted.y.mul(n)).add(shifted.x);
    const stride = cascades * texels;
    const ihx = hi.negate();
    const ihy = hr;
    const dx = kx.mul(invK);
    const dz = kz.mul(invK);

    // Pair 0: Dx = i kx / k h, Dz = i kz / k h.
    fft
      .element(index)
      .assign(vec2(ihx.mul(dx).sub(ihy.mul(dz)), ihy.mul(dx).add(ihx.mul(dz))));
    // Pair 1: h, dDx/dz = -kx kz / k h.
    const cross = kx.mul(kz).mul(invK).negate();

    fft
      .element(index.add(stride))
      .assign(vec2(hr.sub(hi.mul(cross)), hi.add(hr.mul(cross))));
    // Pair 2: dh/dx = i kx h, dh/dz = i kz h.
    fft
      .element(index.add(2 * stride))
      .assign(vec2(ihx.mul(kx).sub(ihy.mul(kz)), ihy.mul(kx).add(ihx.mul(kz))));
    // Pair 3: dDx/dx = -kx^2 / k h, dDz/dz = -kz^2 / k h.
    const xx = kx.mul(kx).mul(invK).negate();
    const zz = kz.mul(kz).mul(invK).negate();

    fft
      .element(index.add(3 * stride))
      .assign(vec2(hr.mul(xx).sub(hi.mul(zz)), hi.mul(xx).add(hr.mul(zz))));
  })()
    .compute(dispatch([n / 16, n / 16, dispatched]), [16, 16, 1])
    .setName('water spectrum');

  const log2n = Math.round(Math.log2(n));
  /** The inverse FFT of every row or column of every field of the dispatched cascades, in place (water.md section 3). */
  // spec: docs/modern-rendering/water.md#3-inverse-fft-stockham-one-256-invocation-workgroup-per-line
  const fftPass = (axis: 'columns' | 'rows') =>
    Fn(() => {
      const i = localId.x;
      const line = workgroupId.y;
      const pair = workgroupId.z.div(dispatched);
      const cascade = workgroupId.z.mod(dispatched).add(u.base);
      const base = pair.mul(cascades).add(cascade).mul(texels);
      /** Buffer index of element `t` of this workgroup's line. */
      const at = (t: Node<'uint'>) =>
        axis === 'rows'
          ? base.add(line.mul(n)).add(t)
          : base.add(t.mul(n)).add(line);
      // The r187 types give `workgroupArray` no `element`; the node has it (`WorkgroupInfoNode.js`).
      const shared = workgroupArray('vec2', 2 * n) as unknown as {
        readonly element: (index: Node<'uint'>) => Node<'vec2'>;
      };

      shared.element(i).assign(fft.element(at(i)));
      workgroupBarrier();

      // Stages unrolled: s, span and the halves are constants in the generated WGSL.
      for (let s = 0; s < log2n; s += 1) {
        const span = 1 << s;
        const from = (s % 2) * n;
        const to = ((s + 1) % 2) * n;
        const r = i.shiftRight(s).bitAnd(1);
        const j = i
          .shiftRight(s + 1)
          .shiftLeft(s)
          .add(i.bitAnd(span - 1));
        const angle = float(j.bitAnd(span - 1)).mul(Math.PI / span);
        const wr = cos(angle);
        const wi = sin(angle);
        const a = shared.element(j.add(from));
        const b = shared.element(j.add(n / 2 + from));
        const tr = b.x.mul(wr).sub(b.y.mul(wi));
        const ti = b.x.mul(wi).add(b.y.mul(wr));
        const sign = float(1).sub(float(r).mul(2));

        shared
          .element(i.add(to))
          .assign(vec2(a.x.add(tr.mul(sign)), a.y.add(ti.mul(sign))));
        workgroupBarrier();
      }

      fft.element(at(i)).assign(shared.element(i.add((log2n % 2) * n)));
    })()
      .compute(dispatch([1, n, PAIRS * dispatched]), [n, 1, 1])
      .setName(`water fft ${axis}`);
  const rows = fftPass('rows');
  const columns = fftPass('columns');

  // spec: docs/modern-rendering/water.md#4-assembly-displacement-slopes-jacobian-foam
  const assemble = Fn(() => {
    const texel = globalId.xy;
    const cascade = globalId.z.add(u.base);
    const index = cascade.mul(texels).add(texel.y.mul(n)).add(texel.x);
    const stride = cascades * texels;
    const p0 = fft.element(index);
    const p1 = fft.element(index.add(stride));
    const p2 = fft.element(index.add(2 * stride));
    const p3 = fft.element(index.add(3 * stride));
    const jxx = p3.x.mul(u.lambda).add(1);
    const jzz = p3.y.mul(u.lambda).add(1);
    const jxz = p1.y.mul(u.lambda);
    const jacobian = jxx.mul(jzz).sub(jxz.mul(jxz));
    // The choppy surface's slope; a folded texel (J near 0) is held at a tenth of the stretch.
    const sx = p2.x.div(max(jxx, 0.1));
    const sz = p2.y.div(max(jzz, 0.1));
    const foam = clamp(
      foamField
        .element(index)
        .mul(exp(u.decay.mul(u.dt).negate()))
        .add(max(u.whitecap.sub(jacobian), 0).mul(u.grow).mul(u.dt)),
      0,
      1
    );

    foamField.element(index).assign(foam);
    storageTexture(displacement)
      .depth(cascade)
      .store(texel, vec4(p0.x.mul(u.lambda), p1.x, p0.y.mul(u.lambda), foam));
    storageTexture(slopes)
      .depth(cascade)
      .store(texel, vec4(sx, sz, sx.mul(sx), sz.mul(sz)));
  })()
    .compute(dispatch([n / 16, n / 16, dispatched]), [16, 16, 1])
    .setName('water assembly');

  let turn = 0;
  const lastSeconds = new Float64Array(cascades).fill(-1);
  const bands = cascadeBands(lengths);
  /** The band integral (expected height variance) of each cascade, from its last spectrum build. */
  const integrals = new Float64Array(cascades);
  /** Each cascade's `h0` (for the browser check against the CPU reference). */
  const spectra: { readonly dk: number; readonly h0: Float64Array }[] = [];

  return {
    amplitudes,
    /** Builds and uploads `h0` for every cascade (load, and a spectrum lever change: a visible pop, debug only). */
    build: (params: SpectrumParams) => {
      const amplitudeData = amplitudes.image.data as Float32Array;
      const waveData = waves.image.data as Float32Array;

      spectra.length = 0;
      for (let c = 0; c < cascades; c += 1) {
        const spec = initialSpectrum(
          n,
          lengths[c] ?? 1,
          bands[c] ?? [0, Infinity],
          params,
          seedOf(c)
        );
        const layers = cascadeTextures(spec.h0, n, spec.dk, params.depth);

        amplitudeData.set(layers.amplitudes, c * 4 * texels);
        waveData.set(layers.waves, c * 4 * texels);
        integrals[c] = spec.integral;
        spectra.push({ dk: spec.dk, h0: spec.h0 });
      }

      amplitudes.needsUpdate = true;
      waves.needsUpdate = true;
    },
    cascades,
    /** The compute nodes, for `compileComputeAsync` and disposal. */
    computeNodes: [evolve, rows, columns, assemble] as readonly ComputeNode[],
    displacement,
    /** Frees the textures and compute nodes. */
    dispose: () => {
      amplitudes.dispose();
      waves.dispose();
      displacement.dispose();
      slopes.dispose();
      for (const node of [evolve, rows, columns, assemble]) node.dispose();
      // r187 frees a storage buffer only on its attribute's own `dispose` (`Attributes.js:75-94`); without these the
      // FFT and foam buffers (29 MB at `ultra`) stayed after every level change (T-466 memory oracle).
      fft.value.dispose();
      foamField.value.dispose();
    },
    fft,
    /**
     * Advances the cascades to `seconds`: all of them, or the next in turn. `dt` is the frame's time; a round-robin
     * cascade's foam step uses the time since its own previous update.
     */
    frame: (renderer: WebGPURenderer, seconds: number) => {
      const first = roundRobin ? turn : 0;

      for (let c = first; c < first + dispatched; c += 1) {
        const previous = lastSeconds[c] ?? -1;

        lastSeconds[c] = seconds;
        // The foam step's dt: the cascades of one dispatch share it.
        u.dt.value =
          previous < 0 ? 0 : Math.min(Math.max(seconds - previous, 0), 0.25);
      }

      u.base.value = first;
      u.seconds.value = seconds;
      void renderer.compute(evolve);
      void renderer.compute(rows);
      void renderer.compute(columns);
      void renderer.compute(assemble);
      if (roundRobin) turn = (turn + 1) % cascades;
    },
    /** Each cascade's band integral `sum S dk^2`: the height variance the spectrum expects. */
    integrals,
    /** The time each cascade was last evolved to, seconds (`-1`: never). */
    lastSeconds,
    lengths,
    n,
    roundRobin,
    slopes,
    spectra,
    /** The assembly's live uniforms (choppiness, foam). */
    uniforms: u
  };
};

/** The ripple field's texel, metres (water.md section 11: 12.5 cm). */
export const RIPPLE_TEXEL = 0.125;

/** Stamps a frame may add (water.md section 11: 16). */
export const RIPPLE_STAMPS = 16;

/** The ripple field around the camera (water.md section 11). */
export type RippleField = ReturnType<typeof createRippleField>;

/**
 * The ripple field: a two-step wave equation in a `size x size` window of 12.5 cm texels that follows the camera with
 * wrap-around, three slots of one storage buffer rotated each step, stamps from a fixed array folded into the step.
 */
// spec: docs/modern-rendering/water.md#11-ripples-with-stamps
export const createRippleField = (size: number) => {
  const cells = size * size;
  const heights = instancedArray(3 * cells, 'float').setName('waterRipples');
  // The surfaces read the same buffer through a read-only binding (`toReadOnly` would change the compute's own node).
  const readable = storage(heights.value, 'float', 3 * cells).toReadOnly();
  const stampValues = Array.from(
    { length: RIPPLE_STAMPS },
    () => new Vector4()
  );
  const stamps = uniformArray(stampValues, 'vec4');
  const u = {
    damping: uniform(0.97),
    /** The slot the last step wrote (the one the water reads). */
    latest: uniform(0, 'uint'),
    origin: uniform(new Vector2(), 'ivec2'),
    previousOrigin: uniform(new Vector2(), 'ivec2'),
    slot: uniform(0, 'uint'),
    stampCount: uniform(0, 'int')
  };
  const originValue = u.origin.value;
  const previousValue = u.previousOrigin.value;

  const step = Fn(() => {
    const t = ivec2(globalId.xy);
    const previous = u.slot.mul(cells);
    const current = u.slot.add(1).mod(3).mul(cells);
    const next = u.slot.add(2).mod(3).mul(cells);
    /** Texture texel to buffer index. */
    const at = (texel: Node<'ivec2'>) =>
      texel.y.mul(size).add(texel.x).toUint();
    const local = t.sub(u.origin).mod(size).add(size).mod(size);
    const world = u.origin.add(local);
    const wasOutside = world.x
      .lessThan(u.previousOrigin.x)
      .or(world.y.lessThan(u.previousOrigin.y))
      .or(world.x.greaterThanEqual(u.previousOrigin.x.add(size)))
      .or(world.y.greaterThanEqual(u.previousOrigin.y.add(size)));
    const height = float(0).toVar();

    If(wasOutside.not(), () => {
      /** The current field at a neighbour, 0 across the window's seam. */
      const neighbour = (dx: number, dy: number) => {
        const nl = local.add(ivec2(dx, dy));
        const inside = nl.x
          .greaterThanEqual(0)
          .and(nl.y.greaterThanEqual(0))
          .and(nl.x.lessThan(size))
          .and(nl.y.lessThan(size));
        const wrapped = t.add(ivec2(dx, dy)).add(size).mod(size);

        return inside.select(heights.element(current.add(at(wrapped))), 0);
      };

      height.assign(
        neighbour(1, 0)
          .add(neighbour(-1, 0))
          .add(neighbour(0, 1))
          .add(neighbour(0, -1))
          .mul(0.5)
          .sub(heights.element(previous.add(at(t))))
          .mul(u.damping)
      );

      const xz = vec2(world).add(0.5).mul(RIPPLE_TEXEL);

      Loop(u.stampCount, ({ i }) => {
        const s = stamps.element(i) as unknown as Node<'vec4'>;
        const d = min(length(xz.sub(s.xy)).div(s.z), 1);

        height.addAssign(cos(d.mul(Math.PI)).add(1).mul(0.5).mul(s.w));
      });

      const lx = float(local.x);
      const ly = float(local.y);
      const edge = min(
        min(lx, ly),
        min(lx.oneMinus().add(size - 2), ly.oneMinus().add(size - 2))
      );

      height.mulAssign(clamp(edge.div(size / 16), 0, 1));
    });

    heights.element(next.add(at(t))).assign(height);
  })()
    .compute(dispatch([size / 8, size / 8, 1]), [8, 8, 1])
    .setName('water ripples');

  let pending = 0;
  let count = 0;
  let first = true;

  return {
    /** Adds a stamp at scene `( x, z )` (metres) for the next step; drops it when the array is full. */
    addStamp: (x: number, z: number, radius: number, strength: number) => {
      const value = stampValues[count];

      if (value === undefined) return false;
      value.set(x, z, radius, strength);
      count += 1;

      return true;
    },
    /** Frees the compute node. */
    dispose: () => {
      step.dispose();
      // The ripple field's storage buffer, freed with it (T-466 memory oracle).
      heights.value.dispose();
    },
    /**
     * Runs the steps a frame owes at `stepHz` from the accumulator, the window re-centred on the camera's xz first.
     * Returns the steps run.
     */
    frame: (
      renderer: WebGPURenderer,
      cameraX: number,
      cameraZ: number,
      dt: number,
      stepHz: number,
      damping: number
    ) => {
      u.damping.value = damping;
      pending += stepHz * Math.min(Math.max(dt, 0), 0.25);

      let steps = 0;

      while (pending >= 1 - 1e-6) {
        pending -= 1;
        // The window's minimum world texel follows the camera; the step clears texels new to it.
        const x = Math.floor(cameraX / RIPPLE_TEXEL) - size / 2;
        const y = Math.floor(cameraZ / RIPPLE_TEXEL) - size / 2;

        previousValue.x = first ? x : originValue.x;
        previousValue.y = first ? y : originValue.y;
        originValue.x = x;
        originValue.y = y;
        first = false;
        u.stampCount.value = count;
        void renderer.compute(step);
        // The step wrote slot + 2; it becomes the newest, and the rotation moves one on.
        u.latest.value = (u.slot.value + 2) % 3;
        u.slot.value = (u.slot.value + 1) % 3;
        count = 0;
        steps += 1;
      }

      return steps;
    },
    /** The ring buffer the water reads (read-only). */
    heights: readable,
    /** Stamps waiting for the next step. */
    pendingStamps: () => count,
    size,
    /** The live uniforms the water reads (`origin`, `latest`). */
    uniforms: u
  };
};

/** The baked foam pattern's size in texels (water.md "Foam look and pattern": 512^2). */
export const FOAM_PATTERN_SIZE = 512;

/**
 * Bakes the periodic foam pattern once (water.md "Foam look and pattern", research/foam.md "Option B" turned into fields):
 * R soft multiscale density noise, G the sparse and medium cell walls, A the smooth cell interiors.
 * The cell indices wrap by the period. One compute dispatch at build.
 */
// spec: docs/modern-rendering/water.md#foam-look-and-pattern
export const createFoamPattern = (cells: number) => {
  const size = FOAM_PATTERN_SIZE;
  const pattern = new StorageTexture(size, size);

  pattern.wrapS = RepeatWrapping;
  pattern.wrapT = RepeatWrapping;
  pattern.generateMipmaps = true;
  pattern.minFilter = LinearMipmapLinearFilter;
  pattern.magFilter = LinearFilter;

  /** A cell's feature point in [0.1, 0.9]^2, from its wrapped index. */
  const feature = (cell: Node<'vec2'>) =>
    fract(
      sin(
        vec2(
          cell.x.mul(127.1).add(cell.y.mul(311.7)),
          cell.x.mul(269.5).add(cell.y.mul(183.3))
        )
      ).mul(43758.5453)
    )
      .mul(0.8)
      .add(0.1);
  /** Worley F1 and F2 of a point in cell units `q`, the lattice periodic in `period` cells. */
  const worley = (q: Node<'vec2'>, period: number) => {
    const base = floor(q);
    const f1 = float(8).toVar();
    const f2 = float(8).toVar();

    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const cell = base.add(vec2(dx, dy));
        // TSL `mod` keeps the sign of negatives: the wrap is c - floor( c / P ) P.
        const wrapped = cell.sub(floor(cell.div(period)).mul(period));
        const d = length(cell.add(feature(wrapped)).sub(q));

        f2.assign(min(max(f1, d), f2));
        f1.assign(min(f1, d));
      }
    }

    return { f1, f2 };
  };

  /** Periodic value noise for the density variations inside a breaking crest. */
  const noise = (uv: Node<'vec2'>, period: number) => {
    const q = uv.mul(period);
    const cell = floor(q);
    const blend = smoothstep(0, 1, fract(q));
    /** Hash one wrapped lattice corner. */
    const corner = (dx: number, dy: number) => {
      const at = cell.add(vec2(dx, dy));
      return feature(at.sub(floor(at.div(period)).mul(period))).x;
    };

    return mix(
      mix(corner(0, 0), corner(1, 0), blend.x),
      mix(corner(0, 1), corner(1, 1), blend.x),
      blend.y
    );
  };

  const bake = Fn(() => {
    const texel = globalId.xy;
    const uv = vec2(texel).add(0.5).div(size);
    // A periodic warp of the cell space: sines of whole periods tile.
    const warp = vec2(
      sin(uv.y.mul(Math.PI * 4)).add(sin(uv.x.add(uv.y).mul(Math.PI * 2))),
      sin(uv.x.mul(Math.PI * 4)).sub(sin(uv.x.sub(uv.y).mul(Math.PI * 2)))
    ).mul(0.2);
    const sparse = worley(uv.add(warp.mul(1 / cells)).mul(cells), cells);
    const medium = worley(
      uv.add(warp.mul(0.5 / cells)).mul(cells * 2),
      cells * 2
    );
    const r = smoothstep(0.12, 0, sparse.f2.sub(sparse.f1));
    const g = max(smoothstep(0.2, 0, medium.f2.sub(medium.f1)), r.mul(0.8));
    const froth = noise(uv, 7)
      .mul(0.48)
      .add(noise(uv, 19).mul(0.32))
      .add(noise(uv, 47).mul(0.2));
    storageTexture(pattern).store(
      texel,
      vec4(froth, g, 0, smoothstep(0.23, 0.67, sparse.f1).oneMinus())
    );
  })()
    .compute(dispatch([size / 8, size / 8, 1]), [8, 8, 1])
    .setName('water foam bake');

  return {
    /** Runs the bake (once at build). */
    bake: (renderer: WebGPURenderer) => {
      void renderer.compute(bake);
    },
    /** Frees the texture and node. */
    dispose: () => {
      pattern.dispose();
      bake.dispose();
    },
    pattern
  };
};
