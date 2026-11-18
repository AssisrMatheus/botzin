// spec: docs/specs/game/engine/animation.md#mechanics
// Plays a looping glTF clip of linear or step (`InterpolateDiscrete`, T-369) position, quaternion and scale tracks onto
// the nodes of a shape without `AnimationMixer` (T-329). The mixer evaluates every track through megamorphic `Interpolant.evaluate` calls and stores
// each result in object fields, which the browser boxes: 0.5 KB per frame for the world's two `outdoorflash` shapes and
// the whales (`work/t-329/r4.out`). This sampler does the same arithmetic over typed arrays and writes each node's local
// `matrix` (the way `bot-animator.ts` `poseBoneMatrix` does a bone), so a frame allocates nothing.
//
// What it reproduces (`three/src/animation/AnimationAction.js` `_updateTime`, `math/interpolants/LinearInterpolant.js`,
// `QuaternionLinearInterpolant.js`, `Quaternion.slerpFlat`, `core/Object3D.js` `updateMatrix`): a repeating action at time
// scale 1 and weight 1 shows the clip at `time - duration * floor(time / duration)`; a linear vector track lerps the
// two keys around the time, a quaternion track slerps them (a lerp and a normalise below a dot of 0.9995); before the
// first key and from the last the track holds that key. A clip with any other track kind or interpolation is refused
// (`createClipSampler` returns `undefined`) and the caller keeps the mixer.

import {
  AnimationClip,
  InterpolateDiscrete,
  InterpolateLinear,
  Object3D,
  PropertyBinding,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack
} from 'three/webgpu';

/** Whether `value` is a scene node. */
const isObject = (value: unknown): value is Object3D =>
  value instanceof Object3D;

/** What `createClipSampler` makes. */
export type ClipSampler = {
  /** Poses the nodes at `cell[0]` seconds since the clip started (looping): the cell is the caller's, so no number is boxed. */
  readonly apply: (cell: Float64Array) => void;
  /** The clip's length in seconds. */
  readonly duration: number;
};

/** A node and its local transform: position (3), quaternion (4), scale (3). */
type Node = {
  readonly object: Object3D;
  readonly state: Float64Array;
};

/** One animated property of one node. */
type Track = {
  /** The base of the node's component in {@link Node.state}: 0 position, 3 quaternion, 7 scale. */
  readonly at: number;
  /**
   * A step track (`InterpolateDiscrete`): it holds the key at or before the time, as `DiscreteInterpolant` does
   * (`math/interpolants/DiscreteInterpolant.js`, `copySampleValue_(i1 - 1)`); the guided missile's `fire`, `deactivate`
   * and `reload` (T-369).
   */
  readonly discrete: boolean;
  node: number;
  readonly object: Object3D;
  readonly times: Float32Array;
  /** The track's keys: `width` numbers per key. */
  readonly values: Float32Array;
  readonly width: 3 | 4;
};

/**
 * Makes `object.position`, `quaternion` and `scale` read (and write) the sampler's state, so what reads a node's own
 * transform (a test, the debug seam) still finds the pose; the components are accessors over the typed state, not fields.
 */
const expose = (node: Node) => {
  const vectors = [
    [node.object.position, 0, ['x', 'y', 'z']],
    [node.object.quaternion, 3, ['x', 'y', 'z', 'w']],
    [node.object.scale, 7, ['x', 'y', 'z']]
  ] as const;

  for (const [target, base, axes] of vectors) {
    axes.forEach((axis, offset) => {
      Object.defineProperty(target, axis, {
        configurable: true,
        enumerable: true,
        /** Reads the component from the typed state. */
        get: () => node.state[base + offset] ?? 0,
        /** Writes the component to the typed state. */
        set: (value: number) => {
          node.state[base + offset] = value;
        }
      });
    });
  }
};

/** The property names of the tracks this sampler plays, with their offsets and widths. */
const PROPERTIES = {
  position: { at: 0, width: 3 },
  quaternion: { at: 3, width: 4 },
  scale: { at: 7, width: 3 }
} as const;

