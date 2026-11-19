import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { lerp } from '../../render-kit/interpolation.ts';

// spec: docs/specs/game/engine/effects.md#kits-and-triggers
/**
 * Where the explosion is drawn, written into `out`: the event's point (the box centre at the tick) moved to the entity's
 * position interpolated at the snapshot's alpha, keeping the centre's offset from the entity's own position
 * (INV-PLATFORM-007: a value read from the simulation is shown between its last two states at the frame's alpha). With no
 * such entity (it left the snapshot) the event's point is used as it is.
 */
export const blowUpPoint = (
  snapshot: Pick<RenderSnapshot, 'alpha' | 'entities'>,
  entityId: number,
  eventPosition: Vec3,
  out: [number, number, number]
) => {
  const entity = snapshot.entities.find(
    (candidate) => candidate.id === entityId
  );

  if (entity === undefined) {
    out[0] = eventPosition[0];
    out[1] = eventPosition[1];
    out[2] = eventPosition[2];

    return out;
  }

  for (let axis = 0; axis < 3; axis += 1) {
    const current = entity.curr.position[axis] ?? 0;

    out[axis] =
      lerp(entity.prev.position[axis] ?? current, current, snapshot.alpha) +
      ((eventPosition[axis] ?? 0) - current);
  }

  return out;
};
