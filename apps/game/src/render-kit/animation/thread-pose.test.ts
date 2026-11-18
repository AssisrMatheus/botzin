// T-155 oracle items 2-4: the renderer's pose of Bot01 against a reference implementation of the cited engine rules over
// the DSQ data, and against the original's node array. The reference below shares no code with `thread-pose.ts`,
// `rig-data.ts` or `bot-animator.ts`: it reads the converted `player.glb` (the DSQ keys the converter wrote, plus each
// sequence's `extras.dts` flags) with its own accessor reader and applies the stock rules as written in
// `docs/research/bot-animation.md` "Thread composition" (`ts/tsAnimate.cc:19-21, 255-285, 483-560`,
// `ts/tsThread.cc:19-110, 177-189, 331-345, 634-700`).
import { describe, expect, test } from 'bun:test';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  type AnimationClip,
  AnimationMixer,
  Group,
  type Object3D,
  Quaternion,
  Vector3
} from 'three/webgpu';

import type { BotInstance } from '../shapes/shape-template.ts';

import { createBotAnimator } from '../../renderer/bot-animator.ts';
import { BOT01_SEQUENCES, TICK_SECONDS } from './body-animation.ts';
import { extractRig, skeletonNodes } from './rig-data.ts';

const ROOT = new URL('../../../../..', import.meta.url).pathname;
const PLAYER = `${ROOT}work/converted/data/shapes/player/bot01/player.glb`;
const ORIGINAL_MOVE = `${ROOT}work/t-028/original-move.json`;

/** The tolerance of T-028's node check (2e-3, `docs/research/bot-weapon-rendering.md`). */
const TOLERANCE = 2e-3;
const TICK = TICK_SECONDS;

// ---------------------------------------------------------------------------------------------------------------------
// The reference: stock rules over the glb's own bytes.
// ---------------------------------------------------------------------------------------------------------------------

type Mat = number[];
type Quat = [number, number, number, number];
type RefSequence = {
  blend: boolean;
  cyclic: boolean;
  duration: number;
  keys: number;
  name: string;
  /** Per node, the rotation keys (`keys` of them) and translation keys. */
  rot: Map<number, Quat[]>;
  trn: Map<number, Vec[]>;
};

type RefShape = {
  names: string[];
  nodes: { parent: number; rest: { q: Quat; t: Vec } }[];
  sequences: RefSequence[];
};

type Vec = [number, number, number];