/** Writes `node.matrix` from its state: `Matrix4.compose`'s arithmetic, through the elements only. */
const compose = (node: Node) => {
  const s = node.state;
  const x = s[3] ?? 0;
  const y = s[4] ?? 0;
  const z = s[5] ?? 0;
  const w = s[6] ?? 1;
  const sx = s[7] ?? 1;
  const sy = s[8] ?? 1;
  const sz = s[9] ?? 1;
  const te = node.object.matrix.elements;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;

  te[0] = (1 - (yy + zz)) * sx;
  te[1] = (xy + wz) * sx;
  te[2] = (xz - wy) * sx;
  te[3] = 0;
  te[4] = (xy - wz) * sy;
  te[5] = (1 - (xx + zz)) * sy;
  te[6] = (yz + wx) * sy;
  te[7] = 0;
  te[8] = (xz + wy) * sz;
  te[9] = (yz - wx) * sz;
  te[10] = (1 - (xx + yy)) * sz;
  te[11] = 0;
  te[12] = s[0] ?? 0;
  te[13] = s[1] ?? 0;
  te[14] = s[2] ?? 0;
  te[15] = 1;
  node.object.matrixWorldNeedsUpdate = true;
};

/** The time being sampled, in a typed cell: a fresh double passed to every track's call would be boxed (T-329). */
const timeCell = new Float64Array(1);

/** Samples one track at `timeCell[0]` into its node's state. */
const sampleTrack = (track: Track, nodes: readonly Node[]) => {
  const time = timeCell[0] ?? 0;
  const { times, values, width } = track;
  const state = nodes[track.node]?.state;

  if (state === undefined) {
    return;
  }

  const last = times.length - 1;
  const at = track.at;

  if (time >= (times[last] ?? 0) || last === 0) {
    for (let i = 0; i < width; i += 1) {
      state[at + i] = values[last * width + i] ?? 0;
    }

    return;
  }

  if (time < (times[0] ?? 0)) {
    for (let i = 0; i < width; i += 1) {
      state[at + i] = values[i] ?? 0;
    }

    return;
  }

  // The key `i1` with `times[i1 - 1] <= time < times[i1]`: a binary search (keys are ascending and few).
  let low = 0;
  let high = last;

  while (high - low > 1) {
    const mid = (low + high) >> 1;

    if ((times[mid] ?? 0) <= time) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const from = low * width;

  if (track.discrete) {
    for (let i = 0; i < width; i += 1) {
      state[at + i] = values[from + i] ?? 0;
    }

    return;
  }

  const t0 = times[low] ?? 0;
  const t1 = times[high] ?? 0;
  const alpha = (time - t0) / (t1 - t0);
  const to = high * width;

  if (width === 3) {
    const weight0 = 1 - alpha;

    for (let i = 0; i < 3; i += 1) {
      state[at + i] =
        (values[from + i] ?? 0) * weight0 + (values[to + i] ?? 0) * alpha;
    }

    return;
  }

  // `Quaternion.slerpFlat`.
  let x0 = values[from] ?? 0;
  let y0 = values[from + 1] ?? 0;
  let z0 = values[from + 2] ?? 0;
  let w0 = values[from + 3] ?? 1;
  let x1 = values[to] ?? 0;
  let y1 = values[to + 1] ?? 0;
  let z1 = values[to + 2] ?? 0;
  let w1 = values[to + 3] ?? 1;

  if (w0 !== w1 || x0 !== x1 || y0 !== y1 || z0 !== z1) {
    let dot = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;

    if (dot < 0) {
      x1 = -x1;
      y1 = -y1;
      z1 = -z1;
      w1 = -w1;
      dot = -dot;
    }

    let s = 1 - alpha;
    let u = alpha;

    if (dot < 0.9995) {
      const theta = Math.acos(dot);
      const sin = Math.sin(theta);

      s = Math.sin(s * theta) / sin;
      u = Math.sin(u * theta) / sin;
      x0 = x0 * s + x1 * u;
      y0 = y0 * s + y1 * u;
      z0 = z0 * s + z1 * u;
      w0 = w0 * s + w1 * u;
    } else {
      x0 = x0 * s + x1 * u;
      y0 = y0 * s + y1 * u;
      z0 = z0 * s + z1 * u;
      w0 = w0 * s + w1 * u;

      const f = 1 / Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0 + w0 * w0);

      x0 *= f;
      y0 *= f;
      z0 *= f;
      w0 *= f;
    }
  }

  state[at] = x0;
  state[at + 1] = y0;
  state[at + 2] = z0;
  state[at + 3] = w0;
};

