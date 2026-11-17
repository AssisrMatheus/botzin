// Per-object fog of shapes (T-105). The original does not fog a static, a bot, its weapon or a projectile per fragment:
// each render function takes the distance from the camera to the object's origin once, asks the scene state for the
// haze of that one distance (`SceneState::getHazeAndFog`, `bin:0x5df920`) and passes the result to
// `TSShapeInstance::setupFog` (`bin:0x644e40`), which draws the whole shape with that constant amount, and with no fog
// at all when the amount is at most 1/64. Shell code: it picks which distance a material fogs by (INV-STRUCTURE-005).
//
// Botzin call sites (`work/unpacked/botzin.patch.exe`, stock `vendor/tge14/$HWNDPARENT/engine/`):
//  - `TSStatic::renderObject` `bin:0x4e11d0` (stock `tsStatic.cc:264-280`): the origin is the object transform's
//    translation (`this[0x2a], [0x2e], [0x32]` minus the camera at `SceneState+0x118`), `bin:0x4e145d` takes the length,
//    `bin:0x4e1490` calls `getHazeAndFog` and `bin:0x4e14e7` calls `setupFog` with the scene's fog colour (`+0x148`).
//  - `Projectile::renderObject` `bin:0x4b3be0` (stock `projectile.cc:1193-1201`): the same, then a fade value that is 1
//    uses `setupFog(fog)`, otherwise `setupFog(0)` and an alpha of `(1 - fog) * fade`.
//  - `Player::renderObject` `bin:0x4a77b0` ("PlayerRenderPrimary", stock `player.cc:3914-3923`): the render transform's
//    translation; no fog when the camera's own player is the object and its first-person flag is set, or when a fade
//    value above 0 is active.
//  - `Player::renderMountedImage` `bin:0x4a7250` ("PlayerRenderMounted", stock `player.cc:3793-3834`): the weapon image
//    takes the amount of the player's origin, not of the weapon's.
// All four reach `TSShapeInstance::setupFog` (`bin:0x644e40`): `DAT_009bd30c = fogAmount > 1/64`
// (`bin:0x747f50` holds `0x3c800000`), an 8 by 8 fog bitmap whose alpha is `255 * fogAmount` and whose colour is the
// scene's fog colour.
import { cameraPosition, float, select, uniform } from 'three/tsl';
import { type Node, type Object3D, Vector3, Vector4 } from 'three/webgpu';

/** Fog below this amount is off (`TSShapeInstance::setupFog`: `fogOn = fogAmount > 1.0 / 64.0f`, `bin:0x644e40`). */
export const SHAPE_FOG_CUTOFF = 1 / 64;

/** The scene's `getHazeAndFog` on numbers for a camera at Torque height `cameraZ` (`FogModel.hazeAt`). */
export type HazeAt = (
  cameraZ: number,
  distance: number,
  deltaZ: number
) => number;

/**
 * The fog amount a shape is drawn with: `haze` (the scene's `getHazeAndFog`, volumes included) of the distance from the
 * camera to the shape's origin and the origin's height above the camera (`deltaZ`, Torque Z), or 0 when that is at
 * most {@link SHAPE_FOG_CUTOFF} (`TSShapeInstance::setupFog`). The projected shadow does not use this: see
 * {@link shadowFogAmount}.
 */
export const shapeFogAmount = (
  originDistance: number,
  deltaZ: number,
  cameraZ: number,
  haze: HazeAt
) => {
  const amount = haze(cameraZ, originDistance, deltaZ);

  return amount > SHAPE_FOG_CUTOFF ? amount : 0;
};

/**
 * The fog amount a projected shadow is given: the raw `getHazeAndFog` result, with no cut-off. `ShapeBase::renderObject`
 * (`bin:0x4ce0a0`) stores the call's result at `bin:0x4ce3e9` (`[esp+0x14]`) and reloads it unchanged at `bin:0x4ce51a` as
 * the second argument of `renderShadow(dist, fogAmount)` (thunk `bin:0x40f650`, call `bin:0x4ce52e`; stock
 * `shapeBase.cc:2493,2520`); the 1/64 cut-off lives only in `TSShapeInstance::setupFog` (`bin:0x644e40`), which the
 * shadow does not reach. So a haze in (0, 1/64] still fades the shadow while the shape itself draws unfogged.
 */
export const shadowFogAmount = (
  originDistance: number,
  deltaZ: number,
  cameraZ: number,
  haze: HazeAt
) => haze(cameraZ, originDistance, deltaZ);

/**
 * {@link shadowFogAmount} with cells: `cells[0]` the camera's Torque height, `cells[1]` the distance, `cells[2]` the origin's
 * height above the camera; the raw haze comes back in `cells[3]` (`hazeInto` of the fog model, T-340).
 */
export type HazeCells = (cells: Float64Array) => void;

/** Marks the object whose origin fogs everything below it: a static's holder, a bot's holder, a projectile's holder. */
export const markFogOrigin = (object: Object3D) => {
  object.userData.fogOrigin = true;
};

/** The nearest object, from `object` upward, marked by {@link markFogOrigin}; a weapon mounted on a bot finds the bot. */
export const fogOriginOf = (object: Object3D) => {
  let node: null | Object3D = object;

  while (node !== null) {
    if (node.userData.fogOrigin === true) {
      return node;
    }

    node = node.parent;
  }

  return undefined;
};

/**
 * The per-object uniform of a fog origin: `xyz` is the origin in scene axes and `w` is 1 for an object that fogs per
 * object and 0 for any other (the terrain, the foliage, the water), which keep the per-fragment distance.
 */
export const createFogOriginNode = () => {
  const scratch = new Vector3();
  const node = uniform(new Vector4(0, 0, 0, 0)).onObjectUpdate(({ object }) => {
    const root = object === null ? undefined : fogOriginOf(object);

    if (root === undefined) {
      node.value.set(0, 0, 0, 0);
    } else {
      scratch.setFromMatrixPosition(root.matrixWorld);
      node.value.set(scratch.x, scratch.y, scratch.z, 1);
    }
  });

  return node;
};

/**
 * The distance, height difference and cut-off a fog node uses: for a marked object the origin's distance and height
 * (`cameraOffset.len()`, `cameraOffset.z`, `player.cc:3793`) and the 1/64 cut-off, for any other the per-fragment values
 * given. `haze` maps a distance node and a height-difference node (Torque Z, scene Y) to a haze node.
 */
export const objectFogHaze = (
  origin: ReturnType<typeof createFogOriginNode>,
  fragmentDistance: Node<'float'>,
  fragmentDeltaZ: Node<'float'>,
  haze: (distance: Node<'float'>, deltaZ: Node<'float'>) => Node<'float'>
) => {
  const perObject = origin.w.greaterThan(0.5);
  const originDistance = origin.xyz.sub(cameraPosition).length();
  const amount = haze(
    select(perObject, originDistance, fragmentDistance),
    select(perObject, origin.y.sub(cameraPosition.y), fragmentDeltaZ)
  );

  return select(
    perObject.and(amount.lessThanEqual(float(SHAPE_FOG_CUTOFF))),
    float(0),
    amount
  );
};