/** Reads the glb's JSON and binary chunks and the animation accessors, by hand. */
const readReference = async (): Promise<RefShape | undefined> => {
  const file = Bun.file(PLAYER);

  if (!(await file.exists())) {
    return undefined;
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))
  ) as {
    accessors: {
      bufferView: number;
      byteOffset?: number;
      count: number;
      type: string;
    }[];
    animations: {
      channels: {
        sampler: number;
        target: { node: number; path: string };
      }[];
      extras: { dts: Record<string, unknown> };
      name: string;
      samplers: { input: number; output: number }[];
    }[];
    bufferViews: { byteOffset?: number }[];
    nodes: {
      children?: number[];
      extras?: { dtsNode?: number; dtsObject?: number };
      rotation?: Quat;
      translation?: Vec;
    }[];
  };
  const binStart = 20 + jsonLength + 8;
  /** Reads the rows of one accessor as number lists. */
  const read = (accessorIndex: number) => {
    const accessor = json.accessors[accessorIndex];

    if (accessor === undefined) {
      throw new Error('missing accessor');
    }

    const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type] ?? 1;
    const start =
      binStart +
      (json.bufferViews[accessor.bufferView]?.byteOffset ?? 0) +
      (accessor.byteOffset ?? 0);
    const rows: number[][] = [];

    for (let row = 0; row < accessor.count; row++) {
      rows.push(
        Array.from({ length: width }, (_, column) =>
          view.getFloat32(start + (row * width + column) * 4, true)
        )
      );
    }

    return rows;
  };

  // The skeleton: nodes with a DTS index and no object index, by that index; parents from the children lists.
  const skeleton = new Map<number, number>();

  json.nodes.forEach((node, glTfIndex) => {
    if (
      node.extras?.dtsNode !== undefined &&
      node.extras.dtsObject === undefined
    ) {
      skeleton.set(glTfIndex, node.extras.dtsNode);
    }
  });

  const parentOf = new Map<number, number>();

  json.nodes.forEach((node, glTfIndex) => {
    for (const child of node.children ?? []) {
      parentOf.set(child, glTfIndex);
    }
  });

  const nodes: RefShape['nodes'] = [];

  for (const [glTfIndex, dtsIndex] of skeleton) {
    const node = json.nodes[glTfIndex];
    const parent = parentOf.get(glTfIndex);

    nodes[dtsIndex] = {
      parent: parent === undefined ? -1 : (skeleton.get(parent) ?? -1),
      rest: {
        q: node?.rotation ?? [0, 0, 0, 1],
        t: node?.translation ?? [0, 0, 0]
      }
    };
  }

  const names: string[] = [];
  const sequences: RefSequence[] = [];

  for (const animation of json.animations) {
    const name = animation.name.toLowerCase();

    // First one wins (`TSShape::findSequence`).
    if (names.includes(name)) {
      continue;
    }

    const dts = animation.extras.dts as {
      blend: boolean;
      cyclic: boolean;
      duration: number;
      numKeyframes: number;
    };
    const sequence: RefSequence = {
      blend: dts.blend,
      cyclic: dts.cyclic,
      duration: dts.duration,
      keys: dts.numKeyframes,
      name,
      rot: new Map(),
      trn: new Map()
    };

    for (const channel of animation.channels) {
      const dtsIndex = skeleton.get(channel.target.node);
      const sampler = animation.samplers[channel.sampler];

      if (dtsIndex === undefined || sampler === undefined) {
        continue;
      }

      const rows = read(sampler.output).slice(0, dts.numKeyframes);

      if (channel.target.path === 'rotation') {
        sequence.rot.set(dtsIndex, rows as Quat[]);
      } else if (channel.target.path === 'translation') {
        sequence.trn.set(dtsIndex, rows as Vec[]);
      }
    }

    names.push(name);
    sequences.push(sequence);
  }

  return { names, nodes, sequences };
};

// 4x4 row-major matrices.
/** The identity matrix. */
const identity = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** The product `a * b`. */
const multiply = (a: Mat, b: Mat): Mat => {
  const out: Mat = Array.from({ length: 16 }, () => 0);

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      for (let k = 0; k < 4; k++) {
        out[r * 4 + c] =
          (out[r * 4 + c] ?? 0) + (a[r * 4 + k] ?? 0) * (b[k * 4 + c] ?? 0);
      }
    }
  }

  return out;
};

/** The matrix of a rotation and a translation. */
const fromQuat = ([x, y, z, w]: Quat, t: Vec = [0, 0, 0]): Mat => [
  1 - 2 * (y * y + z * z),
  2 * (x * y - z * w),
  2 * (x * z + y * w),
  t[0],
  2 * (x * y + z * w),
  1 - 2 * (x * x + z * z),
  2 * (y * z - x * w),
  t[1],
  2 * (x * z - y * w),
  2 * (y * z + x * w),
  1 - 2 * (x * x + y * y),
  t[2],
  0,
  0,
  0,
  1
];

/** A normalised lerp that takes the short way round. */
const nlerp = (a: Quat, b: Quat, k: number): Quat => {
  const sign =
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const q = a.map((x, i) => x + k * (sign * (b[i] ?? 0) - x));
  const length = Math.hypot(...q);

  return q.map((x) => x / length) as Quat;
};

/** A linear interpolation of two vectors. */
const lerp3 = (a: Vec, b: Vec, k: number): Vec => [
  a[0] + k * (b[0] - a[0]),
  a[1] + k * (b[1] - a[1]),
  a[2] + k * (b[2] - a[2])
];

