import { TerrainMaterial } from '@botzin/terrain-view/terrain-material';
// The scene's lights as one object (ADR 0015, decision 5): exactly one sun and one ambient light.
import {
  cameraViewMatrix,
  diffuseColor,
  float,
  int,
  max,
  normalWorld,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  vertexStage
} from 'three/tsl';
import {
  AdditiveBlending,
  AmbientLight,
  Color,
  DataArrayTexture,
  DataTexture,
  DirectionalLight,
  HemisphereLight,
  LinearFilter,
  type Material,
  type Mesh,
  MeshStandardNodeMaterial,
  NoColorSpace,
  type Node,
  type Object3D,
  RedFormat,
  RepeatWrapping,
  type Texture,
  UnsignedByteType,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type {
  MaterialMapBinder,
  MaterialMapTarget
} from '../../engine/textures/material-maps.ts';
import type { LightingModelId } from './frame-setup.ts';
import type { GroundHit } from './interior-ambient.ts';

import { GROUND_DROP_PIVOT } from '../animation/ground-drop.ts';
import { WORLD_1_SUN } from '../world/world-environment.ts';
import { dtsDiffuse } from './dts-diffuse.ts';
import { createLocalLightSink } from './features/local-lights/pool.ts';
import {
  authoredChannelsOf,
  bumpByHeight,
  geometricNormalView,
  perturbByNormalMap,
  reliefFactor,
  sunSpecular
} from './material-map-nodes.ts';
import {
  activeLook,
  modernSunInto,
  saturatedInto,
  syncActiveLook
} from './modern-look.ts';
import { REALTIME_LIGHT_INTENSITY } from './realtime-lambert.ts';
import {
  groundColorAtSceneInto,
  groundColorInto,
  type GroundLightmap,
  LIGHTMAP_SIZE,
  NO_GROUND_AMBIENT,
  SHAPE_LIGHT_AMBIENT_SHARE,
  SHAPE_LIGHT_DIFFUSE_SHARE,
  SHAPE_TEXENV_RGB_SCALE,
  terrainInReach
} from './shape-light.ts';
import {
  terrainDetailFactor,
  type TerrainDetailInput
} from './terrain-detail.ts';
import {
  createTerrainMapPacker,
  type TerrainMapPack
} from './terrain-map-pack.ts';

/** The lights as data: one sun and the ambient term. */
export type LightingDesc = {
  readonly ambient: readonly [number, number, number];
  readonly color: readonly [number, number, number];
  /** The direction light travels in Torque coordinates. */
  readonly direction: readonly [number, number, number];
  /**
   * Real-time model only (T-453): the hemisphere ambient's ground colour as a share of `ambient` (the sky colour). Not
   * the original's (it has one flat ambient); `REALTIME_GROUND_SHARE` when absent.
   */
  readonly groundShare?: number;
};

/**
 * The real-time ambient's ground colour as a share of the sky colour, a plain stand-in for the ground bounce until GI
 * quality builds the sky ambient (global-illumination.md, "1. Sky ambient"). A look value (`sky.groundShare`), not the
 * original's: `HYPOTHESIS` until the GI phase sets it against the reference frames.
 */
export const REALTIME_GROUND_SHARE = 0.5;

/** Mission `Sun` (`world_1.mis:49-54`); the direction comes from its azimuth and elevation, not its `direction` line. */
export const MATCH_LIGHTING: LightingDesc = WORLD_1_SUN;

/**
 * A one-lumel terrain light for a map whose baked cache the pack lacks (no `<map>_light.webp`): every lumel is 16, the
 * blender's unity (`bin:0x603e02`, {@link TERRAIN_LUMEL_SCALE}), so the terrain draws its textures unlit. Not the
 * original's look (`HYPOTHESIS`: visibly off, `docs/research/second-map.md`); the caller owns and disposes it. Its size
 * is not the lightmap's, so dynamic shapes take the sun's vector light (`applyTerrainLightmap`, `readLumels`).
 */
export const neutralLightmap = () => {
  const lumel = 16;
  const map = new DataTexture(new Uint8Array([lumel, lumel, lumel, 255]), 1, 1);

  map.needsUpdate = true;

  return map;
};

/** Applies the detail blend and the normalized framebuffer's saturation to one encoded channel. */
export const terrainFramebufferChannel = (lit: number, factor: number) =>
  Math.min(1, Math.max(0, lit * factor));

/**
 * Reads the terrain lightmap's 5-bit lumels from its pixels: the raw RGBA bytes of the Classic KTX2 data texture
 * (`WorldTextures.loadData`), top row first. Undefined for any other image (the neutral 1x1 lumel, a compressed file).
 */
const readLumels = (image: unknown) => {
  if (
    typeof image !== 'object' ||
    image === null ||
    !('width' in image) ||
    image.width !== LIGHTMAP_SIZE ||
    !('height' in image) ||
    image.height !== LIGHTMAP_SIZE ||
    !('data' in image) ||
    !(image.data instanceof Uint8Array) ||
    image.data.length !== LIGHTMAP_SIZE * LIGHTMAP_SIZE * 4
  ) {
    return undefined;
  }

  const rgba = image.data;
  const v5 = new Uint8Array(LIGHTMAP_SIZE * LIGHTMAP_SIZE * 3);

  for (let lumel = 0; lumel < LIGHTMAP_SIZE * LIGHTMAP_SIZE; lumel += 1) {
    v5[lumel * 3] = rgba[lumel * 4] ?? 0;
    v5[lumel * 3 + 1] = rgba[lumel * 4 + 1] ?? 0;
    v5[lumel * 3 + 2] = rgba[lumel * 4 + 2] ?? 0;
  }

  return v5;
};

/**
 * The terrain blender's lumel scale. `bin:0x603e02` multiplies a texel by the 5-bit lumel `v` as
 * `4 * ((t * v << 10) >> 16)` per channel, saturated to a byte, which is `t * v / 16`: lumel 16 is unity.
 * The lightmap texture holds `v / 255`, so the factor is 255 / 16.
 */
const TERRAIN_LUMEL_SCALE = 255 / 16;

/**
 * The blender writes each texel as RGBA5551 (`bin:0x603d0b-0x603d1a`: mask `0xf8` per channel, shift into 5-bit fields,
 * constants `bin:0x904c64-0x904c7c`), which the GL expands to `c5 / 31`. A texel byte is `4 * floor(t * lane / 65536)`
 * (`PMULHW`, `PADDW`, `PADDUSB`, `bin:0x603cbd-0x603ced`), so `c5 = floor(byte / 8)`. The framebuffer interpolates
 * between those texels, so the port keeps the smooth value and takes the mean of the floor: `x - 1/2`.
 */
export const terrainBaseChannel = (blend: number, lumel: number) =>
  Math.min(
    31,
    Math.max(0, blend * lumel * TERRAIN_LUMEL_SCALE * (255 / 8) - 0.5)
  ) / 31;

/** What an object registered with the lighting does once shadows are on. */
export type ShadowRole = { readonly cast: boolean; readonly receive: boolean };

/**
 * The `userData` flag of a mesh that never casts or receives, whatever the root it sits under: a screen effect whose
 * material reads the frame (`viewportSharedTexture`, the sun flare). In a shadow pass three.js still evaluates a
 * caster's `colorNode` for its alpha (r187 `Renderer.js:3680-3770`), so the flare copied a shadow map into the shared
 * frame texture every frame: a `copyFramebufferToTexture` format error and a white frame at Volumetrics `high` with
 * Shadow quality `low` (T-450 fix wave).
 */
export const SHADOWLESS = 'shadowless';

/** The sun as the generated maps' shading reads it (`material-map-nodes.ts`). */
export type MaterialMapSun = Readonly<{
  /** The sun's radiance now (its colour times its intensity, so the real-time model's too). */
  radiance: Node<'vec3'>;
  /** The unit direction toward the sun, view space. */
  view: Node<'vec3'>;
}>;

/**
 * The cached `getLightingAmbientColor` result of one ambient `Actor` (T-284): the colour `X` its shape is lit with, the
 * shape's local box centre the ray starts from, and the dirty flag (`this+0x55`, `bin:0x5fefc1`).
 */
type AmbientActor = {
  /** The shape's world-box centre in the holder's space. */
  readonly centre: Vector3;
  /** The last colour (`this+0x80..0x88`): the constructor's 0.5 until a ray hits something. */
  readonly colour: Vector3;
  dirty: boolean;
};

/** A terrain mesh's two materials, the textures the lighting made for them, and its generated-map binding. */
type TerrainEntry = {
  readonly alphas: DataTexture[];
  readonly baked: MeshStandardNodeMaterial;
  readonly dynamic: MeshStandardNodeMaterial;
  readonly maps: MaterialMapTarget;
  /** The packed maps bound now. */
  pack: TerrainMapPack | undefined;
  /** The weights as one array (built when maps first bind). */
  weights: DataArrayTexture | undefined;
};

/** The terrain's alpha maps as one array texture, one layer per material (as `terrain-material.ts` stores them). */
const terrainWeightArray = (alphas: readonly Uint8Array[]) => {
  const texels = 256 * 256;
  const data = new Uint8Array(texels * Math.max(1, alphas.length));
  for (const [layer, alpha] of alphas.entries())
    data.set(alpha, layer * texels);
  const map = new DataArrayTexture(data, 256, 256, Math.max(1, alphas.length));
  map.format = RedFormat;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
};

/**
 * The terrain's mapped surface from the pack: each drawn layer's normal, height and roughness weighted like its colour
 * (a layer without a map reads neutral), the normal perturbed then bumped over the tiling.
 * @param pack the packed maps
 * @param drawn the drawn layers
 * @param weightOf a layer's weight
 * @param tiled the terrain's tiling UV
 * @returns the mapped view normal and the roughness, each when some layer has that map
 */
const packedTerrainSurface = (
  pack: TerrainMapPack,
  drawn: readonly { readonly layer: number }[],
  weightOf: (layer: number) => Node<'float'>,
  tiled: Node<'vec2'>
) => {
  let normalSum: Node<'vec3'> = vec3(0);
  let heightSum: Node<'float'> = float(0);
  let roughSum: Node<'float'> = float(0);
  for (const { layer } of drawn) {
    const weight = weightOf(layer);
    normalSum = normalSum.add(
      texture(pack.texture, tiled).depth(int(layer)).rgb.mul(weight)
    );
    const scalars = texture(pack.texture, tiled).depth(int(pack.count + layer));
    heightSum = heightSum.add(scalars.r.mul(weight));
    roughSum = roughSum.add(scalars.g.mul(weight));
  }
  const geometric = geometricNormalView();
  const perturbed = pack.has.normal
    ? perturbByNormalMap(geometric, tiled, normalSum)
    : geometric;
  return {
    normal: pack.has.height
      ? bumpByHeight(perturbed, heightSum)
      : pack.has.normal
        ? perturbed
        : undefined,
    roughness: pack.has.roughness ? roughSum : undefined
  };
};

/** Every material of a mesh, whether it has one or several. */
const materialsOf = (mesh: Mesh): readonly Material[] =>
  Array.isArray(mesh.material) ? mesh.material : [mesh.material];

/** Creates the scene lighting over a renderer. Shadows start off; no light casts and no object receives. */
export const createSceneLighting = (
  renderer: WebGPURenderer,
  desc: LightingDesc
) => {
  const sun = new DirectionalLight(new Color().setRGB(...desc.color), 1);
  const ambient = new AmbientLight(new Color().setRGB(...desc.ambient), 1);
  // The real-time model's ambient (T-453): sky = the mission's ambient, ground = a share of it. In the scene only while
  // the model is `realtime`, so the Classic light set (and every Classic shader key) is exactly today's.
  const hemisphere = new HemisphereLight(
    new Color().setRGB(...desc.ambient),
    new Color()
      .setRGB(...desc.ambient)
      .multiplyScalar(desc.groundShare ?? REALTIME_GROUND_SHARE),
    REALTIME_LIGHT_INTENSITY * activeLook.ambient
  );
  /** Whether the interim hemisphere lights the real-time model (off while the Modern sky ambient feeds `getGI`). */
  let hemisphereOn = true;

  hemisphere.name = 'realtime-ambient';
  /** The lighting model every lighting-aware material reads when it builds its shader. */
  let model: LightingModelId = 'baked';
  /** Materials whose shader depends on the model: rebuilt on a model change, forgotten when disposed. */
  const modelMaterials = new Set<Material>();
  const registered = new Map<Object3D, ShadowRole>();
  const terrainMaterials = new Map<Mesh, TerrainEntry>();
  // The terrain's generated maps are packed on the GPU (`terrain-map-pack.ts`); none without a drawing renderer.
  const packTerrainMaps = createTerrainMapPacker(renderer);
  /** The lit world materials that can take generated maps, with their unbind from the current binder. */
  const mapTargets = new Map<MaterialMapTarget, (() => void) | undefined>();
  let mapBinder: MaterialMapBinder | undefined;
  let shadows = false;
  let disposed = false;
  /** The terrain's lightmap for the ground colour under dynamic shapes; set by `applyTerrainLightmap`. */
  let ground: GroundLightmap | undefined;
  /** The interior ground probe (T-288): the vertex colour under a shape standing on an interior, else `undefined`. */
  let interiorProbe:
    ((from: Vector3) => Readonly<GroundHit> | undefined) | undefined;

  /** The terrain's height at a Torque (x, y), for the ambient ray (`getLightingAmbientColor`, T-284). */
  let terrainHeight: ((x: number, y: number) => number) | undefined;
  const ambientActors = new Map<Object3D, AmbientActor>();
  // The frame's local light submissions (T-463): producers write here; the Modern local lights read and clear it. While
  // its `active` flag is false (Shadow quality `classic`) producers keep the Classic lights and submit nothing.
  const localLights = createLocalLightSink();
  const rayStart = new Vector3();
  const rayGround = { b: 0, g: 0, r: 0 };

  /**
   * `SceneObject::getLightingAmbientColor` for an ambient `Actor` (`bin:0x5fef40`): a ray from the world-box centre 100
   * units down against interiors and terrain (mask 0xc); a hit sets the colour, a miss keeps the last one (0.5 from the
   * constructor `bin:0x5fd9c0`), and the call returns 1 either way. It runs only while the dirty byte is set.
   */
  const refreshAmbient = (holder: Object3D, actor: AmbientActor) => {
    actor.dirty = false;
    rayStart.copy(actor.centre).applyMatrix4(holder.matrixWorld);

    const hit = interiorProbe?.(rayStart);

    if (hit !== undefined) {
      actor.colour.set(hit.r, hit.g, hit.b);

      return;
    }

    if (
      ground !== undefined &&
      terrainHeight !== undefined &&
      terrainInReach(rayStart.y, terrainHeight(rayStart.x, -rayStart.z))
    ) {
      groundColorInto(ground, rayStart.x, -rayStart.z, rayGround);
      actor.colour.set(rayGround.r, rayGround.g, rayGround.b);
    }
  };

  /** The ambient actor an object belongs to (itself or the nearest registered ancestor), if any. */
  const ambientActorOf = (object: Object3D) => {
    let node: null | Object3D = object;

    while (node !== null) {
      const actor = ambientActors.get(node);

      if (actor !== undefined) {
        if (actor.dirty) refreshAmbient(node, actor);

        return actor;
      }

      node = node.parent;
    }

    return undefined;
  };

  const [x, y, z] = desc.direction;
  sun.position.set(-x, -z, y);

  // T-467 round 4 (ADR 0057): the map's own sun, the mission's sun as `setSunLight` last set it, and the direction the
  // light travels now: the mission's under `baked`, the look's Modern sun under `realtime`. Everything that lights from
  // the sun reads `sun.position` or `liveSunDirection`, so the cascades, the static sun shadow, the probes, the sky
  // ambient, the liquids, the volumetrics, the flare and the projected shadows follow one direction.
  const mapSunDirection: readonly [number, number, number] = [x, y, z];
  const leverSunDirection: [number, number, number] = [x, y, z];
  const liveSunDirection: [number, number, number] = [x, y, z];

  /** Points the sun along the model's direction (on a change only: the ambient rebakes when the sun moves). */
  // spec: docs/modern-rendering/reference-frame.md#look-calibration
  const applySunDirection = () => {
    if (model === 'realtime') {
      modernSunInto(
        liveSunDirection,
        mapSunDirection,
        leverSunDirection,
        activeLook
      );
    } else {
      liveSunDirection[0] = leverSunDirection[0];
      liveSunDirection[1] = leverSunDirection[1];
      liveSunDirection[2] = leverSunDirection[2];
    }

    const [lx, ly, lz] = liveSunDirection;

    sun.position.set(-lx, -lz, ly);
    sunToLight.value.set(-lx, -lz, ly).normalize();
  };

  // T-467: the mission's sun colour (as `setSunLight` last set it) and the Modern look last applied over it. The
  // real-time model lights with `realtimeSunColourInto( mission, look )`; the baked model keeps the mission's exactly.
  const missionSun: [number, number, number] = [...desc.color];
  const realtimeSun: [number, number, number] = [0, 0, 0];
  /** The `activeLook.version` the sun colour was last set from (-1: never). */
  let lookApplied = -1;

  /** Sets the sun light's colour for the model: the mission's under `baked`, the Modern look's under `realtime`. */
  // spec: docs/modern-rendering/reference-frame.md#look-calibration
  const applySunColour = () => {
    if (model === 'realtime') {
      saturatedInto(
        realtimeSun,
        missionSun,
        activeLook.sunSaturation,
        activeLook.sunGain
      );
      sun.color.setRGB(...realtimeSun);
    } else {
      sun.color.setRGB(...missionSun);
    }
    lookApplied = activeLook.version;
  };

  // The sun and ambient terms of the DTS shading as uniforms (the dev inspector moves them through `setSunLight`); the
  // start values are the mission's, so the shader result is the same as with constants.
  const sunToLight = uniform(new Vector3(-x, -z, y).normalize());
  const sunColorNode = uniform(new Vector3(...desc.color));
  const ambientColorNode = uniform(new Vector3(...desc.ambient));
  // The generated maps' sun (`material-map-nodes.ts`): built on first use, shared by every mapped material.
  let mapSun: MaterialMapSun | undefined;
  /** The sun as the mapped materials shade with it. */
  const materialMapSun = (): MaterialMapSun => {
    mapSun ??= {
      radiance: uniform(sun.color).mul(
        uniform(sun.intensity).onRenderUpdate(() => sun.intensity)
      ),
      view: cameraViewMatrix.mul(vec4(sunToLight, 0)).xyz.normalize()
    };
    return mapSun;
  };

  // Vector lights are attenuated by one minus the mean ambient (`lightManager.cc`, `installGLLight`).
  const attenuationNode = uniform(
    1 - (desc.ambient[0] + desc.ambient[1] + desc.ambient[2]) / 3
  );

  /**
   * Fixed-function directional lighting of a DTS vertex (`bin:0x5cc680`, stock lightManager.cc). A vertex whose stored
   * normal is zero takes no diffuse (`dtsDiffuse`, T-301).
   */
  const shapeColor = () => {
    const diffuse = vertexStage(
      max(normalWorld.dot(sunToLight), 0).mul(dtsDiffuse())
    );
    const light = ambientColorNode
      .add(sunColorNode.mul(attenuationNode).mul(diffuse))
      .clamp(0, 1);
    const encoded = sRGBTransferOETF(diffuseColor.rgb) as Node<'vec3'>;
    // Unit 0's combiner at every shape draw is `GL_COMBINE`, `GL_MODULATE` of texture and lit colour, `GL_RGB_SCALE` 2.0
    // (read live, T-107 attempt 2; set by `bin:0x65c570` at the end of `bin:0x633b10`), saturating at 1.
    const result = sRGBTransferEOTF(
      encoded.mul(light).mul(SHAPE_TEXENV_RGB_SCALE).clamp(0, 1)
    ) as Node<'vec3'>;
    return result;
  };

  /**
   * The light of a player and the image it mounts (T-107): `X * (0.2 + 0.8 * max(N.L, 0))` with `X` the lightmap
   * colour under the object (`shape-light.ts`), times `SHAPE_TEXENV_RGB_SCALE`. Without a lightmap the shape gets the sun's
   * stock vector light, which is what the original installs for an object with no ground under it.
   */
  const dynamicShapeColor = () => {
    const groundColor = uniform(new Vector3(1, 1, 1));
    const lit = uniform(0);
    const position = new Vector3();

    groundColor.onObjectUpdate(({ object }) => {
      if (object === null) {
        lit.value = 0;

        return;
      }

      // An ambient `Actor` is lit from its cached ray result, recomputed only when its transform changed (T-284).
      const actor =
        ambientActors.size === 0 ? undefined : ambientActorOf(object);

      if (actor !== undefined) {
        groundColor.value.copy(actor.colour);
        lit.value = 1;

        return;
      }

      // The scene is (x, z, -y) of Torque (`render-kit/interpolation.ts` `toScene`).
      // `matrixWorld` is current inside a render (the scene's update ran), so no `updateWorldMatrix` is needed (T-330).
      // Field stores from the matrix, not `setFromMatrixPosition`: no call that could box the doubles (T-360, P2).
      const world = object.matrixWorld.elements;

      position.x = world[12];
      position.y = world[13];
      position.z = world[14];

      // T-535: a bot's body is drawn moved under its holder by the ground drop; the original lights a player from its own
      // position (the box, `docs/research/bot-animation.md` "Where the body is drawn"), so the probe starts where the
      // simulation puts the body: the pivot's offset, along the holder's up, is taken back out. Lowered, the mesh origin
      // fell under an interior floor and the probe missed it (deadcolony-interior-bda drawn dark).
      for (let node = object.parent; node !== null; node = node.parent) {
        if (node.userData[GROUND_DROP_PIVOT] !== true) continue;

        const holder = node.parent?.matrixWorld.elements;
        const lift = node.position.y;

        if (holder !== undefined) {
          position.x = position.x - holder[4] * lift;
          position.y = position.y - holder[5] * lift;
          position.z = position.z - holder[6] * lift;
        }
        break;
      }

      const hit = interiorProbe?.(position);

      const colour = groundColor.value;

      if (hit !== undefined) {
        colour.x = hit.r;
        colour.y = hit.g;
        colour.z = hit.b;
        lit.value = 1;

        return;
      }

      if (ground === undefined) {
        lit.value = 0;

        return;
      }

      groundColorAtSceneInto(ground, position, rayGround);
      colour.x = rayGround.r;
      colour.y = rayGround.g;
      colour.z = rayGround.b;
      lit.value = 1;
    });

    const diffuse = vertexStage(
      max(normalWorld.dot(sunToLight), 0).mul(dtsDiffuse())
    );
    const fromGround = groundColor.mul(
      diffuse.mul(SHAPE_LIGHT_DIFFUSE_SHARE).add(SHAPE_LIGHT_AMBIENT_SHARE)
    );
    const fromSun = ambientColorNode.add(
      sunColorNode.mul(attenuationNode).mul(diffuse)
    );
    // An interior's vertex colour is the same `X`: the binary's `installLights` (`bin:0x65bbb0`) has no interior branch.
    const light = lit.greaterThan(0.5).select(fromGround, fromSun).clamp(0, 1);
    const encoded = sRGBTransferOETF(diffuseColor.rgb) as Node<'vec3'>;

    return sRGBTransferEOTF(
      encoded.mul(light).mul(SHAPE_TEXENV_RGB_SCALE).clamp(0, 1)
    ) as Node<'vec3'>;
  };

  /** Modulates the terrain texture with its baked RGB5551 lumels (`blender.cc:680-795`). */
  const applyTerrainLightmap = (
    mesh: Mesh,
    map: Texture,
    alphas: readonly Uint8Array[],
    layers: readonly Texture[],
    detail?: TerrainDetailInput,
    projectedShadow?: Node<'vec3'>
  ) => {
    const previous = terrainMaterials.get(mesh);
    if (previous !== undefined) {
      untrackMaterialMaps(previous.maps);
      previous.pack?.dispose();
      previous.weights?.dispose();
      if (mesh.material === previous.baked) mesh.material = previous.dynamic;
      previous.baked.dispose();
      for (const alpha of previous.alphas) alpha.dispose();
      terrainMaterials.delete(mesh);
    }
    const source = mesh.material;
    if (
      !(source instanceof MeshStandardNodeMaterial) ||
      source.colorNode === null
    ) {
      throw new Error(
        'terrain requires one standard node material with a colour graph'
      );
    }
    const lumels = readLumels(map.image);

    ground =
      lumels === undefined
        ? undefined
        : {
            // `createTerrainMesh` places the mesh at (origin x, 0, -origin y) (`terrain-factory.ts`).
            origin: [mesh.position.x, -mesh.position.z],
            squareSize: detail?.squareSize ?? 8,
            v5: lumels
          };
    map.colorSpace = NoColorSpace;
    map.flipY = false;
    map.wrapS = RepeatWrapping;
    map.wrapT = RepeatWrapping;
    map.magFilter = LinearFilter;
    map.minFilter = LinearFilter;
    map.generateMipmaps = false;
    map.needsUpdate = true;
    const alphaTextures: DataTexture[] = [];
    const material = new MeshStandardNodeMaterial();
    material.lights = false;
    const coords = uv()
      .sub(vec2(0.5 / 256))
      .add(vec2(0.5 / 512));
    const baked = texture(map, coords).rgb.mul(TERRAIN_LUMEL_SCALE);
    // The mesh UV sits on texel centres so the alpha maps line up with the vertices; the material tiles start at the
    // square's corner, eight squares per repeat (`blender.cc:925-945`, `bin:0x602a46`: `(x & 7) << texelsLog2`).
    const tiled = uv()
      .sub(vec2(0.5 / 256))
      .mul(32);
    /** Each drawn layer: its index, its weight map and that map's sampled weight, and its encoded colour. */
    const drawn: {
      readonly encoded: Node<'vec3'>;
      readonly layer: number;
      readonly weight: Node<'float'>;
    }[] = [];
    for (const [index, alpha] of alphas.entries()) {
      const layer = layers[index];
      if (layer === undefined) continue;
      const alphaMap = new DataTexture(
        alpha,
        256,
        256,
        RedFormat,
        UnsignedByteType
      );
      alphaTextures.push(alphaMap);
      alphaMap.wrapS = RepeatWrapping;
      alphaMap.wrapT = RepeatWrapping;
      alphaMap.magFilter = LinearFilter;
      alphaMap.minFilter = LinearFilter;
      alphaMap.needsUpdate = true;
      const layerUv =
        'isCompressedTexture' in layer && layer.isCompressedTexture === true
          ? tiled
          : vec2(tiled.x, float(1).sub(tiled.y));
      drawn.push({
        encoded: sRGBTransferOETF(texture(layer, layerUv).rgb) as Node<'vec3'>,
        layer: index,
        weight: texture(alphaMap, uv()).r
      });
    }
    const factor =
      detail === undefined ? undefined : terrainDetailFactor(detail);
    /** The baked colour from the drawn layers, each weighted by `weightOf`. */
    const bakedColourWith = (
      weightOf: (layer: number, sampled: Node<'float'>) => Node<'float'>
    ) => {
      let encoded: Node<'vec3'> = vec3(0);
      for (const { encoded: layerEncoded, layer, weight } of drawn)
        encoded = encoded.add(layerEncoded.mul(weightOf(layer, weight)));
      // The detail pass blends over the lit base colour, after its 8-bit clamp (`terrRender.cc`, T-099).
      const lit = encoded
        .mul(baked)
        .mul(255 / 8)
        .sub(0.5)
        .clamp(0, 31)
        .div(31);
      const detailed = factor === undefined ? lit : lit.mul(factor).clamp(0, 1);

      // The projected shadows draw after the terrain's passes and multiply the framebuffer, `GL_ZERO, GL_ONE_MINUS_SRC_COLOR`
      // (`shadow.cc:Shadow::render`), so the factor `1 - shadow` scales the encoded colour (T-216).
      return sRGBTransferEOTF(
        projectedShadow === undefined ? detailed : detailed.mul(projectedShadow)
      ) as Node<'vec3'>;
    };
    const bakedColour = bakedColourWith((_, sampled) => sampled);
    material.colorNode = bakedColour;
    const authoredNormal = source.normalNode;
    const authoredRoughness = source.roughnessNode;
    const authoredSpecular =
      source instanceof TerrainMaterial ? source.sunSpecular : undefined;
    const authored = authoredChannelsOf(source);
    /** The weights as one array texture (built when maps first bind): one sampler, where each layer's map costs one. */
    let weightArray: DataArrayTexture | undefined;
    /** The dynamic material's own weight array (`terrain-material.ts`), else the baked one's. */
    const dynamicWeights = () =>
      (source.userData as { terrainWeights?: DataArrayTexture })
        .terrainWeights ?? (weightArray ??= terrainWeightArray(alphas));
    const entry: TerrainEntry = {
      alphas: alphaTextures,
      baked: material,
      dynamic: source,
      maps: {
        /** Binds the generated maps (none: the authored materials); see `bindTerrainMaps`. */
        applyMaterialMaps: (mapLayers) => {
          entry.pack?.dispose();
          entry.pack = undefined;
          material.colorNode = bakedColour;
          source.normalNode = authoredNormal;
          source.roughnessNode = authoredRoughness;
          if (source instanceof TerrainMaterial)
            source.sunSpecular = authoredSpecular;
          const pack =
            mapLayers === undefined
              ? undefined
              : packTerrainMaps?.(mapLayers, layers.length);
          if (pack !== undefined) {
            entry.pack = pack;
            weightArray ??= terrainWeightArray(alphas);
            entry.weights = weightArray;
            const bakedWeights = weightArray;
            const dynamicArray = dynamicWeights();
            /** A layer's weight read from an array texture. */
            const fromArray = (array: DataArrayTexture) => (layer: number) =>
              texture(array, uv()).depth(int(layer)).r;
            const sunNodes = materialMapSun();
            const geometric = geometricNormalView();
            const bakedSurface = packedTerrainSurface(
              pack,
              drawn,
              fromArray(bakedWeights),
              tiled
            );
            let colour: Node<'vec3'> = bakedColourWith(fromArray(bakedWeights));
            if (bakedSurface.normal !== undefined)
              colour = colour.mul(
                reliefFactor(bakedSurface.normal, geometric, sunNodes.view)
              );
            if (bakedSurface.roughness !== undefined)
              colour = colour.add(
                sunSpecular(
                  bakedSurface.normal ?? geometric,
                  bakedSurface.roughness,
                  sunNodes.view,
                  sunNodes.radiance
                )
              );
            material.colorNode = colour;
            const dynamicSurface = packedTerrainSurface(
              pack,
              drawn,
              fromArray(dynamicArray),
              tiled
            );
            if (dynamicSurface.normal !== undefined)
              source.normalNode = dynamicSurface.normal;
            if (dynamicSurface.roughness !== undefined) {
              source.roughnessNode = dynamicSurface.roughness;
              if (source instanceof TerrainMaterial)
                source.sunSpecular = sunSpecular;
            }
          }
          material.needsUpdate = true;
          source.needsUpdate = true;
        },
        /** The channels the terrain material authored. */
        authoredMapChannels: () => authored,
        /** The terrain's colour layers, by material index. */
        materialMapBases: () => layers
      },
      pack: undefined,
      weights: undefined
    };
    if (factor !== undefined) {
      // The dynamic material retains three.js lighting; detail modulates its diffuse input in the encoded domain.
      const sourceEncoded = sRGBTransferOETF(source.colorNode) as Node<'vec3'>;
      source.colorNode = sRGBTransferEOTF(
        sourceEncoded.mul(factor).clamp(0, 1)
      ) as Node<'vec3'>;
    }
    terrainMaterials.set(mesh, entry);
    mesh.material = shadows || model === 'realtime' ? source : material;
    trackMaterialMaps(entry.maps);
  };

  /**
   * Registers a lit world material (or the terrain's layers) for generated maps: bound now when the scene has a binder,
   * else when one is set. Unlit HUD, particle and effect materials never register.
   */
  // spec: docs/specs/game/engine/scene-levers.md#generated-material-maps
  function trackMaterialMaps(target: MaterialMapTarget) {
    if (disposed || mapTargets.has(target)) return;
    mapTargets.set(target, mapBinder?.bind(target));
  }

  /** Forgets a target and frees the maps it held (its material was disposed or replaced). */
  function untrackMaterialMaps(target: MaterialMapTarget) {
    if (!mapTargets.has(target)) return;
    const unbind = mapTargets.get(target);
    mapTargets.delete(target);
    unbind?.();
  }

  /** Sets the scene's binder (the scene's `WorldTextures.materialMaps`), or none; every target re-binds. */
  const setMaterialMapBinder = (binder: MaterialMapBinder | undefined) => {
    if (binder === mapBinder) return;
    mapBinder = binder;
    for (const [target, unbind] of mapTargets) {
      unbind?.();
      mapTargets.set(target, binder?.bind(target));
    }
  };

  /** Sets the shadow flags of every mesh under `root`; off means no mesh casts or receives. */
  const apply = (root: Object3D, role: ShadowRole) => {
    root.traverse((node) => {
      if (!('isMesh' in node)) {
        return;
      }

      const mesh = node as Mesh;
      const shadowless = mesh.userData[SHADOWLESS] === true;

      const materials = materialsOf(mesh);

      // DTS glow cards (including NovaGun's lenz quad) add light across a textured rectangle.
      // Only geometry with a light-blocking material belongs in the sun's depth map.
      const cast =
        shadows &&
        role.cast &&
        !shadowless &&
        materials.some((material) => material.blending !== AdditiveBlending);
      const receive = shadows && role.receive && !shadowless;

      // T-552: a mesh whose flags already hold (a pooled view registered again, a shared material's other users) leaves
      // its compiled materials alone: bumping a shared material's version on every registered shot, item and bot made the
      // renderer re-check every render object that uses it.
      if (mesh.castShadow === cast && mesh.receiveShadow === receive) {
        return;
      }

      mesh.castShadow = cast;
      mesh.receiveShadow = receive;

      for (const material of materials) {
        // The shadow nodes are part of the compiled pipeline, so a flag that flips at run time needs a rebuild.
        material.needsUpdate = true;
      }
    });
  };

  /** Registers a caster and receiver root. The flags apply to the meshes under it now, and again on `setShadows`. */
  const register = (root: Object3D, role: ShadowRole) => {
    registered.set(root, role);

    if (shadows) {
      apply(root, role);
    }
  };

  /** Switches real-time shadows on or off for the renderer, the sun and every registered root. */
  const setShadows = (enabled: boolean) => {
    shadows = enabled;
    for (const [mesh, material] of terrainMaterials) {
      mesh.material =
        enabled || model === 'realtime' ? material.dynamic : material.baked;
    }
    renderer.shadowMap.enabled = enabled;
    sun.castShadow = enabled;

    for (const [root, role] of registered) {
      apply(root, role);
    }
  };

  /** Rebuilds every lighting-aware material's shader (a frame boundary, never per frame). */
  const rebuildModelMaterials = () => {
    for (const material of modelMaterials) material.needsUpdate = true;
  };

  /**
   * Switches the lighting model of every material (lighting-shadows.md, "Reasoning"; T-453). `realtime`: the terrain
   * takes its lit material (the baked lightmap off), the shapes and interiors build three.js's lighting with
   * `RealtimeLambertModel` instead of the baked terms, the sun and the hemisphere ambient light at
   * {@link REALTIME_LIGHT_INTENSITY}, and the flat ambient gives nothing. `baked` puts back exactly today's lights,
   * materials and order. The hemisphere joins the sun's parent, so the scene must already hold the lights.
   */
  // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
  const setModel = (next: LightingModelId) => {
    if (next === model) return;
    model = next;

    const realtime = next === 'realtime';

    for (const [mesh, material] of terrainMaterials) {
      mesh.material = shadows || realtime ? material.dynamic : material.baked;
    }

    sun.intensity = realtime ? REALTIME_LIGHT_INTENSITY : 1;
    applySunColour();
    applySunDirection();
    ambient.intensity = realtime ? 0 : 1;
    if (realtime) sun.parent?.add(hemisphere);
    else hemisphere.removeFromParent();
    rebuildModelMaterials();
  };

  /** The state a test reads: the single sun and whether shadows are on (and the model, once it is not Classic's). */
  const describe = () => ({
    ambient: { intensity: ambient.intensity },
    registered: registered.size,
    shadows: { enabled: shadows, rendererEnabled: renderer.shadowMap.enabled },
    sun: { castShadow: sun.castShadow, intensity: sun.intensity },
    // Listed only away from Classic, so the Classic description is unchanged (as `lightingContributions`).
    ...(model === 'realtime'
      ? {
          model: {
            ambient: 'hemisphere',
            bakedTerm: false,
            id: model,
            materials: modelMaterials.size
          }
        }
      : {})
  });

  return {
    /** The colour `X` an ambient actor is lit with now (recomputed first when dirty); `undefined` when not registered. */
    ambientColour: (holder: Object3D): Readonly<Vector3> | undefined =>
      ambientActorOf(holder)?.colour,
    applyTerrainLightmap,
    describe,
    /** Releases the materials and alpha textures created by the lighting seam. */
    dispose: () => {
      if (disposed) return;
      for (const unbind of mapTargets.values()) unbind?.();
      mapTargets.clear();
      mapBinder = undefined;
      disposed = true;
      for (const [mesh, entry] of terrainMaterials) {
        if (mesh.material === entry.baked) mesh.material = entry.dynamic;
        entry.baked.dispose();
        for (const alpha of entry.alphas) alpha.dispose();
        entry.pack?.dispose();
        entry.weights?.dispose();
      }
      terrainMaterials.clear();
      registered.clear();
      ground = undefined;
      interiorProbe = undefined;
      terrainHeight = undefined;
      ambientActors.clear();
      modelMaterials.clear();
      ambient.removeFromParent();
      hemisphere.removeFromParent();
      hemisphere.dispose();
      sun.removeFromParent();
      sun.dispose();
    },
    dynamicShapeColor,
    /**
     * The light's travel direction now (Torque axes, updated in place): the mission's under the baked model, the Modern
     * look's sun under the real-time one (ADR 0057). The sun flare and the projected shadows read it each frame.
     */
    liveSunDirection: liveSunDirection as readonly [number, number, number],
    /**
     * The frame's local light submissions (T-463, lighting-shadows.md "Local lights as built"): the effects and items
     * submit their lights here while `active`, and keep the Classic lights otherwise.
     */
    // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
    localLights,
    /**
     * Marks the ambient actor `holder` dirty: its transform changed (`SceneObject::setTransform`, stock
     * `sceneObject.cc:577`), so the next draw casts its ray again. A holder that is not registered is ignored.
     */
    markAmbientDirty: (holder: Object3D) => {
      const actor = ambientActors.get(holder);

      if (actor !== undefined) actor.dirty = true;
    },
    /** The sun the generated maps shade with (`material-map-nodes.ts`). */
    materialMapSun,
    /** The mission's ambient colour now (the `sky` levers move it): the level the Modern sky ambient anchors to (T-458). */
    missionAmbient: (): Readonly<Color> => ambient.color,
    /** The lighting model the materials build with now (`baked` until a setting asks for `realtime`). */
    model: () => model,
    /** The lights to add to the scene: the ambient light and the sun. */
    objects: [ambient, sun] satisfies Object3D[],
    /** Counts the lights and disposable terrain resources owned by this lighting seam. */
    ownedResources: () => {
      let count = disposed ? 0 : 2;
      for (const entry of terrainMaterials.values())
        count += 1 + entry.alphas.length;
      return count;
    },
    register,
    /**
     * Registers an ambient `Actor` (a whale, the blimp): the shapes under `holder` light from the ray of its world-box
     * centre, `centre` being that centre in the holder's space. The colour starts at the constructor's 0.5.
     */
    registerAmbientActor: (holder: Object3D, centre: Vector3) => {
      ambientActors.set(holder, {
        centre: centre.clone(),
        colour: new Vector3(
          NO_GROUND_AMBIENT,
          NO_GROUND_AMBIENT,
          NO_GROUND_AMBIENT
        ),
        dirty: true
      });
    },
    /** Sets (or clears) the interior ground probe the dynamic shapes read (T-288); the caller owns the probe's data. */
    setInteriorProbe: (probe: typeof interiorProbe) => {
      interiorProbe = probe;
      for (const actor of ambientActors.values()) actor.dirty = true;
    },
    /** Sets the scene's generated-map binder (none: every target keeps or returns to its authored shader). */
    setMaterialMapBinder,
    setModel,
    /**
     * T-458: whether the interim hemisphere lights the real-time model. The Modern sky ambient (`ambient.ts`) turns it
     * off (intensity 0, so no light set change rebuilds a material) while it feeds the ambient through the `lighting`
     * seam's `getGI`, and back on when it goes.
     */
    setRealtimeHemisphere: (enabled: boolean) => {
      hemisphereOn = enabled;
      hemisphere.intensity = enabled
        ? REALTIME_LIGHT_INTENSITY * activeLook.ambient
        : 0;
    },
    setShadows,
    /**
     * Dev inspector only: moves the sun's colour and direction (Torque travel direction) and the ambient term. The
     * DTS shading and the lights follow (the real-time hemisphere too); the terrain's baked lightmap and the water's
     * specular do not.
     */
    setSunLight: (light: LightingDesc) => {
      leverSunDirection[0] = light.direction[0];
      leverSunDirection[1] = light.direction[1];
      leverSunDirection[2] = light.direction[2];
      applySunDirection();
      sunColorNode.value.set(...light.color);
      ambientColorNode.value.set(...light.ambient);
      attenuationNode.value =
        1 - (light.ambient[0] + light.ambient[1] + light.ambient[2]) / 3;
      missionSun[0] = light.color[0];
      missionSun[1] = light.color[1];
      missionSun[2] = light.color[2];
      applySunColour();
      ambient.color.setRGB(...light.ambient);
      hemisphere.color.setRGB(...light.ambient);
      hemisphere.groundColor
        .setRGB(...light.ambient)
        .multiplyScalar(light.groundShare ?? REALTIME_GROUND_SHARE);
    },
    /** Sets (or clears) the terrain height the ambient ray tests against; the caller owns the data. */
    setTerrainHeight: (height: typeof terrainHeight) => {
      terrainHeight = height;
      for (const actor of ambientActors.values()) actor.dirty = true;
    },
    shapeColor,
    sun,
    /** The mission's light travel direction in Torque coordinates, consumed by the Classic water. */
    sunDirection: desc.direction,
    /**
     * T-467: once per frame, before anything reads the sun: re-applies the Modern sun look when a `look` lever moved
     * (two compares; nothing allocated). The baked model never reads the look.
     */
    // spec: docs/modern-rendering/reference-frame.md#look-calibration
    syncLook: () => {
      syncActiveLook();
      if (activeLook.version !== lookApplied) {
        applySunColour();
        applySunDirection();
      }
      // Written only on a change: a double stored into the light's field every frame boxed in the all-classic match
      // (T-466 allocation gate).
      const intensity = REALTIME_LIGHT_INTENSITY * activeLook.ambient;

      if (hemisphereOn && hemisphere.intensity !== intensity) {
        hemisphere.intensity = intensity;
      }
    },
    /** Registers a lit world material for generated maps (`trackMaterialMaps`). */
    trackMaterialMaps,
    /**
     * Registers a material whose shader reads {@link model} (a shape's, an interior's): a model change rebuilds it, and
     * its own `dispose` forgets it.
     */
    trackModelMaterial: (material: Material) => {
      if (modelMaterials.has(material)) return;
      modelMaterials.add(material);
      material.addEventListener('dispose', () => {
        modelMaterials.delete(material);
      });
    },
    /** Forgets a registered root (an entity that left the match), so the lighting does not keep it alive. */
    unregister: (root: Object3D) => {
      registered.delete(root);
    },
    /** Forgets an ambient actor registered by `registerAmbientActor`. */
    unregisterAmbientActor: (holder: Object3D) => {
      ambientActors.delete(holder);
    },
    /** Forgets a material map target and frees its maps. */
    untrackMaterialMaps
  };
};

/** The scene lighting: the success value of {@link createSceneLighting}. */
export type SceneLighting = ReturnType<typeof createSceneLighting>;
