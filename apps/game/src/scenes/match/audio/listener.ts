// Where the match's listener stands and faces: the scene's rule over the snapshot (audio.md, "Scene"). The binding of the
// pose to the context, and the distance test, are `render-kit/audio/listener.ts`.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import type { MovableListener } from '../../../render-kit/audio/listener.ts';

/**
 * Writes the listener the snapshot implies into `listener`: the original listens from the control object's camera; the
 * snapshot names only the entity the camera follows (`camera.follow`), so the listener stands on it (`HYPOTHESIS`: the
 * camera orbits within a few units of it, `cameraMinDist` 2 to `cameraMaxDist` 18 for the SingleCannon projectile). A
 * bot also sets the facing (the model faces scene -Z at yaw 0, `match-model.ts`); a projectile keeps the previous one.
 * With no followed entity in the snapshot the previous listener stands. The arrays are rewritten in place (T-331), so
 * the match makes none.
 */
// spec: docs/specs/game/engine/audio.md#scene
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
