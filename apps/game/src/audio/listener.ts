// Where the listener stands and faces, and whether a 3D sound is heard at all. Pure functions over snapshot data.
import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { toScene } from '../match/interpolation.ts';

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

/** The distance between a Torque position and a scene listener. */
export const distanceTo = (listener: Listener, position: Vec3) => {
  const [x, y, z] = toScene(position);

  return Math.hypot(
    x - listener.position[0],
    y - listener.position[1],
    z - listener.position[2]
  );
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
