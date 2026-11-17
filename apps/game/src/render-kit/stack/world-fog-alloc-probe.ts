// Allocation probe for the fog band rebuild (T-244), run by `world-fog-alloc.test.ts` in a Node subprocess under
// `--trace-gc`: V8 prints one `Scavenge` line per young-generation collection, so the number of them between the
// `MARK-START` and `MARK-END` lines is the allocation of the measured loop, whatever allocated (a closure, a context, an
// array, a boxed number), which a spy on `Array.prototype.push` cannot see. Usage:
// `node --trace-gc world-fog-alloc-probe.ts <baseline|control|closure|rebuild> [module path] [calls]`.
// `control` is the same band construction with nothing allocated by construction; `closure` is the attempt-1 shape (a `put` closure capturing `used`, made per call), kept so the test can show it sees one; `baseline` is the bare loop.
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Packed = {
  readonly negative: Float32Array;
  readonly positive: Float32Array;
};

type Rebuild = (
  volumes: readonly Volume[],
  camZ: number,
  into: Packed,
  visFactor?: number
) => void;

type Volume = {
  readonly maxHeight: number;
  readonly minHeight: number;
  readonly percentage: number;
  readonly visibleDistance: number;
};

const PAD_CAP = 1e30;
const SLOTS = 6;

/** Three volumes, as a live-volume map has: the shape `buildFogBandsInto` is meant to walk. */
const VOLUMES: readonly Volume[] = [
  { maxHeight: 41, minHeight: 10, percentage: 1, visibleDistance: 15 },
  { maxHeight: 80, minHeight: 60, percentage: 0.5, visibleDistance: 40 },
  { maxHeight: 160, minHeight: 120, percentage: 1, visibleDistance: 90 }
];

/**
 * The control: `buildFogBandsInto`'s algorithm with the slot writes spelled out in the loop bodies, so that it cannot
 * allocate a closure however V8 compiles it. The test holds the real function to this one's allocation.
 */
const control: Rebuild = (volumes, camZ, into, visFactor = 1) => {
  const count = Math.min(volumes.length, 3);
  let used = 0;
  let index = 0;

  while (index < count && !(camZ < (volumes[index]?.maxHeight ?? 0))) {
    index += 1;
  }

  let previous = camZ;

  for (; index < count; index += 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous < volume.minHeight) {
      into.positive[used * 2] = volume.minHeight - previous;
      into.positive[used * 2 + 1] = 0;
      used += 1;
      previous = volume.minHeight;
    }

    into.positive[used * 2] = volume.maxHeight - previous;
    into.positive[used * 2 + 1] =
      (1 / (volume.visibleDistance * visFactor)) * volume.percentage;
    used += 1;
    previous = volume.maxHeight;
  }

  for (let slot = used; slot < SLOTS; slot += 1) {
    into.positive[slot * 2] = PAD_CAP;
    into.positive[slot * 2 + 1] = 0;
  }

  used = 0;
  index = count - 1;

  while (index >= 0 && !(camZ > (volumes[index]?.minHeight ?? 0))) {
    index -= 1;
  }

  previous = camZ;

  for (; index >= 0; index -= 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous > volume.maxHeight) {
      into.negative[used * 2] = previous - volume.maxHeight;
      into.negative[used * 2 + 1] = 0;
      used += 1;
      previous = volume.maxHeight;
    }

    into.negative[used * 2] = previous - volume.minHeight;
    into.negative[used * 2 + 1] =
      (1 / (volume.visibleDistance * visFactor)) * volume.percentage;
    used += 1;
    previous = volume.minHeight;
  }

  for (let slot = used; slot < SLOTS; slot += 1) {
    into.negative[slot * 2] = PAD_CAP;
    into.negative[slot * 2 + 1] = 0;
  }
};

/** The attempt-1 shape, kept as a negative control: `put` is a closure over `used`, made on every call. */
const closure: Rebuild = (volumes, camZ, into, visFactor = 1) => {
  const count = Math.min(volumes.length, 3);
  let used = 0;
  let index = 0;
  /** Writes one band at the next slot of `list`. */
  const put = (list: Float32Array, cap: number, factor: number) => {
    list[used * 2] = cap;
    list[used * 2 + 1] = factor;
    used += 1;
  };

  while (index < count && !(camZ < (volumes[index]?.maxHeight ?? 0))) {
    index += 1;
  }

  let previous = camZ;

  for (; index < count; index += 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous < volume.minHeight) {
      put(into.positive, volume.minHeight - previous, 0);
      previous = volume.minHeight;
    }

    put(
      into.positive,
      volume.maxHeight - previous,
      (1 / (volume.visibleDistance * visFactor)) * volume.percentage
    );
    previous = volume.maxHeight;
  }

  for (let slot = used; slot < SLOTS; slot += 1) {
    into.positive[slot * 2] = PAD_CAP;
    into.positive[slot * 2 + 1] = 0;
  }

  used = 0;
  index = count - 1;

  while (index >= 0 && !(camZ > (volumes[index]?.minHeight ?? 0))) {
    index -= 1;
  }

  previous = camZ;

  for (; index >= 0; index -= 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous > volume.maxHeight) {
      put(into.negative, previous - volume.maxHeight, 0);
      previous = volume.maxHeight;
    }

    put(
      into.negative,
      previous - volume.minHeight,
      (1 / (volume.visibleDistance * visFactor)) * volume.percentage
    );
    previous = volume.minHeight;
  }

  for (let slot = used; slot < SLOTS; slot += 1) {
    into.negative[slot * 2] = PAD_CAP;
    into.negative[slot * 2 + 1] = 0;
  }
};

const [
  mode = 'rebuild',
  modulePath = fileURLToPath(
    new URL('./world-fog-volumes.ts', import.meta.url)
  ),
  callsText
] = process.argv.slice(2);
const calls = Number(callsText ?? 2_000_000);
const into: Packed = {
  negative: new Float32Array(SLOTS * 2),
  positive: new Float32Array(SLOTS * 2)
};
let rebuild: Rebuild = mode === 'closure' ? closure : control;

if (mode === 'rebuild') {
  const module = (await import(pathToFileURL(resolve(modulePath)).href)) as {
    buildFogBandsInto: Rebuild;
  };

  rebuild = module.buildFogBandsInto;
}

let sink = 0;

/** Runs `count` rebuilds with a camera height that changes on every call. */
const run = (count: number) => {
  for (let round = 0; round < count; round += 1) {
    const height = (round % 197) - 20.5;

    if (mode === 'baseline') {
      sink += height;
    } else {
      rebuild(VOLUMES, height, into);
    }
  }
};

// Warm up so the optimiser has compiled the loop, then collect, so the measured part starts clean.
run(50_000);
globalThis.gc?.();
process.stdout.write('MARK-START\n');
run(calls);
process.stdout.write(
  [
    'MARK-END',
    mode,
    String(calls),
    String(sink + (into.positive[0] ?? 0))
  ].join(' ') + '\n'
);
