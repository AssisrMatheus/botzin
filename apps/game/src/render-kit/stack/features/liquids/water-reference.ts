// The Modern water's CPU reference (T-461, from the T-202 spec pass, `work/t-202/reference.ts`): the inverse DFT and the
// Stockham inverse FFT with exactly the GPU kernel's index arithmetic, the JONSWAP-TMA spectrum with Horvath's spreading,
// the seeded `h0`, the time evolution with the N/2 shift, the ripple step and its fixed-rate ring, and the caustic gain.
// The GPU cascades upload `cascadeTextures` built from the same `h0`, so a browser check compares the GPU height field
// with `evolve` + `inverse2d` sample by sample. Pure: no three.js. Conventions: the inverse transform has no `1 / N`,
// `h( x ) = sum_k h~( k ) e^( +i k.x )`.
// spec: docs/modern-rendering/water.md#reference-code-for-the-tests

/** Complex rows are interleaved re, im. */
export type ComplexGrid = Float64Array;

/** Standard gravity, m/s^2 (water.md "Units and constants"). */
const G = 9.81;

/** The O(N^2) inverse DFT of one row (the CPU reference). */
export const inverseDftRow = (input: ComplexGrid, n: number): ComplexGrid => {
  const out = new Float64Array(2 * n);

  for (let x = 0; x < n; x += 1) {
    let re = 0;
    let im = 0;

    for (let k = 0; k < n; k += 1) {
      const a = (2 * Math.PI * k * x) / n;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const ar = input[2 * k] ?? 0;
      const ai = input[2 * k + 1] ?? 0;

      re += ar * c - ai * s;
      im += ar * s + ai * c;
    }

    out[2 * x] = re;
    out[2 * x + 1] = im;
  }

  return out;
};

/**
 * The Stockham radix-2 inverse FFT of one row written as the GPU kernel runs it (water.md section 3): one invocation per
 * output index per stage, reading one half of the shared array and writing the other.
 */
// spec: docs/modern-rendering/water.md#3-inverse-fft-stockham-one-256-invocation-workgroup-per-line
export const inverseStockhamRow = (
  input: ComplexGrid,
  n: number
): ComplexGrid => {
  let src = Float64Array.from(input);
  let dst = new Float64Array(2 * n);
  const half = n / 2;

  for (let span = 1; span < n; span *= 2) {
    for (let i = 0; i < n; i += 1) {
      const r = Math.floor(i / span) % 2;
      const j = Math.floor(i / (2 * span)) * span + (i % span);
      const angle = (Math.PI * (j % span)) / span;
      const wr = Math.cos(angle);
      const wi = Math.sin(angle);
      const br = src[2 * (j + half)] ?? 0;
      const bi = src[2 * (j + half) + 1] ?? 0;
      const tr = br * wr - bi * wi;
      const ti = br * wi + bi * wr;
      const sign = r === 0 ? 1 : -1;

      dst[2 * i] = (src[2 * j] ?? 0) + sign * tr;
      dst[2 * i + 1] = (src[2 * j + 1] ?? 0) + sign * ti;
    }

    [src, dst] = [dst, src];
  }

  return src;
};

/** The 2D inverse transform: rows, then columns, with a row transform. */
export const inverse2d = (
  grid: ComplexGrid,
  n: number,
  row: (input: ComplexGrid, n: number) => ComplexGrid
): ComplexGrid => {
  const out = new Float64Array(2 * n * n);

  for (let y = 0; y < n; y += 1) {
    out.set(row(grid.subarray(2 * n * y, 2 * n * (y + 1)), n), 2 * n * y);
  }

  const column = new Float64Array(2 * n);

  for (let x = 0; x < n; x += 1) {
    for (let y = 0; y < n; y += 1) {
      column[2 * y] = out[2 * (y * n + x)] ?? 0;
      column[2 * y + 1] = out[2 * (y * n + x) + 1] ?? 0;
    }

    const done = row(column, n);

    for (let y = 0; y < n; y += 1) {
      out[2 * (y * n + x)] = done[2 * y] ?? 0;
      out[2 * (y * n + x) + 1] = done[2 * y + 1] ?? 0;
    }
  }

  return out;
};