/** `TSThread::selectKeyframes`: the two keys and the fraction between them. */
const selectKeyframes = (sequence: RefSequence, pos: number) => {
  const n = sequence.keys;

  if (sequence.cyclic) {
    const kf = pos * n;
    const k1 = Math.floor(kf);

    return { k1, k2: k1 === n - 1 ? 0 : k1 + 1, kpos: kf - k1 };
  }

  if (pos === 1) {
    return { k1: n - 1, k2: n - 1, kpos: 0 };
  }

  const kf = pos * (n - 1);
  const k1 = Math.floor(kf);

  return { k1, k2: k1 + 1, kpos: kf - k1 };
};

/** A thread of the reference: a sequence, a position, a time scale and perhaps a transition. */
type RefThread = {
  pos: number;
  scale: number;
  sequence: number;
  transition?: RefTransition;
};

type RefTransition = {
  duration: number;
  oldRot: Set<number>;
  oldTrn: Set<number>;
  pos: number;
};

/**
 * The reference instance: one action thread, its transition state as `TSShapeInstance` keeps it, and the blend threads.
 */
class Reference {
  action: RefThread = { pos: 0, scale: 1, sequence: 0 };
  /** Blend threads in the order the thread list applies them. */
  blends: { pos: number; sequence: number }[] = [];
  readonly shape: RefShape;
  /** `mNodeReferenceRotations` and `mNodeReferenceTranslations`. */
  private referenceRot = new Map<number, Quat>();
  private referenceTrn = new Map<number, Vec>();
  private transitionRot = new Set<number>();
  private transitionTrn = new Set<number>();

  /** Makes the reference of a shape. */
  constructor(shape: RefShape) {
    this.shape = shape;
  }

  /** `TSThread::advanceTime(dt)` of the action thread. */
  advance(seconds: number) {
    const thread = this.action;
    const sequence = this.shape.sequences[thread.sequence];

    if (sequence === undefined) {
      return;
    }

    const transition = thread.transition;
    let delta =
      (thread.scale * seconds) / (transition?.duration ?? sequence.duration);

    if (transition !== undefined) {
      transition.pos += Math.abs(delta);

      if (transition.pos >= 1) {
        this.clearTransition();
      }

      delta *= transition.duration / sequence.duration;
    }

    thread.pos += delta;

    if (sequence.cyclic) {
      thread.pos -= Math.trunc(thread.pos);

      if (thread.pos < 0) thread.pos += 1;
      if (thread.pos >= 1) thread.pos -= 1;
    } else {
      thread.pos = Math.min(1, Math.max(0, thread.pos));
    }
  }

  /** `TSShapeInstance::setSequence`. */
  setSequence(sequence: number, pos: number) {
    this.clearTransition();
    this.action = { pos, scale: this.action.scale, sequence };
  }

  /** `TSShapeInstance::transitionToSequence` and `TSThread::transitionToSequence`. */
  transitionTo(sequence: number, pos: number, duration: number) {
    // animateNodeSubtrees(): the pose as it is now.
    const now = this.nonBlend();
    const left = this.shape.sequences[this.action.sequence];
    const entered = this.shape.sequences[sequence];
    const previous = this.action.transition;
    const oldRot = new Set(previous?.oldRot ?? []);
    const oldTrn = new Set(previous?.oldTrn ?? []);

    // `tsThread.cc:177-189`: during a transition the sets grow, otherwise they restart at the sequence being left.
    for (const node of left?.rot.keys() ?? []) oldRot.add(node);
    for (const node of left?.trn.keys() ?? []) oldTrn.add(node);

    this.action = {
      pos,
      scale: this.action.scale,
      sequence,
      transition: { duration, oldRot, oldTrn, pos: 0 }
    };
    this.transitionRot = new Set([...oldRot, ...(entered?.rot.keys() ?? [])]);
    this.transitionTrn = new Set([...oldTrn, ...(entered?.trn.keys() ?? [])]);
    this.referenceRot.clear();
    this.referenceTrn.clear();

    for (const node of this.transitionRot) {
      this.referenceRot.set(node, now.rot[node] ?? [0, 0, 0, 1]);
    }

    for (const node of this.transitionTrn) {
      this.referenceTrn.set(node, now.trn[node] ?? [0, 0, 0]);
    }
  }

