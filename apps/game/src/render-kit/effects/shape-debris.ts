// spec: docs/research/death-effects.md#the-explosions
import { Box3, Group, Mesh, type Object3D, Vector3 } from 'three/webgpu';

import type { DebrisHooks, Visible } from './debris.ts';
import type { DebrisBlock, Vector } from './effect-blocks.ts';
import type { EffectShape } from './effect-shapes.ts';
import type { Random } from './random.ts';

import { createActorFade } from '../shapes/node-materials.ts';
import { markFogOrigin } from '../stack/world-fog-shapes.ts';
import { createDebris } from './debris.ts';
import { setTorqueBasis } from './effect-shapes.ts';

/** PlayerG2DebrisDefault, script:base/server/player.cs:809-828. Its shape comes from the body's PlayerData. */
export const PLAYER_DEBRIS: DebrisBlock['data'] = {
  baseRadius: 0.2,
  bounceVariance: 1,
  elasticity: 0.6,
  emitters: [],
  explodeOnMaxBounce: false,
  explosion: '',
  fade: true,
  friction: 0.5,
  gravModifier: 1,
  ignoreWater: true,
  lifetime: 60,
  lifetimeVariance: 5,
  maxSpinSpeed: 700,
  minSpinSpeed: 0,
  numBounces: 3,
  shapeFile: '',
  snapOnMaxBounce: true,
  staticOnMaxBounce: true,
  terminalVelocity: 30,
  useRadiusMass: false,
  velocity: 6,
  velocityVariance: 2
};

/** Maps a debris body's row-major Torque orientation and position into its scene holder without allocating per frame. */
export const createDebrisPlacement = () => {
  const x: Vector = [0, 0, 0],
    y: Vector = [0, 0, 0],
    z: Vector = [0, 0, 0];
  const unit: Vector = [1, 1, 1];
  return (holder: Object3D, body: Visible) => {
    for (let axis = 0; axis < 3; axis += 1) {
      x[axis] = body.orientation[3 * axis] ?? 0;
      y[axis] = body.orientation[3 * axis + 1] ?? 0;
      z[axis] = body.orientation[3 * axis + 2] ?? 0;
    }
    setTorqueBasis(holder.matrix, x, y, z, unit, body.position);
    holder.matrixWorldNeedsUpdate = true;
  };
};

/** Split one copy of subshape zero into its visual objects (bin:0x4cf040, TSPartInstance::breakShape). */
const splitParts = (shape: EffectShape, parent: Group) => {
  const instance = shape.create({ ownMaterials: false });
  const objects: Mesh[] = [];
  instance.model.traverse((object) => {
    if (object instanceof Mesh) objects.push(object as Mesh);
  });
  const parts = objects.map((mesh) => {
    const holder = new Group();
    // Keep the authored node transform and converter axis correction when the part leaves the model.
    holder.attach(mesh);
    const size = new Box3().setFromObject(mesh, true).getSize(new Vector3());
    holder.matrixAutoUpdate = false;
    holder.visible = false;
    markFogOrigin(holder);
    parent.add(holder);
    return { fade: createActorFade(), holder, radius: size.length() * 0.25 };
  });
  return { dispose: instance.dispose, parts };
};

/** Drives only the separate body parts emitted by ShapeBase::blowUp. Overlapping deaths reuse an expired set or acquire another. */
export const createShapeDebris = (
  templates: ReadonlyMap<string, EffectShape>,
  parent: Group,
  hooks: DebrisHooks,
  random: Random,
  randomDirection: (
    axis: Vector,
    thetaMin: number,
    thetaMax: number,
    phiMin: number,
    phiMax: number,
    out: Vector
  ) => void
) => {
  const place = createDebrisPlacement();
  const direction: Vector = [0, 0, 0],
    up: Vector = [0, 0, 1];
  /** One death, with independent bounce and spin for every original mesh. */
  const makeSet = (shape: EffectShape) => {
    const { dispose, parts } = splitParts(shape, parent);
    const rule = createDebris({
      block: PLAYER_DEBRIS,
      capacity: parts.length,
      hooks,
      random
    });
    /** Places a live part and fades its material over its last second. */
    const show = (body: Visible) => {
      const part = parts[body.index];
      if (!part) return;
      place(part.holder, body);
      part.holder.visible = true;
      if (body.life < 1) part.fade.update(part.holder, body.life);
    };
    return { dispose, parts, rule, shape, show };
  };
  const sets: ReturnType<typeof makeSet>[] = [];
  return {
    /** Advances each part using Debris::advanceTime. */
    advance(ms: number) {
      for (const set of sets) set.rule.advance(ms);
    },
    /** Releases the instances, their render objects and private materials at restart (T-504). */
    clear() {
      for (const set of sets) {
        for (const part of set.parts) {
          part.fade.dispose();
          part.holder.traverse((node) => {
            if ('isMesh' in node) {
              node.dispatchEvent({ type: 'dispose' } as never);
            }
          });
          part.holder.removeFromParent();
        }
        set.dispose();
      }
      sets.length = 0;
    },
    /** A direction inside the 0–50 degree cone per part, from the destroyed body's box centre (bin:0x4cf040). */
    launch: (url: string, position: Vector, yaw: number) => {
      const shape = templates.get(url);
      if (!shape) return;
      let set = sets.find(
        (candidate) => candidate.shape === shape && candidate.rule.live() === 0
      );
      if (!set) {
        set = makeSet(shape);
        sets.push(set);
      }
      for (const part of set.parts) {
        // T-552: a reused part draws itself again; its fade twin waits, hidden, for the part's last second.
        part.fade.end();
        randomDirection(up, 0, 50, 0, 360, direction);
        set.rule.launch(position, direction, part.radius, yaw);
      }
    },
    /** Current body count for the effects diagnostics. */
    live: () => sets.reduce((total, set) => total + set.rule.live(), 0),
    /** The parts currently drawn, for the same debug counter as projectile debris. */
    meshes: () =>
      sets.reduce(
        (total, set) =>
          total + set.parts.filter((part) => part.holder.visible).length,
        0
      ),
    /** Captures the world transforms at the client tick for the final bounce. */
    processTick: () => {
      for (const set of sets) set.rule.processTick();
    },
    /** Places visible parts from the updated debris pools. */
    render(enabled: boolean) {
      for (const set of sets) {
        for (const part of set.parts) part.holder.visible = false;
        if (enabled) set.rule.visit(set.show);
      }
    }
  };
};
