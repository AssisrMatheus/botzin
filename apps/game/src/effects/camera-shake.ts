// The camera shake of an explosion (T-150). Stock Torque `vendor/tge14/$HWNDPARENT/engine/game/fx/cameraFXMgr.cc`
// (`CameraShake::update` `:54`, `fadeAmplitude` `:78`, `init` `:92`, `CameraFXManager::update` `:134`) and the start in
// `Explosion::onAdd` (`explosion.cc:685-731`, read for how each field is used, no code copied; `HYPOTHESIS` that the
// binary's bodies equal stock, its `shakeCamera` field strings exist):
//
// - an explosion shakes the camera when its control object is within `camShakeRadius`; the amplitude is
//   `camShakeAmp * falloff` with `falloff = 1 / (1 + 10 * distance / radius)^2`, and it then fades with
//   `1 / (1 + elapsed / duration * camShakeFalloff)^2` until `camShakeDuration`;
// - each axis is `amp * sin(2 pi (offset + elapsed) * freq)`, the offsets being 0 and two draws; the transform is the
//   translation of that offset and the rotation `EulerF(offset * 10 degrees)`; several shakes multiply;
// - `Player::interpolateTick` (`player.cc:1176`) applies the product to the control object's render transform only
//   while `connection->isFirstPerson()` (`mCameraPos == 0`), so a third-person camera does not shake.
// The shell asks `transform` for the matrix and applies it to the camera in its own frame. Presentation only.
import type { Vector } from './explosion-director.ts';
import type { Random } from './random.ts';

/** The most shakes alive at once (a port-only pool rule; the engine's list is unbounded). */
const CAPACITY = 8;

/** The camera effect: a translation and Euler angles (radians), in the control object's own axes (x right, y forward, z up). */
export type Effect = { angles: Vector; translation: Vector };

/** A shake's datablock fields (`ExplosionData::camShake*`). */
export type ShakeBlock = {
  readonly amp: readonly number[];
  readonly duration: number;
  readonly falloff: number;
  readonly freq: readonly number[];
  readonly radius: number;
};

/** One live shake. */
type Shake = {
  active: boolean;
  amplitude: Vector;
  duration: number;
  elapsed: number;
  falloff: number;
  frequency: Vector;
  offset: Vector;
};

/** Creates the shake manager; `random` supplies the two time offsets (`gRandGen.randF()`). */
export const createCameraShake = (random: Random) => {
  const shakes: Shake[] = Array.from({ length: CAPACITY }, () => ({
    active: false,
    amplitude: [0, 0, 0],
    duration: 1,
    elapsed: 0,
    falloff: 10,
    frequency: [0, 0, 0],
    offset: [0, 0, 0]
  }));
  const current: Effect = { angles: [0, 0, 0], translation: [0, 0, 0] };

  /**
   * `Explosion::onAdd`'s start: a shake for an explosion `distance` from the control object, or none beyond the radius.
   * Returns whether one started (a full pool drops the oldest, a port-only rule).
   */
  const start = (block: ShakeBlock, distance: number) => {
    if (distance >= block.radius) {
      return false;
    }

    // The first free shake, else the one that has run longest (the first of equals).
    let free: Shake | undefined;
    let oldest: Shake | undefined;

    for (
      let candidateAt = 0, candidateCount = shakes.length;
      candidateAt < candidateCount;
      candidateAt += 1
    ) {
      const candidate = shakes[candidateAt];

      if (candidate === undefined) {
        continue;
      }

      if (!candidate.active) {
        free = candidate;
        break;
      }
      if (oldest === undefined || candidate.elapsed > oldest.elapsed) {
        oldest = candidate;
      }
    }

    const shake = free ?? oldest;

    if (shake === undefined) {
      return false;
    }

    const ratio = distance / block.radius;
    const fall = 1 + ratio * 10;
    const falloff = 1 / (fall * fall);

    shake.active = true;
    shake.duration = block.duration;
    shake.elapsed = 0;
    shake.falloff = block.falloff;
    for (let axis = 0; axis < 3; axis += 1) {
      shake.frequency[axis] = block.freq[axis] ?? 0;
      shake.amplitude[axis] = (block.amp[axis] ?? 0) * falloff;
    }
    shake.offset[0] = 0;
    shake.offset[1] = random.randF();
    shake.offset[2] = random.randF();

    return true;
  };

  /**
   * `CameraFXManager::update(dt)`: ages every shake and returns the combined effect. The product of the stock matrices is
   * approximated by the sum of the translations and of the angles (`HYPOTHESIS`: each is below 1 m and 0.2 rad, where the
   * product's cross terms are second order).
   */
  const update = (ms: number) => {
    // WHY: the caller passes whole milliseconds; the division is here so no derived double crosses the call (T-328).
    const seconds = ms / 1000;

    current.translation[0] =
      current.translation[1] =
      current.translation[2] =
        0;
    current.angles[0] = current.angles[1] = current.angles[2] = 0;

    for (
      let shakeAt = 0, shakeCount = shakes.length;
      shakeAt < shakeCount;
      shakeAt += 1
    ) {
      const shake = shakes[shakeAt];

      if (shake === undefined) {
        continue;
      }

      if (!shake.active) {
        continue;
      }

      shake.elapsed += seconds;

      const done = Math.min(1, shake.elapsed / shake.duration);
      const fade = 1 / (1 + done * shake.falloff) ** 2;

      for (let axis = 0; axis < 3; axis += 1) {
        const offset =
          (shake.amplitude[axis] ?? 0) *
          fade *
          Math.sin(
            2 *
              Math.PI *
              ((shake.offset[axis] ?? 0) + shake.elapsed) *
              (shake.frequency[axis] ?? 0)
          );

        current.translation[axis] = (current.translation[axis] ?? 0) + offset;
        current.angles[axis] =
          (current.angles[axis] ?? 0) + (offset * 10 * Math.PI) / 180;
      }

      if (shake.elapsed >= shake.duration) {
        shake.active = false;
      }
    }

    return current;
  };

  /** Ends every shake (the engine clears them when the control object is dead, `player.cc:1217`, and on a restart). */
  const clear = () => {
    for (
      let shakeAt = 0, shakeCount = shakes.length;
      shakeAt < shakeCount;
      shakeAt += 1
    ) {
      const shake = shakes[shakeAt];

      if (shake === undefined) {
        continue;
      }

      shake.active = false;
    }
    current.translation.fill(0);
    current.angles.fill(0);
  };

  /** How many shakes are running. */
  const live = () => shakes.filter((shake) => shake.active).length;

  return { clear, live, start, update };
};