  /** Every skeleton node's model matrix (row-major), after the blend threads. */
  world(): Mat[] {
    const { rot, trn } = this.nonBlend();
    const local = rot.map((q, node) => fromQuat(q, trn[node]));

    for (const blend of this.blends) {
      const sequence = this.shape.sequences[blend.sequence];

      if (sequence === undefined) {
        continue;
      }

      const { k1, k2, kpos } = selectKeyframes(sequence, blend.pos);
      const nodes = new Set([...sequence.rot.keys(), ...sequence.trn.keys()]);

      for (const node of [...nodes].toSorted((a, b) => a - b)) {
        const keysR = sequence.rot.get(node);
        const keysT = sequence.trn.get(node);
        const q =
          keysR === undefined
            ? ([0, 0, 0, 1] as Quat)
            : nlerp(keysR[k1] ?? [0, 0, 0, 1], keysR[k2] ?? [0, 0, 0, 1], kpos);
        const t =
          keysT === undefined
            ? ([0, 0, 0] as Vec)
            : lerp3(keysT[k1] ?? [0, 0, 0], keysT[k2] ?? [0, 0, 0], kpos);

        local[node] = multiply(local[node] ?? identity(), fromQuat(q, t));
      }
    }

    const world: Mat[] = [];

    this.shape.nodes.forEach((node, index) => {
      const parent = world[node.parent];

      world[index] =
        node.parent >= 0 && parent !== undefined
          ? multiply(parent, local[index] ?? identity())
          : (local[index] ?? identity());
    });

    return world;
  }

  /** `TSShapeInstance::clearTransition` for the one action thread. */
  private clearTransition() {
    this.action.transition = undefined;
    this.transitionRot.clear();
    this.transitionTrn.clear();
  }

  /** The non-blend pose: defaults, the action thread's keys, then the transition's lerp. */
  private nonBlend() {
    const rot: Quat[] = this.shape.nodes.map((node) => node.rest.q);
    const trn: Vec[] = this.shape.nodes.map((node) => node.rest.t);
    const sequence = this.shape.sequences[this.action.sequence];

    if (sequence !== undefined) {
      const { k1, k2, kpos } = selectKeyframes(sequence, this.action.pos);

      for (const [node, keys] of sequence.rot) {
        rot[node] = nlerp(
          keys[k1] ?? [0, 0, 0, 1],
          keys[k2] ?? [0, 0, 0, 1],
          kpos
        );
      }

      for (const [node, keys] of sequence.trn) {
        trn[node] = lerp3(keys[k1] ?? [0, 0, 0], keys[k2] ?? [0, 0, 0], kpos);
      }
    }

    const transition = this.action.transition;

    if (transition !== undefined) {
      for (const node of this.transitionRot) {
        rot[node] = nlerp(
          this.referenceRot.get(node) ?? [0, 0, 0, 1],
          rot[node] ?? [0, 0, 0, 1],
          transition.pos
        );
      }

      for (const node of this.transitionTrn) {
        trn[node] = lerp3(
          this.referenceTrn.get(node) ?? [0, 0, 0],
          trn[node] ?? [0, 0, 0],
          transition.pos
        );
      }
    }

    return { rot, trn };
  }
}

/** The arm and `look` positions of a pitch (`bin:0x4a4180`, `docs/research/bot-weapon-rendering.md` "The look thread"). */
const lookPositionsOf = (pitch: number, rootAction: boolean) => {
  const tp = Math.min(1, Math.max(0, (pitch + 1.3962634) / 2.7925268));

  return rootAction ? { arm: tp, look: 0.5 } : { arm: 0.5, look: tp };
};

// ---------------------------------------------------------------------------------------------------------------------
// The renderer side, driven through the animator with the same states.
// ---------------------------------------------------------------------------------------------------------------------

