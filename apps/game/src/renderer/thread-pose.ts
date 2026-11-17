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

/** Creates the composer of one shape instance. */
export const createComposer = (rig: RigData) => {
  const count = rig.nodeCount;
  /** The pose of the non-blend threads and the transition, per node. */
  const currentRotation = new Float32Array(count * 4);
  const currentTranslation = new Float32Array(count * 3);
  /** The frozen reference pose of the transition (`mNodeReferenceRotations`). */
  const referenceRotation = new Float32Array(count * 4);
  const referenceTranslation = new Float32Array(count * 3);
  /** The nodes the transition interpolates: those of the old sequences and of the new one (`mTransitionRotationNodes`). */
  const transitionRotation = new Uint8Array(count);
  const transitionTranslation = new Uint8Array(count);
  /** The nodes of the sequences the thread has left during the transition (`transitionData.oldRotationNodes`). */
  const oldRotation = new Uint8Array(count);
  const oldTranslation = new Uint8Array(count);
  /** The pose after the blend threads: the composer's result, local to each node's parent. */
  const rotation = new Float32Array(count * 4);
  const translation = new Float32Array(count * 3);
  const scratch = new Float32Array(4);

  /** The action thread: the one non-blend thread of a bot. */
  const body = {
    inTransition: false,
    position: 0,
    progress: 1,
    sequence: -1
  };
  /** The blend threads in the order they apply. */
  let blends: readonly BlendThread[] = [];

  /** Marks the nodes `tracks` animates in `mask`. */
  const mark = (mask: Uint8Array, tracks: TrackSet) => {
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` over a typed array makes an iterator object (T-329)
    for (let at = 0; at < tracks.nodes.length; at += 1) {
      mask[tracks.nodes[at] ?? 0] = 1;
    }
  };

  /** Sets the non-blend pose: the defaults, then the action thread's keys, then the transition's lerp. */
  const evaluateBody = () => {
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
      if (transitionRotation[node] === 1) {
        kCell[0] = body.progress;
        nlerpCell(
          referenceRotation,
          node * 4,
          currentRotation,
          node * 4,
          currentRotation,
          node * 4
        );
      }

      if (transitionTranslation[node] === 1) {
        for (let axis = 0; axis < 3; axis++) {
          const from = referenceTranslation[node * 3 + axis] ?? 0;
          const to = currentTranslation[node * 3 + axis] ?? 0;

          currentTranslation[node * 3 + axis] =
            from + body.progress * (to - from);
        }
      }
    }
  };

  /** Applies one blend thread onto `rotation` and `translation`, in each node's own frame (`handleBlendSequence`). */
  const applyBlend = (thread: BlendThread) => {
    const sequence = rig.sequences[thread.sequence];

    if (sequence === undefined) {
      return;
    }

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
  const clearTransition = () => {
    body.inTransition = false;
    body.progress = 1;
    transitionRotation.fill(0);
    transitionTranslation.fill(0);
    oldRotation.fill(0);
    oldTranslation.fill(0);
  };

  /**
   * Puts the action thread on `sequence` at `position` with no transition (`TSShapeInstance::setSequence`): the dev pose, a
   * thread that plays alone, or the first sequence a bot is seen on.
   */
  const setBody = (sequence: number, position: number) => {
    positionCell[0] = position;
    setBodyAt(sequence, positionCell, 0);
  };

  /** The position cell of {@link setBody} and {@link transitionBody}. */
  const positionCell = new Float64Array(1);

  /**
   * {@link setBody} with the position in `cells[at]`: a position read from a pooled entity record is an unboxed double, and
   * passing it to a call that is not inlined boxes it (T-329).
   */
  const setBodyAt = (sequence: number, cells: Float64Array, at: number) => {
    clearTransition();
    body.sequence = sequence;
    body.position = cells[at] ?? 0;
  };

  /**
   * Moves the action thread within its sequence and its transition: `position` is 0 to 1 of the sequence and `progress`
   * the transition's. `running` says the sim's transition has not ended (`TSThread::advancePos`, `clearTransition`); a
   * progress past 1 only holds the new pose, so a frame that looks a little ahead cannot end the transition early.
   */
  const setBodyState = (
    position: number,
    progress: number,
    running: boolean
  ) => {
    stateCells[BODY_POSITION] = position;
    stateCells[BODY_PROGRESS] = progress;
    setBodyStateCells(stateCells, running);
  };

  /** The position and progress of {@link setBodyState}, passed on as a cell pair. */
  const stateCells = new Float64Array(2);

  /**
   * {@link setBodyState} with the position and the progress in `cells[BODY_POSITION]` and `cells[BODY_PROGRESS]`: the caller
   * computes them into a typed array, so no freshly computed number is passed boxed each frame (T-329).
   */
  const setBodyStateCells = (cells: Float64Array, running: boolean) => {
    body.position = cells[BODY_POSITION] ?? 0;

    if (!running) {
      clearTransition();
    } else if (body.inTransition) {
      const progress = cells[BODY_PROGRESS] ?? 0;

      body.progress = (progress < 0 ? 0 : progress > 1 ? 1 : progress) + 0;
    }
  };

  /**
   * Starts a transition to `sequence` at `position` (`TSShapeInstance::transitionToSequence`, binary `bin:0x650bb0`): the
   * pose the thread shows now, with its running transition, is frozen as the reference of every node of the old and the
   * new sequences, and the nodes of the sequence just left join those of an earlier transition still running.
   */
  const transitionBody = (sequence: number, position: number) => {
    positionCell[0] = position;
    transitionBodyAt(sequence, positionCell, 0);
  };

  /** {@link transitionBody} with the position in `cells[at]` (T-329). */
  const transitionBodyAt = (
    sequence: number,
    cells: Float64Array,
    at: number
  ) => {
    evaluateBody();

    const left = rig.sequences[body.sequence];
    const entered = rig.sequences[sequence];

    if (!body.inTransition) {
      oldRotation.fill(0);
      oldTranslation.fill(0);
    }

    if (left !== undefined) {
      mark(oldRotation, left.rotations);
      mark(oldTranslation, left.translations);
    }

    for (let node = 0; node < count; node++) {
      transitionRotation[node] =
        oldRotation[node] === 1 ||
        (entered?.rotations.nodes.includes(node) ?? false)
          ? 1
          : 0;
      transitionTranslation[node] =
        oldTranslation[node] === 1 ||
        (entered?.translations.nodes.includes(node) ?? false)
          ? 1
          : 0;

      if (transitionRotation[node] === 1) {
        for (let i = 0; i < 4; i++) {
          referenceRotation[node * 4 + i] = currentRotation[node * 4 + i] ?? 0;
        }
      }

      if (transitionTranslation[node] === 1) {
        for (let i = 0; i < 3; i++) {
          referenceTranslation[node * 3 + i] =
            currentTranslation[node * 3 + i] ?? 0;
        }
      }
    }

    body.sequence = sequence;
    body.position = cells[at] ?? 0;
    body.progress = 0;
    body.inTransition = true;
  };

  /** Sets the blend threads, in the order they apply (the thread list after the engine's sort). */
  const setBlends = (threads: readonly BlendThread[]) => {
    blends = threads;
  };

  /** Computes the pose: the result is in {@link rotation} and {@link translation}. */
  const compose = () => {
    evaluateBody();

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
    for (let index = 0; index < blends.length; index += 1) {
      const thread = blends[index];

      if (thread !== undefined) {
        applyBlend(thread);
      }
    }
  };

  return {
    body,
    compose,
    rotation,
    setBlends,
    setBody,
    setBodyAt,
    setBodyState,
    setBodyStateCells,
    transitionBody,
    transitionBodyAt,
    translation
  };
};

/** The composer of a shape instance. */
export type Composer = ReturnType<typeof createComposer>;