/** The clips of one shape that play without `AnimationMixer`, over the nodes they animate (see {@link createClipPlayer}). */
export type ClipPlayer = {
  /**
   * Registers `clip` and returns its index, or -1 when a track is not a linear or step position, quaternion or scale track
   * of a node that exists (the caller leaves that clip's thread at rest). Nodes the clip is the first to animate join the player with their
   * transform at this moment, so register a clip before another one has posed its nodes.
   */
  readonly add: (clip: AnimationClip) => number;
  /**
   * Poses every node of the player for clip `index` at `cell[0]` seconds: the nodes' rest transforms, then the clip's tracks
   * over them (what the mixer's `stop` restoring a node and a new action setting it comes to). A looping clip wraps its time
   * (`AnimationAction._updateTime`); a clip that plays once holds its first and last key outside `[0, duration]`.
   */
  readonly apply: (index: number, cell: Float64Array, loop: boolean) => void;
  /** The length in seconds of clip `index`. */
  readonly duration: (index: number) => number;
  /**
   * {@link duration} written to `out[at]`: a returned double is boxed when the call is not inlined, and a state entry asks
   * for the length (T-329).
   */
  readonly durationInto: (index: number, out: Float64Array, at: number) => void;
};

/** One registered clip. */
type Entry = { readonly duration: number; readonly tracks: Track[] };

/**
 * Makes the player of the clips of a shape: linear or step position, quaternion and scale tracks over typed arrays, writing each
 * node's local matrix. The nodes' `matrixAutoUpdate` goes off the first time a clip animates them: their `position`,
 * `quaternion` and `scale` are accessors over the player's state, no longer fields the mixer would write.
 */
export const createClipPlayer = (root: Object3D): ClipPlayer => {
  warmClipCode();

  const nodes: Node[] = [];
  /** Each node's transform when it joined: what a clip that does not animate it leaves it at. */
  const rests: Float64Array[] = [];
  const indexOf = new Map<Object3D, number>();
  const entries: Entry[] = [];

  return {
    /** Registers a clip (see `ClipPlayer.add`). */
    add: (clip) => {
      const tracks: Track[] = [];
      const joining: Object3D[] = [];

      for (const track of clip.tracks) {
        const parsed = PropertyBinding.parseTrackName(track.name);
        const property = parsed.propertyName as keyof typeof PROPERTIES;
        const layout = Object.hasOwn(PROPERTIES, property)
          ? PROPERTIES[property]
          : undefined;
        const found: null | object | undefined = PropertyBinding.findNode(
          root,
          parsed.nodeName
        );
        const object = isObject(found) ? found : undefined;
        // What `parseTrackName` leaves out is absent, whatever its declared type says.
        const extra: { objectName?: unknown; propertyIndex?: unknown } = parsed;

        if (
          layout === undefined ||
          object === undefined ||
          extra.propertyIndex !== undefined ||
          extra.objectName !== undefined ||
          (track.getInterpolation() !== InterpolateLinear &&
            track.getInterpolation() !== InterpolateDiscrete) ||
          track.getValueSize() !== layout.width ||
          track.times.length === 0
        ) {
          return -1;
        }

        if (!indexOf.has(object) && !joining.includes(object)) {
          joining.push(object);
        }

        tracks.push({
          at: layout.at,
          discrete: track.getInterpolation() === InterpolateDiscrete,
          node: -1,
          object,
          times: Float32Array.from(track.times),
          values: Float32Array.from(track.values),
          width: layout.width
        });
      }

      for (const object of joining) {
        const state = Float64Array.of(
          object.position.x,
          object.position.y,
          object.position.z,
          object.quaternion.x,
          object.quaternion.y,
          object.quaternion.z,
          object.quaternion.w,
          object.scale.x,
          object.scale.y,
          object.scale.z
        );
        const node = { object, state };

        indexOf.set(object, nodes.length);
        nodes.push(node);
        rests.push(Float64Array.from(state));
        object.matrixAutoUpdate = false;
        expose(node);
      }

      for (const track of tracks) {
        track.node = indexOf.get(track.object) ?? -1;
      }

      entries.push({ duration: clip.duration, tracks });

      return entries.length - 1;
    },
    /** Poses the nodes for a clip at a time (see `ClipPlayer.apply`). */
    apply: (index, cell, loop) => {
      const entry = entries[index];

      if (entry === undefined) {
        return;
      }

      const elapsed = cell[0] ?? 0;
      const { duration } = entry;

      if (loop) {
        // `AnimationAction._updateTime`: `time -= duration * floor(time / duration)`.
        timeCell[0] =
          duration > 0
            ? elapsed - duration * Math.floor(elapsed / duration)
            : 0;
      } else {
        timeCell[0] = elapsed;
      }

      for (let at = 0; at < nodes.length; at += 1) {
        const node = nodes[at];
        const rest = rests[at];

        if (node !== undefined && rest !== undefined) {
          node.state.set(rest);
        }
      }
      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
      for (let at = 0; at < entry.tracks.length; at += 1) {
        const track = entry.tracks[at];

        if (track !== undefined) {
          sampleTrack(track, nodes);
        }
      }
      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
      for (let at = 0; at < nodes.length; at += 1) {
        const node = nodes[at];

        if (node !== undefined) {
          compose(node);
        }
      }
    },
    /** The length of a registered clip. */
    duration: (index) => entries[index]?.duration ?? 0,
    /** Writes the clip's length to `out[at]`. */
    durationInto: (index, out, at) => {
      out[at] = entries[index]?.duration ?? 0;
    }
  };
};