/** Loads `player.glb` the way the game does and wraps it as the bot the animator drives. */
const loadBot = async () => {
  const bytes = await Bun.file(PLAYER).arrayBuffer();
  const gltf = await new Promise<GLTF>((resolve, reject) => {
    new GLTFLoader().parse(bytes, '', resolve, (error) => {
      reject(error instanceof Error ? error : new Error('glb parse failed'));
    });
  });
  const clips = new Map<string, AnimationClip>();

  for (const clip of gltf.animations) {
    const name = clip.name.toLowerCase();

    if (!clips.has(name)) {
      clips.set(name, clip);
    }
  }

  const names = [...clips.keys()];
  const rig = extractRig(gltf.scene, [...clips.values()]);
  const bot = {
    bones: skeletonNodes(gltf.scene),
    /** The clip of a sequence name. */
    clip: (name: string) => clips.get(name.toLowerCase()),
    holder: new Group(),
    mixer: new AnimationMixer(gltf.scene),
    model: gltf.scene,
    mount: undefined,
    rig,
    /** The index of a sequence name in the rig. */
    sequenceIndex: (name: string) => names.indexOf(name.toLowerCase())
  } as unknown as BotInstance;

  return { bot, names, scene: gltf.scene };
};

/** A snapshot entity for the animator. */
const entity = (
  sim: number,
  position: number,
  blend: number,
  armed: boolean
) => ({
  bodyBlend: blend,
  bodyPosition: position,
  bodySequence: sim,
  bodyTimeScale: 1,
  imageState: null,
  mountedWeapon: armed ? 'SingleCannon' : null
});

/** The worst difference between the renderer's bone matrices and the reference's, and the node it is at. */
const worstDifference = (
  scene: Object3D,
  bones: readonly (Object3D | undefined)[],
  world: Mat[]
) => {
  scene.updateMatrixWorld(true);

  let worst = 0;
  let at = -1;

  bones.forEach((bone, node) => {
    const expected = world[node];

    if (bone === undefined || expected === undefined) {
      return;
    }

    const actual = bone.matrixWorld.toArray();

    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 4; column++) {
        // `Matrix4.toArray` is column-major.
        const difference = Math.abs(
          (actual[column * 4 + row] ?? 0) - (expected[row * 4 + column] ?? 0)
        );

        if (difference > worst) {
          worst = difference;
          at = node;
        }
      }
    }
  });

  return { at, worst };
};

/** The sim sequence index of a Bot01 sequence name. */
const simIndexOf = (name: string) => BOT01_SEQUENCES.indexOf(name as never);

/** Pins the reference to the sim's state the way the sim steps it: advance first, then the selector. */
type Step = { pitch: number; transitionTo?: string };

/**
 * Runs `steps` through the reference (one per tick: advance, then maybe a transition) and the animator (one sync per
 * tick at alpha 0, from the reference's thread state, as the sim's snapshot would give it) and returns the worst node
 * difference of every tick.
 */
const run = (
  { bot, names, scene }: Awaited<ReturnType<typeof loadBot>>,
  shape: RefShape,
  start: { armed: boolean; sequence: string },
  steps: readonly Step[]
) => {
  const reference = new Reference(shape);
  const animator = createBotAnimator(bot, {});
  const armName = start.armed ? 'shotriflelook' : 'look';
  const arm = names.indexOf(armName);
  const look = names.indexOf('look');
  let sim = simIndexOf(start.sequence);

  reference.setSequence(names.indexOf(start.sequence), 0);
  reference.blends = [
    { pos: 0.5, sequence: arm },
    { pos: 0.5, sequence: look }
  ];

  const differences: number[] = [];
  /** Feeds the animator the reference thread and compares the two poses. */
  const sync = (pitch: number) => {
    const { action } = reference;
    const root = sim === 0 || (sim >= 10 && sim <= 16 && sim % 2 === 0);
    const positions = lookPositionsOf(pitch, root);

    reference.blends = [
      { pos: positions.arm, sequence: arm },
      { pos: positions.look, sequence: look }
    ];
    animator.sync(
      entity(sim, action.pos, action.transition?.pos ?? 1, start.armed),
      pitch
    );
    differences.push(
      worstDifference(scene, bot.bones, reference.world()).worst
    );
  };

  sync(0);

  for (const step of steps) {
    reference.advance(TICK);

    if (step.transitionTo !== undefined) {
      const target = simIndexOf(step.transitionTo);

      reference.transitionTo(
        names.indexOf(step.transitionTo.toLowerCase()),
        0,
        target === 8 || target === 9 ? 0.15 : 0.25
      );
      sim = target;
    }

    sync(step.pitch);
  }

  return differences;
};

