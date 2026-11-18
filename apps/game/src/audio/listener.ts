// Where the listener stands and faces, and whether a 3D sound is heard at all. Pure functions over snapshot data.
import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { toScene } from '../render-kit/interpolation.ts';

/** The listener in scene coordinates: a position and the direction it faces. */
export type Listener = {
  readonly forward: readonly [number, number, number];
  readonly position: readonly [number, number, number];
};

/** A listener at the origin facing scene -Z, where Torque's +Y points (yaw 0). */
export const ORIGIN_LISTENER = {
  forward: [0, 0, -1],
  position: [0, 0, 0]
} as const satisfies Listener;

/** The direction a holder faces after `rotation.y = yaw`: the model faces scene -Z at yaw 0 (`match-model.ts`). */
export const forwardOfYaw = (yaw: number) =>
  [-Math.sin(yaw), 0, -Math.cos(yaw)] as const;

/**
 * The listener the snapshot implies. The original listens from the control object's camera; the snapshot names only
 * the entity the camera follows (`camera.follow`), so the listener stands on it (`HYPOTHESIS`: the camera orbits within
 * a few units of it, `cameraMinDist` 2 to `cameraMaxDist` 18 for the SingleCannon projectile). A bot also sets the
 * facing; a projectile keeps the previous one. With no followed entity in the snapshot the previous listener stands.
 */
export const listenerOf = (snapshot: RenderSnapshot, previous: Listener) => {
  const followed = snapshot.entities.find(
    (entity) => entity.id === snapshot.camera.follow
  );

  if (followed === undefined) {
    return previous;
  }

  return {
    forward:
      followed.kind === 'bot'
        ? forwardOfYaw(followed.curr.yaw)
        : previous.forward,
    position: toScene(followed.curr.position)
  } satisfies Listener;
};

/** A listener whose arrays are rewritten in place each tick (T-331), so the match makes none. */
export type MovableListener = {
  forward: [number, number, number];
  position: [number, number, number];
};

/** A new movable listener at the origin facing scene -Z. */
export const createListener = (): MovableListener => ({
  forward: [0, 0, -1],
  position: [0, 0, 0]
});

/**
 * {@link listenerOf} written into `listener` instead of returned: the same rule (stand on the followed entity, face as a
 * bot does, keep the facing for a projectile, keep everything when nothing is followed), with no tuple made.
 */
export const moveListener = (
  snapshot: RenderSnapshot,
  listener: MovableListener
) => {
  const { follow } = snapshot.camera;

  // Indexed: a `for of` makes an iterator per call in the lower tiers (T-331).
  for (let at = 0, count = snapshot.entities.length; at < count; at += 1) {
    const entity = snapshot.entities[at];

    if (entity?.id !== follow) {
      continue;
    }

    if (entity.kind === 'bot') {
      listener.forward[0] = -Math.sin(entity.curr.yaw);
      listener.forward[1] = 0;
      listener.forward[2] = -Math.cos(entity.curr.yaw);
    }

    // `toScene`: Torque `(x, y, z)` is scene `(x, z, -y)`.
    listener.position[0] = entity.curr.position[0];
    listener.position[1] = entity.curr.position[2];
    listener.position[2] = -entity.curr.position[1];

    return;
  }
};

/** The distance between a Torque position and a scene listener (`toScene` inline, no tuple). */
export const distanceTo = (listener: Listener, position: Vec3) => {
  const x = position[0] - listener.position[0];
  const y = position[2] - listener.position[1];
  const z = -position[1] - listener.position[2];

  return Math.sqrt(x * x + y * y + z * z);
};

/**
 * {@link isBeyondMax} of {@link distanceTo}, as one boolean: no distance is returned, so none is made a heap number.
 */
export const isBeyondMaxAt = (
  listener: Listener,
  position: Vec3,
  maxDistance: number
) => {
  const x = position[0] - listener.position[0];
  const y = position[2] - listener.position[1];
  const z = -position[1] - listener.position[2];

  return Math.sqrt(x * x + y * y + z * z) >= maxDistance;
};

/**
 * Whether a 3D source is inaudible: at or beyond `maxDistance` its gain is 0 (`alxUpdateMaxDistance`,
 * `tge:audio/audio.cc:2020-2043`, run because the game sets `$pref::Audio::forceMaxDistanceUpdate = 1`,
 * `script:base/client/defaults.cs:49`). Inside it the attenuation is OpenAL's inverse-distance model with the
 * source's `referenceDistance` and rolloff 1 (`alDistanceModel(AL_INVERSE_DISTANCE)`, `audio.cc:2429`), which the
 * PannerNode's `inverse` model reproduces (`HYPOTHESIS`: with the distance clamped at the reference distance).
 */
export const isBeyondMax = (distance: number, maxDistance: number) =>
  distance >= maxDistance;