/** A seeded generator (mulberry32), so a spectrum is reproducible from its seed. */
export const mulberry32 = (seed: number) => {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Two independent standard normals (Box-Muller). */
const gaussianPair = (random: () => number): readonly [number, number] => {
  const u = Math.max(random(), 1e-12);
  const v = random();
  const m = Math.sqrt(-2 * Math.log(u));

  return [m * Math.cos(2 * Math.PI * v), m * Math.sin(2 * Math.PI * v)];
};

/** Lanczos coefficients (g = 7, n = 9). */
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
] as const;

/** Lanczos log-gamma. */
const logGamma = (x: number): number => {
  if (x < 0.5)
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);

  const z = x - 1;
  let sum = LANCZOS[0];

  for (let i = 1; i < 9; i += 1) sum += (LANCZOS[i] ?? 0) / (z + i);

  const t = z + 7.5;

  return (
    0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum)
  );
};

/** The wave parameters of one spectrum (water.md section 1). */
export type SpectrumParams = {
  /** Metres, for the TMA factor and the dispersion. */
  readonly depth: number;
  /** JONSWAP fetch, metres. */
  readonly fetch: number;
  /** JONSWAP peak enhancement, 3.3. */
  readonly gamma: number;
  /** Multiplies Horvath's spreading exponent: 1 = his fit. */
  readonly spread: number;
  /** 0..1, Horvath's swell term (narrows the spread). */
  readonly swell: number;
  /** Radians, the direction waves travel; the port builds along +x (0) and rotates at sampling. */
  readonly windAngle: number;
  /** m/s at 10 m. */
  readonly windSpeed: number;
};

/** `w( k )` with finite depth, and `dw/dk`. */
export const dispersion = (k: number, depth: number) => {
  const kd = Math.min(k * depth, 20);
  const th = Math.tanh(kd);
  const w = Math.sqrt(G * k * th);
  const sech2 = 1 - th * th;
  const dwdk = (G * (th + kd * sech2)) / (2 * Math.max(w, 1e-9));

  return { dwdk, w };
};

/** JONSWAP `S( w )` (Hasselmann 1973 as in Horvath 2015) times the TMA depth factor (Bouws 1985). */
export const jonswapTma = (w: number, p: SpectrumParams) => {
  if (w <= 0) return 0;

  const alpha = 0.076 * ((p.windSpeed * p.windSpeed) / (p.fetch * G)) ** 0.22;
  const wp = peakFrequency(p);
  const sigma = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) ** 2) / (2 * sigma * sigma * wp * wp));
  const s =
    ((alpha * G * G) / w ** 5) * Math.exp(-1.25 * (wp / w) ** 4) * p.gamma ** r;
  const wh = w * Math.sqrt(p.depth / G);
  const tma = wh <= 1 ? 0.5 * wh * wh : wh < 2 ? 1 - 0.5 * (2 - wh) ** 2 : 1;

  return s * tma;
};

/** The peak angular frequency `w_p = 22 ( g^2 / ( U F ) )^( 1/3 )`. */
export const peakFrequency = (p: SpectrumParams) =>
  22 * ((G * G) / (p.windSpeed * p.fetch)) ** (1 / 3);

/**
 * Directional spreading `D( theta )`: cos-2s with Horvath's exponent plus his swell term, normalised exactly with the gamma
 * function over `[-pi, pi]`.
 */
export const spreading = (w: number, theta: number, p: SpectrumParams) => {
  const ratio = w / peakFrequency(p);
  const s = Math.max(
    p.spread * (ratio <= 1 ? 6.97 * ratio ** 5 : 9.77 * ratio ** -2.5) +
      16 * Math.tanh(Math.min(ratio, 20)) * p.swell * p.swell,
    0.01
  );
  const q =
    Math.exp(
      (2 * s - 1) * Math.LN2 + 2 * logGamma(s + 1) - logGamma(2 * s + 1)
    ) / Math.PI;

  return q * Math.abs(Math.cos((theta - p.windAngle) / 2)) ** (2 * s);
};

/** The wave-number spectrum `S( kx, ky ) = S( w ) D( theta ) dw/dk / k`. */
export const spectrumK = (kx: number, ky: number, p: SpectrumParams) => {
  const k = Math.hypot(kx, ky);

  if (k < 1e-6) return 0;

  const { dwdk, w } = dispersion(k, p.depth);

  return (jonswapTma(w, p) * spreading(w, Math.atan2(ky, kx), p) * dwdk) / k;
};