/** `count` copies of a step. */
const repeat = (count: number, step: Step): Step[] =>
  Array.from({ length: count }, () => step);

const shape = await readReference();
const loaded = shape === undefined ? undefined : await loadBot();
const hasOriginal = await Bun.file(ORIGINAL_MOVE).exists();

describe('the renderer composes Bot01 as the cited rules do (T-155)', () => {
  if (shape === undefined || loaded === undefined) {
    test.skip('player.glb is not converted here', () => undefined);

    return;
  }

  /** Registers one test that runs `steps` and checks the worst node difference. */
  const check = (
    label: string,
    start: { armed: boolean; sequence: string },
    steps: readonly Step[]
  ) => {
    test(label, () => {
      const worst = Math.max(...run(loaded, shape, start, steps));

      expect(worst).toBeLessThan(TOLERANCE);
    });
  };

  check(
    'idle armed',
    { armed: true, sequence: 'shotrifleroot' },
    repeat(40, { pitch: 0 })
  );

  check(
    'running armed while aiming up and down',
    { armed: true, sequence: 'run' },
    Array.from({ length: 60 }, (_, tick) => ({
      pitch: 1.2 * Math.sin(tick / 6)
    }))
  );

  check(
    'run to fall to land, the second transition started mid-transition',
    { armed: true, sequence: 'run' },
    [
      ...repeat(20, { pitch: 0.3 }),
      { pitch: 0.3, transitionTo: 'fall' },
      ...repeat(4, { pitch: 0.3 }),
      { pitch: 0.3, transitionTo: 'land' },
      ...repeat(25, { pitch: 0.3 })
    ]
  );

  check(
    'a transition into the jump (0.15 s) from the root pose',
    { armed: true, sequence: 'shotrifleroot' },
    [
      ...repeat(5, { pitch: 0 }),
      { pitch: 0, transitionTo: 'jump' },
      ...repeat(10, { pitch: 0 })
    ]
  );

  check('impact while aiming', { armed: true, sequence: 'shotrifleroot' }, [
    ...repeat(10, { pitch: 0.8 }),
    { pitch: 0.8, transitionTo: 'impact' },
    ...repeat(30, { pitch: 0.8 })
  ]);

  check('strafe while armed', { armed: true, sequence: 'shotrifleroot' }, [
    ...repeat(3, { pitch: -0.4 }),
    { pitch: -0.4, transitionTo: 'strafeL' },
    ...repeat(20, { pitch: -0.4 }),
    { pitch: -0.4, transitionTo: 'strafeR' },
    ...repeat(20, { pitch: -0.4 })
  ]);

  check('an unarmed run', { armed: false, sequence: 'root' }, [
    ...repeat(3, { pitch: 0.5 }),
    { pitch: 0.5, transitionTo: 'run' },
    ...repeat(30, { pitch: 0.5 })
  ]);

  test('the sequence flags come from the shape, not from the port', () => {
    const flags = Object.fromEntries(
      loaded.bot.rig?.sequences.map((sequence) => [
        sequence.name,
        `${sequence.blend ? 'b' : '-'}${sequence.cyclic ? 'c' : '-'}${String(sequence.priority)}`
      ]) ?? []
    );

    expect(flags.look).toBe('b-0');
    expect(flags.shotriflelook).toBe('b-0');
    expect(flags.run).toBe('-c0');
    expect(flags.root).toBe('-c0');
    expect(flags.impact).toBe('--0');
    // Every sequence of Bot01 has priority 0 and only the two look families blend (task T-155 notes).
    expect(
      loaded.bot.rig?.sequences
        .filter(({ blend }) => blend)
        .map(({ name }) => name)
    ).toEqual([
      'look',
      'shotbackpacklook',
      'shotlauncherlook',
      'shotpistollook',
      'shotriflelook'
    ]);
  });
});

