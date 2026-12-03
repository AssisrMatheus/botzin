// The footprint decals on the GPU (T-185): the stock `DecalManager::renderDecal` (`vendor/tge14/$HWNDPARENT/engine/sim/decalManager.cc:
// 363-392`, read, nothing copied) draws each decal as a textured quad, alpha-tested at `GL_GREATER 0.1`, blended
// `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`, with `glDepthMask(GL_FALSE)`, modulated by `glColor4f(1, 1, 1, fade)`, the corners'
// texture coordinates `(0, 0)`, `(0, 1)`, `(1, 1)`, `(1, 0)` (the order `DecalInstance::point[0..3]` is written in). The port
// keeps one fixed pool of `MAX_DECALS` quads per texture (one `BufferGeometry` each, written in place when a print is added),
// and does the fade on the GPU: each vertex carries the time its decal was added and a uniform carries the clock, so a frame
// that adds no print touches no buffer and allocates nothing. The queue's rules (cap, timeout) are `render-kit/effects/decal-queue.ts`.
//
// The material blends in the shader on the framebuffer's encoded bytes, with the original's draw state (T-209, `docs/research/footprints.md`):
// it reads the frame drawn so far, mixes the texel by `texelAlpha * fade` on the encoded values, writes the decode, alpha-tests at 0.1
// and is unfogged. Presentation only (INV-STRUCTURE-005); it never feeds back into the simulation.
import {
  attribute,
  clamp,
  Discard,
  float,
  Fn,
  If,
  mix,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  texture,
  uniform,
  uv,
  vec4,
  viewportSharedTexture
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  NoBlending,
  NoColorSpace,
  type Node,
  type Texture,
  Vector4
} from 'three/webgpu';

import {
  createDecalQueue,
  DECAL_ALPHA_TEST,
  DECAL_FADE_START_MS,
  DECAL_TIMEOUT_MS,
  MAX_DECALS,
  MsClock
} from './decal-queue.ts';
import { DECAL_TEXTURES } from './footprints.ts';

/** A texture the decals draw with. */
type DecalTextureName = (typeof DECAL_TEXTURES)[number];

/**
 * Texture coordinates of the four corners: `renderDecal` gives corner `i` the Torque coordinates `(0, 0)`, `(0, 1)`,
 * `(1, 1)`, `(1, 0)`, whose v runs down the image. The renderer's textures are stored top row first (`flipY = false`,
 * `engine/textures/world-textures.ts`), so they are used as they are.
 */
const CORNER_UV = [0, 0, 0, 1, 1, 1, 1, 0];

/** Draws the decals before the other translucent surfaces (`SceneRenderImage::BeginSort`, `decalManager.cc:303`). */
const RENDER_ORDER = -10;