/**
 * `h0` for an `n x n` lattice of side `length` metres, band `[kMin, kMax)`, as interleaved complex.
 * `E |h0|^2 = S dk^2 / 2`, so the variance of the real height field is `sum S dk^2` over the band (`integral`). The
 * Nyquist row and column stay empty (the packed odd fields are not real there).
 */
// spec: docs/modern-rendering/water.md#1-spectrum-initialisation-cpu
export const initialSpectrum = (
  n: number,
  length: number,
  band: readonly [number, number],
  p: SpectrumParams,
  seed: number
) => {
  const random = mulberry32(seed);
  const dk = (2 * Math.PI) / length;
  const h0 = new Float64Array(2 * n * n);
  let integral = 0;

  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const kx = (x - n / 2) * dk;
      const ky = (y - n / 2) * dk;
      const k = Math.hypot(kx, ky);
      const [gr, gi] = gaussianPair(random);
      // The Nyquist row and column (index 0, k = -N/2 dk) are their own -k partner on the lattice, so the odd fields
      // packed with the height (i k h, -kx kz / k h) are not Hermitian there and would leak into it: they get no energy.
      const nyquist = x === 0 || y === 0;
      const s =
        !nyquist && k >= band[0] && k < band[1] ? spectrumK(kx, ky, p) : 0;

      integral += s * dk * dk;

      const amplitude = Math.sqrt((s * dk * dk) / 2) / Math.SQRT2;

      h0[2 * (y * n + x)] = gr * amplitude;
      h0[2 * (y * n + x) + 1] = gi * amplitude;
    }
  }

  return { dk, h0, integral };
};

/** `h~( k, t ) = h0( k ) e^( iwt ) + conj( h0( -k ) ) e^( -iwt )`, shifted so `k = 0` is index 0 (as the FFT expects). */
// spec: docs/modern-rendering/water.md#2-time-evolution-compute
export const evolve = (
  h0: Float64Array,
  n: number,
  dk: number,
  depth: number,
  t: number
) => {
  const out = new Float64Array(2 * n * n);

  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const kx = (x - n / 2) * dk;
      const ky = (y - n / 2) * dk;
      const { w } = dispersion(Math.hypot(kx, ky), depth);
      const c = Math.cos(w * t);
      const s = Math.sin(w * t);
      const i = y * n + x;
      const j = ((n - y) % n) * n + ((n - x) % n);
      const ar = h0[2 * i] ?? 0;
      const ai = h0[2 * i + 1] ?? 0;
      const br = h0[2 * j] ?? 0;
      const bi = -(h0[2 * j + 1] ?? 0);
      const fx = (x + n / 2) % n;
      const fy = (y + n / 2) % n;

      out[2 * (fy * n + fx)] = ar * c - ai * s + (br * c + bi * s);
      out[2 * (fy * n + fx) + 1] = ar * s + ai * c + (bi * c - br * s);
    }
  }

  return out;
};

/**
 * The bands of a level's cascades (water.md "Bands"): sorted from the longest tile, cascade `c` keeps
 * `[ b( c ), b( c + 1 ) )` with `b( first ) = 0`, `b( c ) = 6 x 2 pi / L( c )`, and the shortest open-ended. Returned in
 * the order of `lengths`.
 */
export const cascadeBands = (
  lengths: readonly number[]
): readonly (readonly [number, number])[] => {
  const order = lengths
    .map((length, index) => ({ index, length }))
    .sort((a, b) => b.length - a.length);
  const bands: [number, number][] = lengths.map(() => [0, Infinity]);

  order.forEach(({ index }, rank) => {
    const start =
      rank === 0 ? 0 : (6 * 2 * Math.PI) / (order[rank]?.length ?? 1);
    const next = order[rank + 1];
    const end = next === undefined ? Infinity : (6 * 2 * Math.PI) / next.length;

    bands[index] = [start, end];
  });

  return bands;
};

/**
 * The two upload layers of one cascade (water.md section 1, step 7): `( Re h0( k ), Im h0( k ), Re h0( -k ), -Im h0( -k ) )`
 * and `( kx, kz, 1 / |k|, w )`, row-major over the centred lattice. `1 / k` is 0 at `k = 0`.
 */
