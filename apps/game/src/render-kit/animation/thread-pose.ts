// Composes the pose of one shape from its animation threads the way Torque's `TSShapeInstance::animateNodes` does (T-155).
// Pure arithmetic over typed arrays, no three.js: `rig-data.ts` extracts the data from a loaded shape and `bot-animator.ts`
// writes the result onto the bones. The rules (stock reference, `docs/research/bot-animation.md` "Thread composition"):
//
// - The non-blend threads set each node they animate (a node of no thread keeps its default); the blend threads come
//   after, in thread-list order, each post-multiplying its per-node delta onto the node in the node's own frame
//   (`ts/tsAnimate.cc:483-560` `handleBlendSequence`, `mNodeTransforms[i].mul(mat)`).
// - A transition lerps every node of the old and the new sequence from a frozen reference pose to the thread's pose by
//   the transition's progress (`ts/tsAnimate.cc:255-285` `handleTransitionNodes`, `ts/tsThread.cc:634-700`
//   `updateTransitions`). A transition started during another keeps the nodes of the old transition
//   (`ts/tsThread.cc:177-189`) and takes the pose it was showing as its reference.
// - Rotations interpolate by a normalised lerp (`ts/tsTransform.cc:53-107` `TSTransform::interpolate`).
//
// Nothing here allocates once the composer is built (INV: no allocation per frame).

/** A thread that holds a sequence at a position and plays no transition: the arm and `look` threads. */
export type BlendThread = {
  /** The thread's position, 0 to 1 of its sequence, in `cell[0]`: a typed cell, so setting it each frame boxes no number (T-329). */
  readonly cell: Float64Array;
  sequence: number;
};

/** What the composer needs of a shape: its nodes' default pose and its sequences. */
export type RigData = {
  readonly nodeCount: number;
  /** The default rotation of every node (`TSShape::defaultRotations`), four floats each. */
  readonly restRotation: Float32Array;
  /** The default translation of every node (`TSShape::defaultTranslations`), three floats each. */
  readonly restTranslation: Float32Array;
  readonly sequences: readonly SequenceData[];
};

/** A sequence of a shape, with the flags the engine reads (`TSShape::Sequence`). */
export type SequenceData = {
  readonly blend: boolean;
  readonly cyclic: boolean;
  readonly duration: number;
  readonly name: string;
  readonly priority: number;
  readonly rotations: TrackSet;
  readonly translations: TrackSet;
};

/** One channel set of a sequence: the nodes it animates in ascending order and, per node, its keyframe times and values. */
export type TrackSet = {
  /** The node indices, ascending (`TSIntegerSet` order, the order a sequence's data is stored in). */
  readonly nodes: Int32Array;
  /** Per node, the key times in seconds. */
  readonly times: readonly Float32Array[];
  /** Per node, the key values: four floats (x, y, z, w) for a rotation, three for a translation. */
  readonly values: readonly Float32Array[];
};

/** A track that is missing, for the lookups that cannot fail. */
const EMPTY = new Float32Array(0);

/** The slots of the cell pair `setBodyStateCells` reads. */
export const BODY_POSITION = 0;
export const BODY_PROGRESS = 1;

/**
 * The clip time and the lerp factor of the sample being taken, in typed cells: passing a freshly computed double to a function
 * that is not inlined boxes it, once per call and per node (T-329).
 */
const timeCell = new Float64Array(1);
const kCell = new Float64Array(1);