/** Creates the pool, one mesh per texture; `textures` are the loaded images by name. */
export const createDecals = (
  textures: Readonly<Partial<Record<DecalTextureName, Texture>>> = {}
) => {
  const queue = createDecalQueue(MAX_DECALS);
  // The clock lives in a `Vector4` field: a double stored into a node's tagged `value` property is a new heap number per frame (T-340).
  const clockVector = new Vector4();
  const clock = uniform(clockVector).x;
  const group = new Group();

  group.name = 'decals';

  /** The slot that holds each texture's quad, so a reused slot clears the quad of its previous texture. */
  const owner: (number | undefined)[] = new Array<number | undefined>(
    MAX_DECALS
  ).fill(undefined);
  /** The centre of the newest print in Torque coordinates, for the test seam. */
  const newest = [0, 0, 0];

  /** Builds the GPU batch when its texture arrives. */
  const createKind = (
    name: DecalTextureName,
    kind: number,
    map: Texture | undefined
  ) => {
    if (map === undefined) {
      return undefined;
    }

    // The texel's bytes as stored: the blend below is on encoded values (`DECAL_ALPHA_TEST`, `decalBlend`).
    map.flipY = false;
    map.colorSpace = NoColorSpace;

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
    // Uploaded when `needsUpdate` bumps the version (a decal placed or moved), not every render (T-374).
    const position = new BufferAttribute(positions, 3);
    const birth = new BufferAttribute(births, 1);

    geometry.setAttribute('position', position);
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
    geometry.setAttribute('decalBirth', birth);
    geometry.setIndex(new BufferAttribute(index, 1));

    const material = new MeshBasicNodeMaterial();
    const age = clock.sub(attribute('decalBirth', 'float'));

    // The original's draw state (T-209, `work/t-211/original/icecrack-real/draws.tsv`, the four decal `glBegin(GL_TRIANGLE_FAN)` at calls
    // 18184246-18184279): `GL_BLEND` on with `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, texture unit 0 `GL_MODULATE`, `glColor4f(1, 1, 1, fade)`,
    // `GL_ALPHA_TEST` `GREATER` 0.1, lighting off, no `GL_FOG` toggled in the frame (it is false at the terrain draw before them,
    // `state-summary.json`). So the print is unfogged and blended into the 8-bit framebuffer on its sRGB-encoded bytes: `out = dst * (1 - a) +
    // texel * a`, `a = texelAlpha * fade`. The port's scene target is linear light, where a dark texel at 75% alpha weighs far less and the
    // print came out fainter (print core 0.57 against the original's 0.39, T-197), so the material reads the frame drawn so far, blends the
    // encoded values and writes the decode, as the wall does (`mission-area-wall.ts`, T-207).
    const sample = texture(map, uv());
    const frame = viewportSharedTexture();
    const alpha = sample.a.mul(
      clamp(
        float(1).sub(
          age
            .sub(DECAL_FADE_START_MS)
            .div(DECAL_TIMEOUT_MS - DECAL_FADE_START_MS)
        ),
        0,
        1
      )
    );

    material.colorNode = Fn(() => {
      If(alpha.lessThanEqual(DECAL_ALPHA_TEST), () => {
        Discard();
      });

      return vec4(
        sRGBTransferEOTF(
          mix(sRGBTransferOETF(frame.rgb) as Node<'vec3'>, sample.rgb, alpha)
        ) as Node<'vec3'>,
        frame.a
      );
    })();
    material.transparent = true;
    material.blending = NoBlending;
    material.forceSinglePass = true;
    material.fog = false;
    material.toneMapped = false;
    material.depthWrite = false;
    material.depthTest = true;
    material.side = DoubleSide;

    const mesh = new Mesh(geometry, material);

    mesh.name = `decals:${name}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = RENDER_ORDER;
    group.add(mesh);

    return { birth, geometry, kind, map, material, mesh, position };
  };
  const kinds = DECAL_TEXTURES.map((name, kind) =>
    createKind(name, kind, textures[name])
  );
  /** Takes ownership of footprint textures fetched after scene activation. */
  const attachTextures = (
    loaded: Readonly<Partial<Record<DecalTextureName, Texture>>>
  ) => {
    DECAL_TEXTURES.forEach((name, kind) => {
      const map = loaded[name];
      if (!map) return;
      const current = kinds[kind];
      if (!current) kinds[kind] = createKind(name, kind, map);
      else if (current.map !== map) map.dispose();
    });
  };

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

    const slot = queue.add(clockVector.x, clockVector.x - ageMs);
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
      found.birth.array[slot * 4 + corner] = clockVector.x - ageMs;
    }

    // The centre is the mean of the first and third corners.
    newest[0] = ((corners[0] ?? 0) + (corners[6] ?? 0)) / 2;
    newest[1] = ((corners[1] ?? 0) + (corners[7] ?? 0)) / 2;
    newest[2] = ((corners[2] ?? 0) + (corners[8] ?? 0)) / 2;
    found.position.needsUpdate = true;
    found.birth.needsUpdate = true;
  };

  /** The decals' clock in milliseconds, the field {@link advanceFrom} hands the queue. */
  const age = new MsClock();

  /**
   * Ages every decal by the frame's milliseconds, read from `clock.deltaMs` (the clock is a uniform: no buffer is touched); a
   * double read from a field and passed to a call that is not inlined is a new heap number every frame (T-400).
   */
  const advanceFrom = (clock: { readonly deltaMs: number }) => {
    clockVector.x += clock.deltaMs;
    age.ms = clockVector.x;
    queue.purgeFrom(age);
  };
  /** The clock {@link advance} hands to {@link advanceFrom}: one object, rewritten per call. */
  const pace = { deltaMs: 0 };
  /** {@link advanceFrom} with the milliseconds as an argument. */
  const advance = (deltaMs: number) => {
    pace.deltaMs = deltaMs;
    advanceFrom(pace);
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

  /** Frees the geometry, the materials and the textures it was given (T-390: a match loaded again leaves none on the device). */
  const dispose = () => {
    for (const found of kinds) {
      found?.map.dispose();
      found?.geometry.dispose();
      found?.material.dispose();
      found?.mesh.removeFromParent();
    }
  };

  return {
    add,
    advance,
    advanceFrom,
    attachTextures,
    dispose,
    group,
    reset,
    stats
  };
};