export const cascadeTextures = (
  h0: Float64Array,
  n: number,
  dk: number,
  depth: number
) => {
  const amplitudes = new Float32Array(4 * n * n);
  const waves = new Float32Array(4 * n * n);

  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const i = y * n + x;
      const j = ((n - y) % n) * n + ((n - x) % n);
      const kx = (x - n / 2) * dk;
      const ky = (y - n / 2) * dk;
      const k = Math.hypot(kx, ky);

      amplitudes[4 * i] = h0[2 * i] ?? 0;
      amplitudes[4 * i + 1] = h0[2 * i + 1] ?? 0;
      amplitudes[4 * i + 2] = h0[2 * j] ?? 0;
      amplitudes[4 * i + 3] = -(h0[2 * j + 1] ?? 0);
      waves[4 * i] = kx;
      waves[4 * i + 1] = ky;
      waves[4 * i + 2] = k < 1e-6 ? 0 : 1 / k;
      waves[4 * i + 3] = dispersion(k, depth).w;
    }
  }

  return { amplitudes, waves };
};

/** Ripple field step (water.md section 11): `next = ( sum4 / 2 - previous ) x damping`, edges clamped. */
// spec: docs/modern-rendering/water.md#11-ripples-with-stamps
export const rippleStep = (
  prev: Float32Array,
  cur: Float32Array,
  next: Float32Array,
  size: number,
  damping: number
) => {
  /** The current field at a clamped texel. */
  const at = (x: number, y: number) =>
    cur[
      Math.min(size - 1, Math.max(0, y)) * size +
        Math.min(size - 1, Math.max(0, x))
    ] ?? 0;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      next[y * size + x] =
        ((at(x + 1, y) + at(x - 1, y) + at(x, y + 1) + at(x, y - 1)) / 2 -
          (prev[y * size + x] ?? 0)) *
        damping;
    }
  }
};

/** One stamp run for `seconds` at `fps`, stepping from an accumulator at `stepHz`; returns the ring radius in texels. */
export const rippleRadiusAfter = (
  fps: number,
  seconds: number,
  stepHz: number,
  size = 129
) => {
  let prev = new Float32Array(size * size);
  let cur = new Float32Array(size * size);
  let next = new Float32Array(size * size);
  const c = (size - 1) / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x - c, y - c);

      if (d < 3) cur[y * size + x] = (Math.cos((d * Math.PI) / 3) + 1) / 2;
    }
  }

  let pending = 0;
  const frames = Math.round(seconds * fps);

  for (let f = 0; f < frames; f += 1) {
    pending += stepsDue(stepHz, 1 / fps);
    while (pending >= STEP_EPSILON) {
      rippleStep(prev, cur, next, size, 0.97);
      [prev, cur, next] = [cur, next, prev];
      pending -= 1;
    }
  }

  let best = 0;
  let radius = 0;

  for (let x = Math.ceil(c); x < size; x += 1) {
    const v = Math.abs(cur[Math.round(c) * size + x] ?? 0);

    if (v > best) {
      best = v;
      radius = x - c;
    }
  }

  return radius;
};

/** A step is due once the accumulator reaches this (1 less float rounding of `1 / fps` sums). */
export const STEP_EPSILON = 1 - 1e-6;

/** The ripple steps a frame of `dt` seconds owes at `stepHz` (added to an accumulator; never once per frame). */
export const stepsDue = (stepHz: number, dt: number) =>
  stepHz * Math.min(Math.max(dt, 0), 0.25);

/** Water's refractive index (air to water). */
export const WATER_IOR = 1.33;

/**
 * The caustic gain on a bed `depth` metres under a surface whose height Laplacian is `laplacian` (1/m): light refracted
 * through a curved surface converges by the area ratio `1 / ( 1 + a lap )`, `a = depth ( 1 - 1 / eta )` for a sun near the
 * zenith (the area-ratio method, `wallace-caustics`; water.md "Future required features", the first starting point).
 * Clamped to `[ 0, maxGain ]`; a flat surface gives 1.
 */
// spec: docs/modern-rendering/water.md#caustics-as-built-t-461
export const causticGain = (depth: number, laplacian: number, maxGain = 4) => {
  const a = Math.max(depth, 0) * (1 - 1 / WATER_IOR);

  return Math.min(
    maxGain,
    1 / Math.max(Math.abs(1 + a * laplacian), 1 / maxGain)
  );
};