/**
 * Makes the sampler of `clip` over the nodes of `root`, or `undefined` when a track is not a linear position, quaternion
 * or scale track of a node that exists: a player with the one looping clip.
 */
export const createClipSampler = (
  root: Object3D,
  clip: AnimationClip
): ClipSampler | undefined => {
  const player = createClipPlayer(root);
  const index = player.add(clip);

  return index < 0
    ? undefined
    : {
        /** Poses the nodes at the time in `cell[0]`. */
        apply: (cell) => {
          player.apply(index, cell, true);
        },
        duration: clip.duration
      };
};

/** Whether {@link warmClipCode} has run. */
let warmed = false;

/**
 * Runs the sampler's code a few thousand times on a throwaway clip, once, so the browser has compiled it before the first
 * clip that matters plays: a weapon's state clip plays for about a second per shot, too short for the sampler to leave the
 * interpreter's boxing of every double (T-329, `work/t-329/b1.out`: 250 B per frame for the 78 frames of a shot).
 */
const warmClipCode = () => {
  if (warmed) {
    return;
  }

  warmed = true;

  const holder = new Object3D();
  const nodeA = new Object3D();
  const nodeB = new Object3D();

  nodeA.name = 'warmA';
  nodeB.name = 'warmB';
  holder.add(nodeA, nodeB);

  const times = [0, 0.5, 1];
  const clip = new AnimationClip('warm', -1, [
    new VectorKeyframeTrack(
      'warmA.position',
      times,
      [0, 0, 0, 1, 2, 3, 2, 1, 0]
    ),
    new QuaternionKeyframeTrack(
      'warmA.quaternion',
      times,
      [0, 0, 0, 1, 0.3, 0, 0, 0.954, 0, 0.6, 0, 0.8]
    ),
    new VectorKeyframeTrack('warmB.scale', times, [1, 1, 1, 1, 2, 1, 1, 1, 3])
  ]);
  const player = createClipPlayer(holder);
  const index = player.add(clip);
  const cell = new Float64Array(1);

  for (let step = 0; step < WARM_STEPS; step += 1) {
    cell[0] = (step % 100) * 0.011;
    player.apply(index, cell, step % 2 === 0);
  }
};

/** Calls of `apply` the warm-up makes: past the browser's top tier threshold (about 3 000 calls). */
const WARM_STEPS = 4000;