/** Writes the key of `values` at `at` between keys `lo` and `lo + 1` into `out`, a rotation (nlerp) when `width` is 4. */
const sampleInto = (
  times: Float32Array,
  values: Float32Array,
  width: 3 | 4,
  out: Float32Array,
  outAt: number
) => {
  const time = timeCell[0] ?? 0;
  const last = times.length - 1;
  let lo = 0;

  if (time >= (times[last] ?? 0)) {
    lo = last;
  } else if (time > (times[0] ?? 0)) {
    // The last key at or before `time`: keys are ascending and few, so a binary search.
    let high = last;

    while (high - lo > 1) {
      const mid = (lo + high) >> 1;

      if ((times[mid] ?? 0) <= time) {
        lo = mid;
      } else {
        high = mid;
      }
    }
  }

  const hi = Math.min(lo + 1, last);
  const t0 = times[lo] ?? 0;
  const t1 = times[hi] ?? 0;
  const k = hi === lo || t1 === t0 ? 0 : (time - t0) / (t1 - t0);

  kCell[0] = k;
  const a = lo * width;
  const b = hi * width;

  if (width === 3) {
    for (let i = 0; i < 3; i++) {
      const x = values[a + i] ?? 0;

      out[outAt + i] = x + k * ((values[b + i] ?? 0) - x);
    }

    return;
  }

  nlerpCell(values, a, values, b, out, outAt);
};

/**
 * Normalised lerp of two rotations, taking the short way round (`TSTransform::interpolate`). `out` may be `q1`'s array
 * at `at1` (every component is read before it is written).
 */
export const nlerp = (
  q1: Float32Array,
  at1: number,
  q2: Float32Array,
  at2: number,
  k: number,
  out: Float32Array,
  outAt: number
) => {
  kCell[0] = k;
  nlerpCell(q1, at1, q2, at2, out, outAt);
};

/** {@link nlerp} with the factor read from `kCell`. */
const nlerpCell = (
  q1: Float32Array,
  at1: number,
  q2: Float32Array,
  at2: number,
  out: Float32Array,
  outAt: number
) => {
  const k = kCell[0] ?? 0;
  const x1 = q1[at1] ?? 0;
  const y1 = q1[at1 + 1] ?? 0;
  const z1 = q1[at1 + 2] ?? 0;
  const w1 = q1[at1 + 3] ?? 1;
  let x2 = q2[at2] ?? 0;
  let y2 = q2[at2 + 1] ?? 0;
  let z2 = q2[at2 + 2] ?? 0;
  let w2 = q2[at2 + 3] ?? 1;

  if (x1 * x2 + y1 * y2 + z1 * z2 + w1 * w2 < 0) {
    x2 = -x2;
    y2 = -y2;
    z2 = -z2;
    w2 = -w2;
  }

  const x = x1 + k * (x2 - x1);
  const y = y1 + k * (y2 - y1);
  const z = z1 + k * (z2 - z1);
  const w = w1 + k * (w2 - w1);
  // Not `Math.hypot`: it boxes its arguments per call, and `TSTransform::interpolate` takes `mSqrt` of the sum.
  const length = Math.sqrt(x * x + y * y + z * z + w * w);
  const scale = length > 0 ? 1 / length : 1;

  out[outAt] = x * scale;
  out[outAt + 1] = y * scale;
  out[outAt + 2] = z * scale;
  out[outAt + 3] = w * scale;
};

/** The clip time of a thread: its position over the sequence, 0 to 1, times the duration. */
const setClipTime = (
  sequence: SequenceData,
  thread: { readonly position: number }
) => {
  // The thread is passed, not its position: a double read from a field and passed to a call that is not inlined is boxed
  // (T-329, the action-change path runs cold).
  const { position } = thread;

  timeCell[0] =
    (position < 0 ? 0 : position > 1 ? 1 : position) * sequence.duration;
};

/** {@link setClipTime} for a blend thread, whose position is in its cell. */
const setThreadClipTime = (sequence: SequenceData, thread: BlendThread) => {
  const position = thread.cell[0] ?? 0;

  timeCell[0] =
    (position < 0 ? 0 : position > 1 ? 1 : position) * sequence.duration;
};

/**
 * One shape instance's pose state (animation.md, "Per-instance pose state"): the action thread, the blend threads and the
 * typed arrays the mechanics write, built once per view; nothing is allocated after. The shared per-shape data stays in
 * `rig` (one per shape, never written).
 */