describe('the pose of the running bot against the original node array (T-028 pose 3)', () => {
  const original = Bun.file(ORIGINAL_MOVE);

  if (!hasOriginal || shape === undefined || loaded === undefined) {
    test.skip('the capture is not here', () => undefined);

    return;
  }

  test('all 41 node matrices agree with the engine to the T-028 tolerance', async () => {
    const { botNodes, pitch, threads } = JSON.parse(await original.text()) as {
      botNodes: Record<string, number[]>;
      pitch: number;
      threads: { action: { position: number } };
    };
    const animator = createBotAnimator(loaded.bot, {});

    animator.sync(
      entity(simIndexOf('run'), threads.action.position, 1, true),
      pitch
    );
    loaded.scene.updateMatrixWorld(true);

    // The converter's axis map sits once on the root; undo it to read Torque's frame as the capture does.
    const reference = await readReference();

    expect(reference).toBeDefined();
    expect(Object.keys(botNodes)).toHaveLength(41);

    // The renderer's node matrices in Torque's space come from `torque-nodes.ts`, which T-028 validated.
    const { torqueNodeMatrices } =
      await import('../../renderer/torque-nodes.ts');
    const matrices = torqueNodeMatrices(loaded.scene);
    let worst = 0;

    for (const [node, expected] of Object.entries(botNodes)) {
      const actual = matrices[Number(node)];

      expect(actual).toBeDefined();
      expected.forEach((value, i) => {
        worst = Math.max(worst, Math.abs(value - (actual?.[i] ?? 0)));
      });
    }

    expect(worst).toBeLessThan(TOLERANCE);
  });
});

/** Every bone's local matrix (the animator writes it, not the bone's quaternion), as one list of numbers. */
const poseOf = (bot: BotInstance) =>
  bot.bones.flatMap((bone) =>
    bone === undefined ? [] : [...bone.matrix.elements]
  );

/** The largest change of any number between two poses. */
const change = (a: number[], b: number[]) =>
  Math.max(...a.map((x, i) => Math.abs(x - (b[i] ?? 0))));

