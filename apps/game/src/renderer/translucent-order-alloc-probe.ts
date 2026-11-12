// Allocation probe for `watersBefore` (T-249), run by `translucent-order-alloc.test.ts` in a Node subprocess under
// `--trace-gc`, the pattern of `world-fog-alloc-probe.ts` (T-244): V8 prints a `Scavenge` line per young-generation
// collection, so the number of them between `MARK-START` and `MARK-END` is the allocation of the measured loop, which a
// spy cannot see for a closure. Usage:
// `node --trace-gc translucent-order-alloc-probe.ts <baseline|control|closure|real> [module path] [calls]`.
// `control` is `watersBefore` with the subtree count at module scope written inline; `closure` is the shape it had before
// T-249 (a `count` closure made on every call), kept so the test can show it sees one; `real` runs the exported function.
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Node = {
  back: Node | undefined;
  front: Node | undefined;
  readonly plane: { readonly area: number; readonly surfaceZ: number };
};

type WatersBefore = (
  tree: Node | undefined,
  size: number,
  eyeZ: number,
  pointZ: number
) => number;

/** A three-plane tree with a subtree on each side of the root, so every walk counts at least one subtree. */
const TREE: Node = {
  back: {
    back: undefined,
    front: undefined,
    plane: { area: 50, surfaceZ: 20 }
  },
  front: {
    back: undefined,
    front: {
      back: undefined,
      front: undefined,
      plane: { area: 10, surfaceZ: 90 }
    },
    plane: { area: 30, surfaceZ: 60 }
  },
  plane: { area: 100, surfaceZ: 40 }
};

/** The number of images in a subtree, at module scope (no capture). */
const countOf = (node: Node | undefined): number =>
  node === undefined ? 0 : 1 + countOf(node.back) + countOf(node.front);

/** The walk of `watersBefore` with the helper at module scope: what the real function must allocate no more than. */
const control: WatersBefore = (tree, size, eyeZ, pointZ) => {
  let before = 0;
  let node = tree;

  while (node !== undefined) {
    const eyeFront = eyeZ >= node.plane.surfaceZ;
    const pointFront = pointZ >= node.plane.surfaceZ;
    const first = eyeFront ? node.back : node.front;
    const second = eyeFront ? node.front : node.back;

    if (eyeFront !== pointFront) {
      node = first;
    } else {
      before += countOf(first) + 1;
      node = second;
    }
  }

  return Math.min(before, size);
};

/** The shape before T-249: `count` is a closure made on every call. */
const closure: WatersBefore = (tree, size, eyeZ, pointZ) => {
  /** The number of images in a subtree. */
  const count = (node: Node | undefined): number =>
    node === undefined ? 0 : 1 + count(node.back) + count(node.front);
  let before = 0;
  let node = tree;

  while (node !== undefined) {
    const eyeFront = eyeZ >= node.plane.surfaceZ;
    const pointFront = pointZ >= node.plane.surfaceZ;
    const first = eyeFront ? node.back : node.front;
    const second = eyeFront ? node.front : node.back;

    if (eyeFront !== pointFront) {
      node = first;
    } else {
      before += count(first) + 1;
      node = second;
    }
  }

  return Math.min(before, size);
};

const [
  mode = 'real',
  modulePath = fileURLToPath(
    new URL('./translucent-order.ts', import.meta.url)
  ),
  callsText
] = process.argv.slice(2);
const calls = Number(callsText ?? 2_000_000);
let walk: WatersBefore = mode === 'closure' ? closure : control;

if (mode === 'real') {
  const module = (await import(pathToFileURL(resolve(modulePath)).href)) as {
    watersBefore: WatersBefore;
  };

  walk = module.watersBefore;
}

let sink = 0;

/** Runs `count` walks with an eye and a point height that change on every call. */
const run = (count: number) => {
  for (let round = 0; round < count; round += 1) {
    const eyeZ = (round % 101) - 5;
    const pointZ = (round % 89) - 3;

    if (mode === 'baseline') {
      sink += eyeZ + pointZ;
    } else {
      sink += walk(TREE, 3, eyeZ, pointZ);
    }
  }
};

// Warm up so the optimiser has compiled the loop, then collect, so the measured part starts clean.
run(50_000);
globalThis.gc?.();
process.stdout.write('MARK-START\n');
run(calls);
process.stdout.write(
  ['MARK-END', mode, String(calls), String(sink)].join(' ') + '\n'
);
