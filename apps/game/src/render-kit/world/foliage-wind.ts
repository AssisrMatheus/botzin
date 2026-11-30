// Modern foliage sway: the map's foliage billboards and its tree statics lean and flutter with the gameplay wind, on the
// GPU and for the eye only. The original draws them still (`fxFoliageReplicator.cc` has no sway; `TSStatic` draws a
// shape's rest pose), so this is a Modern look, never Classic: under Classic the strength is 0 and every vertex stays
// where the original puts it. The wind is the one the HUD arrow and the clouds read (`snapshot.hud.windDirection` and
// `windSpeed`, through the pipeline's sky frame); nothing here feeds the simulation.
//
// One set of uniforms serves every swaying material: the eased wind direction on the scene's XZ plane, the eased
// strength, the clock and the lever values. A plant bends by the square of its height share, so its foot stays planted;
// a steady lean along the wind carries a flutter whose phase travels downwind and differs per plant.
import { defineLevers } from '@botzin/levers/schema';
import {
  dot,
  float,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  positionLocal,
  sin,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  Box3,
  Mesh,
  type Node,
  NodeMaterial,
  type Object3D,
  Vector2,
  Vector3
} from 'three/webgpu';

import { activeLook } from '../stack/modern-look.ts';

/** The highest gameplay wind speed: `updateWind` rolls `getRandom("1", "7")` (`base/server/game.cs:1497`). */
const MAX_WIND_SPEED = 7;