describe('the body thread moves on every frame of a transition at 240 Hz (T-155 item 4)', () => {
  if (loaded === undefined) {
    test.skip('player.glb is not converted here', () => undefined);

    return;
  }

  const { bot, names } = loaded;
  const runSeconds = bot.rig?.sequences[names.indexOf('run')]?.duration ?? 1;
  const strafeSeconds =
    bot.rig?.sequences[names.indexOf('strafer')]?.duration ?? 1;

  /**
   * Plays D (strafe) after a run, the sim's way: one snapshot per 32 ms tick, the animator called every 1/240 s with the
   * fraction of the tick elapsed. `alpha` replaces that fraction (the old behaviour, a step per tick, is `() => 0`).
   * Returns the pose change of every frame from the tick the transition starts to the tick it ends.
   */
  const play = (alphaOf: (fraction: number) => number) => {
    const animator = createBotAnimator(bot, {});
    const switchTick = 20;
    const frames: number[][] = [];
    let first = -1;

    for (let frame = 0; frame < 240; frame++) {
      const time = frame / 240;
      const tick = Math.floor(time / TICK + 1e-9);
      const fraction = (time - tick * TICK) / TICK;
      // The sim: run until `switchTick`, then the transition into strafeR (0.25 s: 8 ticks) with the thread at 0.
      const sinceSwitch = tick - switchTick;
      const transition = sinceSwitch >= 0 && sinceSwitch * TICK < 0.25;

      if (transition && first < 0) {
        first = frames.length;
      }

      animator.sync(
        sinceSwitch < 0
          ? entity(
              2,
              (tick * TICK) / runSeconds -
                Math.floor((tick * TICK) / runSeconds),
              1,
              true
            )
          : entity(
              5,
              (sinceSwitch * TICK) / strafeSeconds,
              transition ? (sinceSwitch * TICK) / 0.25 : 1,
              true
            ),
        0,
        undefined,
        alphaOf(fraction)
      );
      frames.push(poseOf(bot));
    }

    const end = first + Math.round(0.25 * 240);

    return frames
      .slice(Math.max(first, 1), end)
      .map((pose, i) =>
        change(pose, frames[Math.max(first, 1) + i - 1] ?? pose)
      );
  };

  test('the pose changes on every frame and by about the same amount', () => {
    const deltas = play((fraction) => fraction);
    const sorted = [...deltas].toSorted((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;

    expect(deltas.length).toBeGreaterThan(50);
    expect(Math.min(...deltas)).toBeGreaterThan(1e-7);
    expect(Math.max(...deltas)).toBeLessThan(4 * median);
  });

  test('stepping by the tick (the frame alpha ignored) leaves flat runs as long as a tick, so the test would see it', () => {
    const deltas = play(() => 0);
    const flat = deltas.filter((delta) => delta < 1e-7).length;

    expect(flat).toBeGreaterThan(deltas.length / 2);
  });
});

/** A pose state of one node at rest at `restRotation` and `restTranslation`, with one blend sequence that moves it by `delta`. */
const blendTranslationPose = async (
  restRotation: readonly number[],
  restTranslation: readonly number[],
  delta: readonly number[]
) => {
  const { createPoseState, samplePose, setBlendThreads } =
    await import('./thread-pose.ts');
  const empty = { nodes: new Int32Array(), times: [], values: [] };
  const pose = createPoseState({
    nodeCount: 1,
    restRotation: Float32Array.from(restRotation),
    restTranslation: Float32Array.from(restTranslation),
    sequences: [
      {
        blend: true,
        cyclic: false,
        duration: 1,
        name: 'blend',
        priority: 0,
        rotations: empty,
        translations: {
          nodes: Int32Array.of(0),
          times: [Float32Array.of(0)],
          values: [Float32Array.from(delta)]
        }
      }
    ]
  });

  setBlendThreads(pose, [{ cell: Float64Array.of(0), sequence: 0 }]);
  samplePose(pose);

  return pose;
};

// A blend thread post-multiplies its delta: `node * [R_b | p_b]`, so the delta's translation is turned by the node's
// rotation before it is added to the node's translation (`ts/tsAnimate.cc` blend handling, `docs/research/bot-animation.md`
// "Thread composition").
// spec: docs/specs/game/engine/animation.md#mechanics
// spec: docs/research/bot-animation.md#thread-composition-t-155
describe('a blend translation is turned by the node rotation', () => {
  test('about z, a delta along x moves the node along y', async () => {
    const half = Math.SQRT1_2;
    const pose = await blendTranslationPose(
      [0, 0, half, half],
      [0, 0, 0],
      [1, 0, 0]
    );

    expect(pose.translation[0]).toBeCloseTo(0);
    expect(pose.translation[1]).toBeCloseTo(1);
  });

  test('about x, a delta along y moves the node along z', async () => {
    const half = Math.SQRT1_2;
    const pose = await blendTranslationPose(
      [half, 0, 0, half],
      [0, 0, 0],
      [0, 1, 0]
    );

    expect(pose.translation[2]).toBeCloseTo(1);
  });

  test('about a general axis, every component matches Vector3.applyQuaternion, added to the rest translation', async () => {
    const rotation = new Quaternion().setFromAxisAngle(
      new Vector3(0.3, -0.5, 0.8).normalize(),
      1.1
    );
    const rest = new Vector3(0.6, 0.1, -0.25);
    const delta = new Vector3(0.2, -0.7, 0.4);
    const pose = await blendTranslationPose(
      rotation.toArray(),
      rest.toArray(),
      delta.toArray()
    );
    // The node's rotation as the pose stores it (float32), so the reference turns the delta by the same quaternion.
    const [x = 0, y = 0, z = 0, w = 1] = pose.rotation;
    const stored = new Quaternion(x, y, z, w);
    const expected = delta.clone().applyQuaternion(stored).add(rest);

    expect(pose.translation[0]).toBeCloseTo(expected.x, 6);
    expect(pose.translation[1]).toBeCloseTo(expected.y, 6);
    expect(pose.translation[2]).toBeCloseTo(expected.z, 6);
  });
});
