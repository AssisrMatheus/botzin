// The footprint decals on the GPU (T-185): the stock `DecalManager::renderDecal` (`vendor/tge14/$HWNDPARENT/engine/sim/decalManager.cc:
// 363-392`, read, nothing copied) draws each decal as a textured quad, alpha-tested at `GL_GREATER 0.1`, blended
// `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`, with `glDepthMask(GL_FALSE)`, modulated by `glColor4f(1, 1, 1, fade)`, the corners'
// texture coordinates `(0, 0)`, `(0, 1)`, `(1, 1)`, `(1, 0)` (the order `DecalInstance::point[0..3]` is written in). The port
// keeps one fixed pool of `MAX_DECALS` quads per texture (one `BufferGeometry` each, written in place when a print is added),
// and does the fade on the GPU: each vertex carries the time its decal was added and a uniform carries the clock, so a frame
// that adds no print touches no buffer and allocates nothing. The queue's rules (cap, timeout) are `effects/decal-queue.ts`.
//
// The material is a world material of the audit (`e2e/materials.ts`): a `MeshBasicNodeMaterial` with the default colour graph
// (`materialColor`, which includes the map) and the scene's fog (GL fog stays on while the decals draw, `HYPOTHESIS`: the manager
// disables none). Presentation only (INV-STRUCTURE-005); it never feeds back into the simulation.
import { attribute, clamp, float, materialColor, uniform } from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  SRGBColorSpace,
  type Texture
} from 'three/webgpu';

import {
  createDecalQueue,
  DECAL_FADE_START_MS,
  DECAL_TIMEOUT_MS,
  MAX_DECALS
} from '../effects/decal-queue.ts';
import { DECAL_TEXTURES } from '../effects/footprints.ts';

/** A texture the decals draw with. */
type DecalTextureName = (typeof DECAL_TEXTURES)[number];

/**
 * Texture coordinates of the four corners in three.js's image space (`flipY`, v up): `renderDecal` gives corner `i` the Torque
 * coordinates `(0, 0)`, `(0, 1)`, `(1, 1)`, `(1, 0)`, whose v runs down the image, so v is flipped here.
 */
const CORNER_UV = [0, 1, 0, 0, 1, 0, 1, 1];

/** Draws the decals before the other translucent surfaces (`SceneRenderImage::BeginSort`, `decalManager.cc:303`). */
const RENDER_ORDER = -10;