/** The `foliageWind` lever group: the Modern sway's look values (INV-LEVERS-001). */
// spec: docs/modern-rendering/time-of-day-weather.md#61-foliage-sway
export const foliageWindLevers = defineLevers(
  'foliageWind',
  {
    calm: {
      cite: 'Modern only: the sway strength with no wind (a light idle breeze), as a share of the strength at the top wind speed; look value',
      number: [0.15, 0, 1, 0.01]
    },
    ease: {
      cite: 'Modern only: seconds the sway takes to follow a change of the wind (a new `updateWind` roll), so the plants turn instead of snapping; look value',
      number: [2.5, 0, 10, 0.1]
    },
    flutter: {
      cite: 'Modern only: the oscillating part of the bend, as a share of the bend at full strength; look value',
      number: [0.45, 0, 2, 0.01]
    },
    frequency: {
      cite: 'Modern only: the flutter rate in radians per second at full strength (a calm wind sways at half); look value',
      number: [2.2, 0, 10, 0.05]
    },
    grassBend: {
      cite: "Modern only: a foliage billboard's tip displacement at full strength, as a share of its height; look value",
      number: [0.14, 0, 1, 0.01]
    },
    lean: {
      cite: 'Modern only: the steady downwind part of the bend, as a share of the bend at full strength; look value',
      number: [0.55, 0, 2, 0.01]
    },
    treeBend: {
      cite: "Modern only: a tree static's top displacement at full strength, as a share of its shape's height; look value",
      number: [0.035, 0, 0.5, 0.005]
    },
    wavelength: {
      cite: 'Modern only: metres between two gust crests travelling downwind across the plants; look value',
      number: [14, 1, 100, 0.5]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/world/foliage-wind.ts'
  }
);

/** The levers' live record. */
export const foliageWindTuning: {
  -readonly [K in keyof typeof foliageWindLevers.defaults]: number;
} = { ...foliageWindLevers.defaults };

/** What the sway follows: the frame's clock and wind, eased. Plain fields, written in place (no per-frame allocation). */
const state = {
  /** The eased direction on the scene's XZ plane (unit). */
  directionX: 1,
  directionZ: 0,
  /** Whether a Modern frame draws: Classic keeps every plant at rest. */
  on: false,
  /** The render clock, seconds. */
  seconds: 0,
  /** The eased strength: 0 to 1 at the map's own wind, more where its look scales the wind (`windSway`). */
  strength: 0
};

/** The sway's eased state, read only (tests and the debug description). */
export const foliageWindState: Readonly<typeof state> = state;

/** The clock uniform. */
const time = uniform(0).onFrameUpdate(() => state.seconds);
/** The eased strength uniform, 0 under Classic. */
const strength = uniform(0).onFrameUpdate(() =>
  state.on ? state.strength : 0
);
/** The eased direction uniform, scene XZ. */
const direction = uniform(new Vector2(1, 0)).onFrameUpdate((_frame, self) =>
  self.value.set(state.directionX, state.directionZ)
);
/** The lever uniforms, refreshed once a frame. */
const lean = uniform(foliageWindTuning.lean).onFrameUpdate(
  () => foliageWindTuning.lean
);
const flutter = uniform(foliageWindTuning.flutter).onFrameUpdate(
  () => foliageWindTuning.flutter
);
const frequency = uniform(foliageWindTuning.frequency).onFrameUpdate(
  () => foliageWindTuning.frequency
);
const wavenumber = uniform(1 / foliageWindTuning.wavelength).onFrameUpdate(
  () => 1 / Math.max(1, foliageWindTuning.wavelength)
);
const grassBend = uniform(foliageWindTuning.grassBend).onFrameUpdate(
  () => foliageWindTuning.grassBend
);
const treeBend = uniform(foliageWindTuning.treeBend).onFrameUpdate(
  () => foliageWindTuning.treeBend
);

/** The frame's wind, as the pipeline's sky frame carries it (Torque axes, `snapshot.hud`). */
export type FoliageWindFrame = Readonly<{
  seconds: number;
  windSpeed: number;
  windX: number;
  windY: number;
}>;

/**
 * Moves the sway to this frame's wind: called once per render by the pipeline, `modern` false under Classic. The
 * direction and strength ease toward the wind over `ease` seconds; a jump of the clock (a new match) snaps them.
 * Allocates nothing.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#61-foliage-sway
export const stepFoliageWind = (frame: FoliageWindFrame, modern: boolean) => {
  const dt = frame.seconds - state.seconds;

  state.seconds = frame.seconds;
  state.on = modern;

  // Torque `(x, y)` is the scene's `(x, -y)` on XZ.
  const length = Math.hypot(frame.windX, frame.windY);
  const targetX = length > 0 ? frame.windX / length : state.directionX;
  const targetZ = length > 0 ? -frame.windY / length : state.directionZ;
  const speed =
    length > 0 ? Math.min(1, Math.max(0, frame.windSpeed / MAX_WIND_SPEED)) : 0;
  const { calm, ease } = foliageWindTuning;
  // The map's look may scale the wind for the sway alone (swamp's storm: twice, `modern-look.ts` `windSway`).
  const targetStrength = calm + (1 - calm) * speed * activeLook.windSway;
  const k = dt <= 0 || dt > 1 || ease <= 0 ? 1 : 1 - Math.exp(-dt / ease);

  state.strength += (targetStrength - state.strength) * k;

  const x = state.directionX + (targetX - state.directionX) * k;
  const z = state.directionZ + (targetZ - state.directionZ) * k;
  const norm = Math.hypot(x, z);

  if (norm > 1e-4) {
    state.directionX = x / norm;
    state.directionZ = z / norm;
  }
};

/**
 * The world-space sway of a vertex: `root` is the plant's foot in the world (its phase), `height` the vertex's height
 * above it and `reach` the plant's height, both in metres; `bend` is the tip's displacement at full strength as a share
 * of `reach`. Zero under Classic.
 */
const swayOffset = (
  root: Node<'vec3'>,
  height: Node<'float'>,
  reach: Node<'float'>,
  bend: Node<'float'>
) => {
  const share = height.div(reach.max(1e-3)).clamp(0, 1);
  const weight = share.mul(share);
  // The gust crest travels downwind; a per-plant phase keeps neighbours apart.
  const along = dot(root.xz, direction)
    .mul(wavenumber)
    .mul(Math.PI * 2);
  const phase = root.x.mul(0.731).add(root.z.mul(1.177));
  const rate = frequency.mul(strength.mul(0.5).add(0.5));
  const wave = time.mul(rate).sub(along);
  const gust = sin(wave)
    .mul(0.7)
    .add(sin(wave.mul(2.31).add(phase)).mul(0.3));
  const push = strength.mul(lean.add(gust.mul(flutter)));
  const amount = push.mul(weight).mul(reach).mul(bend);
  // The tip sinks a little as it leans, so a bent plant does not stretch.
  const sink = amount.mul(amount).div(reach.max(1e-3).mul(2));

  return vec3(direction.x.mul(amount), sink.negate(), direction.y.mul(amount));
};

/** The sway of a foliage billboard vertex in the world: foot `root`, `height` above it, item height `reach`. */
export const foliageBillboardSway = (
  root: Node<'vec3'>,
  height: Node<'float'>,
  reach: Node<'float'>
) => swayOffset(root, height, reach, grassBend);

/**
 * The `positionNode` of a tree static's mesh: its local position moved by the sway, which is worked out in the world
 * (the static's holder may be rotated and scaled) and turned back into the mesh's space. `reach` is the shape's height
 * in metres. The mesh's origin is the plant's foot (`HYPOTHESIS`: the converted shapes keep the DTS origin at the base).
 */
export const treeSwayPosition = (reach: number) => {
  const root = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
  const world = modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz;
  const offset = swayOffset(root, world.y.sub(root.y), float(reach), treeBend);

  return positionLocal.add(modelWorldMatrixInverse.mul(vec4(offset, 0)).xyz);
};

/** The statics that are plants and sway: the trees of the maps' scenery (`shapeName`s under `data/shapes/scene/`). */
const SWAYING_STATIC = /(?:^|\/)(?:alientree|palmtree|tree)\.dts$/iu;

/** Whether a static's shape is a plant that sways. */
export const isSwayingStatic = (shape: string) => SWAYING_STATIC.test(shape);

/**
 * Makes a tree shape's materials sway: every node material of the model's meshes takes {@link treeSwayPosition} with the
 * model's height. The materials belong to this shape alone (each static shape loads its own model; its statics clone it
 * and share them), so every static of the shape sways. Called once per shape at load; a model already given a
 * `positionNode` keeps it.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#61-foliage-sway
export const applyTreeSway = (model: Object3D) => {
  const reach = new Box3().setFromObject(model).getSize(new Vector3()).y;

  if (!(reach > 0)) return;

  const position = treeSwayPosition(reach);

  model.traverse((node) => {
    if (!(node instanceof Mesh)) return;

    const materials = Array.isArray(node.material)
      ? (node.material as unknown[])
      : [node.material as unknown];

    for (const material of materials) {
      if (material instanceof NodeMaterial && material.positionNode === null) {
        material.positionNode = position;
        material.needsUpdate = true;
      }
    }
  });
};