// spec: docs/specs/game/engine/animation.md#per-instance-pose-state
export type PoseState = {
  /** The blend threads in the order they apply. */
  blends: readonly BlendThread[];
  /** The action thread: the one non-blend thread of a bot. */
  readonly body: {
    inTransition: boolean;
    position: number;
    progress: number;
    sequence: number;
  };
  /** The pose of the non-blend threads and the transition, per node. */
  readonly currentRotation: Float32Array;
  readonly currentTranslation: Float32Array;
  /** The nodes of the sequences the thread has left during the transition (`transitionData.oldRotationNodes`). */
  readonly oldRotation: Uint8Array;
  readonly oldTranslation: Uint8Array;
  /** The frozen reference pose of the transition (`mNodeReferenceRotations`). */
  readonly referenceRotation: Float32Array;
  readonly referenceTranslation: Float32Array;
  /** The shape's shared animation data. */
  readonly rig: RigData;
  /** The pose after the blend threads: the result, local to each node's parent. */
  readonly rotation: Float32Array;
  readonly scratch: Float32Array;
  /** The nodes the transition interpolates: those of the old sequences and of the new one (`mTransitionRotationNodes`). */
  readonly transitionRotation: Uint8Array;
  readonly transitionTranslation: Uint8Array;
  readonly translation: Float32Array;
};

/** Builds the pose state of one shape instance over its shape's shared data (the action path: at a view's creation). */
// spec: docs/specs/game/engine/animation.md#per-instance-pose-state
export const createPoseState = (rig: RigData): PoseState => {
  const count = rig.nodeCount;

  return {
    blends: [],
    body: { inTransition: false, position: 0, progress: 1, sequence: -1 },
    currentRotation: new Float32Array(count * 4),
    currentTranslation: new Float32Array(count * 3),
    oldRotation: new Uint8Array(count),
    oldTranslation: new Uint8Array(count),
    referenceRotation: new Float32Array(count * 4),
    referenceTranslation: new Float32Array(count * 3),
    rig,
    rotation: new Float32Array(count * 4),
    scratch: new Float32Array(4),
    transitionRotation: new Uint8Array(count),
    transitionTranslation: new Uint8Array(count),
    translation: new Float32Array(count * 3)
  };
};

