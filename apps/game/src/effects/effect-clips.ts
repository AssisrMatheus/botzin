// Plays an effect shape's clips without `AnimationMixer` (T-328). The mixer's `update` allocates every call (its bindings
// and interpolants store results in object fields, boxed by the browser: 44 to 54 B per frame for the projectile clips and
// 11 to 13 for the shockwave in `work/t-328/gate-a.out`). `render-kit/animation/clip-sampler.ts` plays the linear tracks over typed
// arrays; the converted effect clips also carry step (discrete) `scale` tracks on the visual mesh, which the sampler
// refuses. This wrapper keeps those few tracks and applies them itself:
//
// - a step track whose keys all equal the node's scale when the clip is added changes nothing (the projectile's, constant 1),
//   so it is dropped;
// - any other step `scale` track is applied after the sampler: the shockwave and sphere meshes go to scale 0 at the clip's last
//   key (`DiscreteInterpolant`: the key at or before the time, the first key before the clip, the last from its end).
//
// T-328.

import {
  AnimationClip,
  InterpolateDiscrete,
  type Object3D,
  PropertyBinding
} from 'three/webgpu';

import { createClipPlayer } from '../render-kit/animation/clip-sampler.ts';

/** What {@link createEffectClips} makes. */
export type EffectClips = {
  /** Registers `clip`; returns its index, or -1 when a track is neither a linear track the sampler plays nor a step `scale` track. */
  readonly add: (clip: AnimationClip) => number;
  /**
   * Poses the shape for clip `index` at `cell[0]` seconds: a looping clip wraps its time, a clip played once holds its first
   * and last key (`LoopOnce` with `clampWhenFinished`). The time is a typed cell so no double is boxed for the call.
   */
  readonly apply: (index: number, cell: Float64Array, loop: boolean) => void;
};

/** One registered clip: its linear tracks live in the player at `index`. */
type Entry = {
  readonly duration: number;
  readonly index: number;
  readonly steps: StepTrack[];
};

/** A step `scale` track of one node. */
type StepTrack = {
  readonly object: Object3D;
  readonly times: Float32Array;
  readonly values: Float32Array;
};

/** The step track of `track` on a node of `root`, or `undefined` when it is not a step `scale` track of a node that exists. */
const stepOf = (root: Object3D, track: AnimationClip['tracks'][number]) => {
  const parsed = PropertyBinding.parseTrackName(track.name);
  const found: unknown = PropertyBinding.findNode(root, parsed.nodeName);

  if (
    track.getInterpolation() !== InterpolateDiscrete ||
    parsed.propertyName !== 'scale' ||
    track.getValueSize() !== 3 ||
    track.times.length === 0 ||
    !(typeof found === 'object' && found !== null && 'scale' in found)
  ) {
    return undefined;
  }

  return {
    object: found as Object3D,
    times: Float32Array.from(track.times),
    values: Float32Array.from(track.values)
  };
};

/** Whether every key of `step` is the node's scale now. */
const isRest = (step: StepTrack) => {
  const { x, y, z } = step.object.scale;

  for (let at = 0; at < step.times.length; at += 1) {
    if (
      step.values[at * 3] !== x ||
      step.values[at * 3 + 1] !== y ||
      step.values[at * 3 + 2] !== z
    ) {
      return false;
    }
  }

  return true;
};

/** Makes the clip player of the shape `root`: the sampler for the linear tracks, the step `scale` tracks on the side. */
export const createEffectClips = (root: Object3D): EffectClips => {
  const player = createClipPlayer(root);
  const entries: Entry[] = [];

  return {
    /** Registers a clip (see `EffectClips.add`). */
    add: (clip) => {
      const linear: AnimationClip['tracks'] = [];
      const steps: StepTrack[] = [];

      for (const track of clip.tracks) {
        const step = stepOf(root, track);

        if (step === undefined) {
          linear.push(track);
        } else if (!isRest(step)) {
          steps.push(step);
        }
      }

      const index = player.add(
        new AnimationClip(clip.name, clip.duration, linear)
      );

      if (index < 0) {
        return -1;
      }

      entries.push({ duration: clip.duration, index, steps });

      return entries.length - 1;
    },
    /** Poses the shape (see `EffectClips.apply`). */
    apply: (index, cell, loop) => {
      const entry = entries[index];

      if (entry === undefined) {
        return;
      }

      player.apply(entry.index, cell, loop);

      const elapsed = cell[0] ?? 0;
      const time =
        loop && entry.duration > 0
          ? elapsed - entry.duration * Math.floor(elapsed / entry.duration)
          : elapsed;

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
      for (let at = 0; at < entry.steps.length; at += 1) {
        const step = entry.steps[at];

        if (step === undefined) {
          continue;
        }

        // The key at or before `time`; the first key before the clip starts.
        let key = 0;

        while (
          key + 1 < step.times.length &&
          (step.times[key + 1] ?? 0) <= time
        ) {
          key += 1;
        }
        step.object.scale.set(
          step.values[key * 3] ?? 1,
          step.values[key * 3 + 1] ?? 1,
          step.values[key * 3 + 2] ?? 1
        );
      }
    }
  };
};