/** Creates the pool, one mesh per texture; `textures` are the loaded images by name. */
export const createDecals = (
  textures: Readonly<Partial<Record<DecalTextureName, Texture>>>
) => {
  const queue = createDecalQueue(MAX_DECALS);
  const clock = uniform(0);
  const group = new Group();

  group.name = 'decals';

  /** The slot that holds each texture's quad, so a reused slot clears the quad of its previous texture. */
  const owner: (number | undefined)[] = new Array<number | undefined>(
    MAX_DECALS
  ).fill(undefined);
  let now = 0;
  /** The centre of the newest print in Torque coordinates, for the test seam. */
  const newest = [0, 0, 0];

  const kinds = DECAL_TEXTURES.map((name, kind) => {
    const map = textures[name];

    if (map === undefined) {
      return undefined;
    }

    map.colorSpace = SRGBColorSpace;

    const positions = new Float32Array(MAX_DECALS * 12);
    const births = new Float32Array(MAX_DECALS * 4);
    const uvs = new Float32Array(MAX_DECALS * 8);
    const index = new Uint16Array(MAX_DECALS * 6);

    for (let slot = 0; slot < MAX_DECALS; slot += 1) {
      uvs.set(CORNER_UV, slot * 8);
      // A triangle fan `0 1 2 3`: the original's `GL_TRIANGLE_FAN`.
      index.set(
        [0, 1, 2, 0, 2, 3].map((corner) => slot * 4 + corner),
        slot * 6
      );
    }

    const geometry = new BufferGeometry();
    const position = new BufferAttribute(positions, 3).setUsage(
      DynamicDrawUsage
    );
    const birth = new BufferAttribute(births, 1).setUsage(DynamicDrawUsage);

    geometry.setAttribute('position', position);
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
    geometry.setAttribute('decalBirth', birth);
    geometry.setIndex(new BufferAttribute(index, 1));

    const material = new MeshBasicNodeMaterial();
    const age = clock.sub(attribute('decalBirth', 'float'));

    material.map = map;
    material.colorNode = materialColor;
    // `fade = 1 - (age - 3/4 timeout) / (timeout / 4)` from the fade's start, and nothing after the timeout.
    material.opacityNode = clamp(
      float(1).sub(
        age.sub(DECAL_FADE_START_MS).div(DECAL_TIMEOUT_MS - DECAL_FADE_START_MS)
      ),
      0,
      1
    );
    material.alphaTest = 0.1;
    material.transparent = true;
    material.depthWrite = false;
    material.depthTest = true;
    material.side = DoubleSide;

    const mesh = new Mesh(geometry, material);

    mesh.name = `decals:${name}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = RENDER_ORDER;
    group.add(mesh);

    return { birth, geometry, kind, material, mesh, position };
  });

  /** Collapses one slot's quad of a texture to a point, so nothing of it draws. */
  const clearSlot = (kind: number, slot: number) => {
    const found = kinds[kind];

    if (found === undefined) {
      return;
    }

    found.position.array.fill(0, slot * 12, slot * 12 + 12);
    found.position.needsUpdate = true;
  };

  /** `addDecal`: `ageMs` (dev placement, T-219) adds the print that far into its life; takes the next slot (the oldest's when the pool is full) and writes the quad (Torque corners to scene `(x, z, -y)`). */
  const add = (name: DecalTextureName, corners: Float32Array, ageMs = 0) => {
    const kind = DECAL_TEXTURES.indexOf(name);
    const found = kinds[kind];

    if (found === undefined) {
      return;
    }

    const slot = queue.add(now, now - ageMs);
    const previous = owner[slot];

    if (previous !== undefined && previous !== kind) {
      clearSlot(previous, slot);
    }

    owner[slot] = kind;

    const out = found.position.array;

    for (let corner = 0; corner < 4; corner += 1) {
      const at = slot * 12 + corner * 3;

      out[at] = corners[corner * 3] ?? 0;
      out[at + 1] = corners[corner * 3 + 2] ?? 0;
      out[at + 2] = -(corners[corner * 3 + 1] ?? 0);
      found.birth.array[slot * 4 + corner] = now - ageMs;
    }

    // The centre is the mean of the first and third corners.
    newest[0] = ((corners[0] ?? 0) + (corners[6] ?? 0)) / 2;
    newest[1] = ((corners[1] ?? 0) + (corners[7] ?? 0)) / 2;
    newest[2] = ((corners[2] ?? 0) + (corners[8] ?? 0)) / 2;
    found.position.needsUpdate = true;
    found.birth.needsUpdate = true;
  };

  /** Ages every decal by the frame's milliseconds (the clock is a uniform: no buffer is touched). */
  const advance = (deltaMs: number) => {
    now += deltaMs;
    clock.value = now;
    queue.purge(now);
  };

  /** Forgets every decal (a match restart): the pool goes back to baseline. */
  const reset = () => {
    queue.clear();

    for (let slot = 0; slot < MAX_DECALS; slot += 1) {
      const previous = owner[slot];

      if (previous !== undefined) {
        clearSlot(previous, slot);
        owner[slot] = undefined;
      }
    }
  };

  /** What the pool holds now, for the test seam. */
  const stats = () => ({
    capacity: MAX_DECALS,
    live: queue.size(),
    meshes: kinds.filter((found) => found !== undefined).length,
    newest: [...newest]
  });

  /** Frees the geometry and materials; the textures belong to the caller. */
  const dispose = () => {
    for (const found of kinds) {
      found?.geometry.dispose();
      found?.material.dispose();
      found?.mesh.removeFromParent();
    }
  };

  return { add, advance, dispose, group, reset, stats };
};