/** Marks the nodes `tracks` animates in `mask`. */
const mark = (mask: Uint8Array, tracks: TrackSet) => {
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` over a typed array makes an iterator object (T-329)
  for (let at = 0; at < tracks.nodes.length; at += 1) {
    mask[tracks.nodes[at] ?? 0] = 1;
  }
};

/** Sets the non-blend pose: the defaults, then the action thread's keys, then the transition's lerp. */
const evaluateBody = (pose: PoseState) => {
  const { body, currentRotation, currentTranslation, rig } = pose;
  const count = rig.nodeCount;

  currentRotation.set(rig.restRotation);
  currentTranslation.set(rig.restTranslation);

  const sequence = rig.sequences[body.sequence];

  if (sequence === undefined) {
    return;
  }

  setClipTime(sequence, body);

  for (let i = 0; i < sequence.rotations.nodes.length; i++) {
    sampleInto(
      sequence.rotations.times[i] ?? EMPTY,
      sequence.rotations.values[i] ?? EMPTY,
      4,
      currentRotation,
      (sequence.rotations.nodes[i] ?? 0) * 4
    );
  }

  for (let i = 0; i < sequence.translations.nodes.length; i++) {
    sampleInto(
      sequence.translations.times[i] ?? EMPTY,
      sequence.translations.values[i] ?? EMPTY,
      3,
      currentTranslation,
      (sequence.translations.nodes[i] ?? 0) * 3
    );
  }

  if (!body.inTransition) {
    return;
  }

  for (let node = 0; node < count; node++) {
    if (pose.transitionRotation[node] === 1) {
      kCell[0] = body.progress;
      nlerpCell(
        pose.referenceRotation,
        node * 4,
        currentRotation,
        node * 4,
        currentRotation,
        node * 4
      );
    }

    if (pose.transitionTranslation[node] === 1) {
      for (let axis = 0; axis < 3; axis++) {
        const from = pose.referenceTranslation[node * 3 + axis] ?? 0;
        const to = currentTranslation[node * 3 + axis] ?? 0;

        currentTranslation[node * 3 + axis] =
          from + body.progress * (to - from);
      }
    }
  }
};

/** Applies one blend thread onto the pose's `rotation` and `translation`, in each node's own frame (`handleBlendSequence`). */
const applyBlend = (pose: PoseState, thread: BlendThread) => {
  const sequence = pose.rig.sequences[thread.sequence];

  if (sequence === undefined) {
    return;
  }

  const { rotation, scratch, translation } = pose;

  setThreadClipTime(sequence, thread);
  const { rotations, translations } = sequence;
  // A node animated in both channel sets takes its rotation and translation delta together: `mat` holds both, and the node
  // is multiplied once. The two lists are walked in ascending node order.
  let r = 0;
  let t = 0;

  while (r < rotations.nodes.length || t < translations.nodes.length) {
    const rotationNode = rotations.nodes[r] ?? Number.POSITIVE_INFINITY;
    const translationNode = translations.nodes[t] ?? Number.POSITIVE_INFINITY;
    const node = Math.min(rotationNode, translationNode);
    const hasRotation = rotationNode === node;
    const hasTranslation = translationNode === node;
    const at = node * 4;
    const qx = rotation[at] ?? 0;
    const qy = rotation[at + 1] ?? 0;
    const qz = rotation[at + 2] ?? 0;
    const qw = rotation[at + 3] ?? 1;

    if (hasTranslation) {
      sampleInto(
        translations.times[t] ?? EMPTY,
        translations.values[t] ?? EMPTY,
        3,
        scratch,
        0
      );

      // node * [R_b | p_b]: the delta's translation is turned by the node's rotation before the node's own.
      const px = scratch[0] ?? 0;
      const py = scratch[1] ?? 0;
      const pz = scratch[2] ?? 0;
      const tx = 2 * (qy * pz - qz * py);
      const ty = 2 * (qz * px - qx * pz);
      const tz = 2 * (qx * py - qy * px);

      translation[node * 3] =
        (translation[node * 3] ?? 0) + px + qw * tx + (qy * tz - qz * ty);
      translation[node * 3 + 1] =
        (translation[node * 3 + 1] ?? 0) + py + qw * ty + (qz * tx - qx * tz);
      translation[node * 3 + 2] =
        (translation[node * 3 + 2] ?? 0) + pz + qw * tz + (qx * ty - qy * tx);
    }

    if (hasRotation) {
      sampleInto(
        rotations.times[r] ?? EMPTY,
        rotations.values[r] ?? EMPTY,
        4,
        scratch,
        0
      );

      const bx = scratch[0] ?? 0;
      const by = scratch[1] ?? 0;
      const bz = scratch[2] ?? 0;
      const bw = scratch[3] ?? 1;

      // q = q * q_b (Hamilton product).
      rotation[at] = qw * bx + qx * bw + qy * bz - qz * by;
      rotation[at + 1] = qw * by - qx * bz + qy * bw + qz * bx;
      rotation[at + 2] = qw * bz + qx * by - qy * bx + qz * bw;
      rotation[at + 3] = qw * bw - qx * bx - qy * by - qz * bz;
      r++;
    }

    if (hasTranslation) {
      t++;
    }
  }
};

/** Clears the transition (`clearTransition`): no node interpolates, the thread plays its sequence alone. */
const clearTransition = (pose: PoseState) => {
  pose.body.inTransition = false;
  pose.body.progress = 1;
  pose.transitionRotation.fill(0);
  pose.transitionTranslation.fill(0);
  pose.oldRotation.fill(0);
  pose.oldTranslation.fill(0);
};

/**
 * Puts the action thread on `sequence` at the position in `cells[at]` with no transition (`TSShapeInstance::setSequence`):
 * the dev pose, a thread that plays alone, or the first sequence a bot is seen on. The position is read from a cell: a
 * double passed to a call that is not inlined is boxed (T-329).
 */
// spec: docs/specs/game/engine/animation.md#mechanics
export const setBodySequence = (
  pose: PoseState,
  sequence: number,
  cells: Float64Array,
  at: number
) => {
  clearTransition(pose);
  pose.body.sequence = sequence;
  pose.body.position = cells[at] ?? 0;
};

/**
 * Moves the action thread within its sequence and its transition: `cells[BODY_POSITION]` is 0 to 1 of the sequence and
 * `cells[BODY_PROGRESS]` the transition's. `running` says the sim's transition has not ended (`TSThread::advancePos`,
 * `clearTransition`); a progress past 1 only holds the new pose, so a frame that looks a little ahead cannot end the
 * transition early.
 */
// spec: docs/specs/game/engine/animation.md#mechanics
export const setBodyStateCells = (
  pose: PoseState,
  cells: Float64Array,
  running: boolean
) => {
  pose.body.position = cells[BODY_POSITION] ?? 0;

  if (!running) {
    clearTransition(pose);
  } else if (pose.body.inTransition) {
    const progress = cells[BODY_PROGRESS] ?? 0;

    pose.body.progress = (progress < 0 ? 0 : progress > 1 ? 1 : progress) + 0;
  }
};

/**
 * Starts a transition to `sequence` at the position in `cells[at]` (`TSShapeInstance::transitionToSequence`, binary
 * `bin:0x650bb0`): the pose the thread shows now, with its running transition, is frozen as the reference of every node of
 * the old and the new sequences, and the nodes of the sequence just left join those of an earlier transition still running.
 */
// spec: docs/specs/game/engine/animation.md#mechanics
export const transitionBodySequence = (
  pose: PoseState,
  sequence: number,
  cells: Float64Array,
  at: number
) => {
  evaluateBody(pose);

  const { body, rig } = pose;
  const count = rig.nodeCount;
  const left = rig.sequences[body.sequence];
  const entered = rig.sequences[sequence];

  if (!body.inTransition) {
    pose.oldRotation.fill(0);
    pose.oldTranslation.fill(0);
  }

  if (left !== undefined) {
    mark(pose.oldRotation, left.rotations);
    mark(pose.oldTranslation, left.translations);
  }

  for (let node = 0; node < count; node++) {
    pose.transitionRotation[node] =
      pose.oldRotation[node] === 1 ||
      (entered?.rotations.nodes.includes(node) ?? false)
        ? 1
        : 0;
    pose.transitionTranslation[node] =
      pose.oldTranslation[node] === 1 ||
      (entered?.translations.nodes.includes(node) ?? false)
        ? 1
        : 0;

    if (pose.transitionRotation[node] === 1) {
      for (let i = 0; i < 4; i++) {
        pose.referenceRotation[node * 4 + i] =
          pose.currentRotation[node * 4 + i] ?? 0;
      }
    }

    if (pose.transitionTranslation[node] === 1) {
      for (let i = 0; i < 3; i++) {
        pose.referenceTranslation[node * 3 + i] =
          pose.currentTranslation[node * 3 + i] ?? 0;
      }
    }
  }

  body.sequence = sequence;
  body.position = cells[at] ?? 0;
  body.progress = 0;
  body.inTransition = true;
};

/** Sets the blend threads, in the order they apply (the thread list after the engine's sort). */
// spec: docs/specs/game/engine/animation.md#mechanics
export const setBlendThreads = (
  pose: PoseState,
  threads: readonly BlendThread[]
) => {
  pose.blends = threads;
};

/** Samples the pose: the action thread with its transition, then the blend threads; the result is in `rotation` and `translation`. */
// spec: docs/specs/game/engine/animation.md#mechanics
export const samplePose = (pose: PoseState) => {
  evaluateBody(pose);

  const { currentRotation, currentTranslation, rotation, translation } = pose;
  const count = pose.rig.nodeCount;

  for (let node = 0; node < count; node++) {
    for (let i = 0; i < 4; i++) {
      rotation[node * 4 + i] = currentRotation[node * 4 + i] ?? 0;
    }

    for (let i = 0; i < 3; i++) {
      translation[node * 3 + i] = currentTranslation[node * 3 + i] ?? 0;
    }
  }

  // Indexed, not `for...of`: its iterator is an object per frame (T-329).
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
  for (let index = 0; index < pose.blends.length; index += 1) {
    const thread = pose.blends[index];

    if (thread !== undefined) {
      applyBlend(pose, thread);
    }
  }
};
