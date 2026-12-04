import { materialColor, texture, uniform, uv, vec3 } from 'three/tsl';
import {
  AddEquation,
  AdditiveBlending,
  CustomBlending,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type NodeBuilder,
  NodeMaterial,
  NormalBlending,
  type Object3D,
  OneMinusSrcColorFactor,
  SkinnedMesh,
  type Texture,
  ZeroFactor
} from 'three/webgpu';

import type {
  MaterialMapChannel,
  MaterialMapLayer,
  MaterialMapTarget
} from '../../engine/textures/material-maps.ts';
import type { SceneLighting } from '../stack/scene-lighting.ts';

import {
  authoredChannelsOf,
  bumpByHeight,
  geometricNormalView,
  perturbByNormalMap,
  reliefFactor,
  sunSpecular
} from '../stack/material-map-nodes.ts';
import {
  materialReflectionKey,
  trackReflectiveMaterial,
  withMaterialReflection
} from '../stack/material-reflection.ts';
import {
  RealtimeLambertModel,
  sunVisibility
} from '../stack/realtime-lambert.ts';
import { maskDetailFade, shareDetailFadeCell } from './detail-fade.ts';

/** The nodes a bound generated-map layer adds to a material (`material-map-nodes.ts`). */
export type MappedSurface = Readonly<{
  /** The cache key part: the bound maps' texture ids. */
  key: string;
  /** The mapped view normal, when a normal or height map is bound. */
  normal: Node<'vec3'> | undefined;
  /** The roughness, when a roughness map is bound. */
  roughness: Node<'float'> | undefined;
}>;

/** `dynamic`: a player and the image it mounts (ground-lit, T-107); `static`: mission statics and scene objects (T-093). */
export type ShapeKind = 'dynamic' | 'static';

/**
 * The nodes of one bound layer over the base texture's UV: the normal-mapped then bumped view normal, and the roughness.
 * @param layer the bound maps
 * @param base the base colour texture whose UV channel and live texture transform address the maps, or null for raw UV0
 * @returns the surface, or undefined when nothing is bound
 */
export const mappedSurface = (
  layer: MaterialMapLayer | undefined,
  base: null | Texture | undefined
): MappedSurface | undefined => {
  if (layer === undefined) return undefined;
  const { height, normal, roughness } = layer;
  if (height === undefined && normal === undefined && roughness === undefined)
    return undefined;
  const channel = uv(base?.channel ?? 0);
  // Match three r187 TextureNode.getTransformedUV, including authored matrices and animated texture transforms.
  const coords = base
    ? uniform(base.matrix)
        .onObjectUpdate(() => {
          if (base.matrixAutoUpdate) base.updateMatrix();
          return base.matrix;
        })
        .mul(vec3(channel, 1)).xy
    : channel;
  const geometric = geometricNormalView();
  const perturbed =
    normal === undefined
      ? geometric
      : perturbByNormalMap(geometric, coords, texture(normal, coords).rgb);
  const mapped =
    height === undefined
      ? normal === undefined
        ? undefined
        : perturbed
      : bumpByHeight(perturbed, texture(height, coords).r);
  return {
    key: `:maps-${String(normal?.id)}-${String(height?.id)}-${String(roughness?.id)}`,
    normal: mapped,
    roughness:
      roughness === undefined ? undefined : texture(roughness, coords).r
  };
};

/**
 * Adds a bound layer's shading to a lit colour (linear): the baked model's relief factor for a mapped normal (the
 * real-time model already lights the mapped normal), and the sun's roughness lobe (shadowed by the real-time sun's
 * visibility).
 * @param lit the lit colour
 * @param surface the bound surface
 * @param sun the scene sun's nodes
 * @param realtime whether the real-time model lights the material
 * @returns the shaded colour
 */
export const shadeMappedSurface = (
  lit: Node<'vec3'>,
  surface: MappedSurface | undefined,
  sun: ReturnType<SceneLighting['materialMapSun']>,
  realtime: boolean
): Node<'vec3'> => {
  if (surface === undefined) return lit;
  const geometric = geometricNormalView();
  const normal = surface.normal ?? geometric;
  const relieved =
    realtime || surface.normal === undefined
      ? lit
      : lit.mul(reliefFactor(normal, geometric, sun.view));
  if (surface.roughness === undefined) return relieved;
  const lobe = sunSpecular(normal, surface.roughness, sun.view, sun.radiance);
  return relieved.add(realtime ? lobe.mul(sunVisibility) : lobe);
};

/** Blend states of glow and shadow cards: effects, not lit surfaces, so never mapped. */
const isEffectBlend = (material: Material) =>
  material.blending === AdditiveBlending ||
  material.blending === CustomBlending;

/** The fixed-function lighting model runs after the glTF colour and alpha have been assembled. */
class ShapeMaterial extends MeshBasicNodeMaterial implements MaterialMapTarget {
  /** Which of the original's two shape lightings this material follows. */
  readonly kind: ShapeKind;
  /** The shared scene sun and ambient terms. */
  readonly lighting: SceneLighting;

  /** The generated maps bound now (`material-maps.ts`); undefined builds the authored shader. */
  mapSurface: MappedSurface | undefined;

  /** The channels the glTF material had before any generated map (read once, when tracked). */
  private authoredMaps: ReadonlySet<MaterialMapChannel> | undefined;

  /** Binds the lighting model to the scene's single sun. */
  constructor(lighting: SceneLighting, kind: ShapeKind) {
    super();
    this.lighting = lighting;
    this.kind = kind;
    lighting.trackModelMaterial(this);
  }

  /** Installs a bound layer (none: the authored shader again) and rebuilds the shader. */
  applyMaterialMaps(
    layers: readonly (MaterialMapLayer | undefined)[] | undefined
  ) {
    this.mapSurface = mappedSurface(layers?.[0], this.map);
    this.needsUpdate = true;
  }

  /** The channels the glTF material carries itself. */
  authoredMapChannels() {
    this.authoredMaps ??= authoredChannelsOf(this);
    return this.authoredMaps;
  }

  /** Carries the bound maps to a copy (an actor's fade). */
  override copy(source: ShapeMaterial) {
    super.copy(source);
    this.mapSurface = source.mapSurface;
    return this;
  }

  /** The baked model keeps today's key; the real-time shader is a separate program (T-453). */
  override customProgramCacheKey() {
    const key = super.customProgramCacheKey();

    // T-459: a built Reflection quality level adds its key (empty in Classic, so the Classic key is unchanged).
    // Generated maps add their textures' ids (none bound: the key is unchanged).
    return `${this.lighting.model() === 'realtime' ? `${key}:realtime` : key}${materialReflectionKey(this)}${this.mapSurface?.key ?? ''}`;
  }

  /** The base colour texture the generated maps belong to. */
  materialMapBases() {
    return [this.map ?? undefined];
  }

  /**
   * Computes the outgoing colour; three.js still applies alpha, clipping and fog around it. The baked model is the
   * original's fixed-function shading; the real-time one is three.js's lighting over the scene's sun and ambient.
   */
  // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
  override setupLighting(builder: NodeBuilder) {
    const lit =
      this.lighting.model() === 'realtime'
        ? super.setupLighting(builder)
        : this.kind === 'dynamic'
          ? this.lighting.dynamicShapeColor()
          : this.lighting.shapeColor();
    const realtime = this.lighting.model() === 'realtime';
    const shaded =
      this.mapSurface === undefined
        ? (lit as Node<'vec3'>)
        : shadeMappedSurface(
            lit as Node<'vec3'>,
            this.mapSurface,
            this.lighting.materialMapSun(),
            realtime
          );

    // T-459: the reflective materials' term (none in Classic: the lit node itself comes back).
    return withMaterialReflection(this, shaded);
  }

  /** The real-time model's Lambert; the basic model otherwise (never reached: the baked lighting returns first). */
  override setupLightingModel() {
    return this.lighting.model() === 'realtime'
      ? new RealtimeLambertModel()
      : super.setupLightingModel();
  }

  /** The mapped normal when maps are bound; the basic material's geometric normal otherwise. */
  override setupNormal() {
    return this.mapSurface?.normal ?? super.setupNormal();
  }
}

/**
 * Stock `TSShapeInstance::MeshObjectInstance::render` (`tsShapeInstance.cc:1868,1885`) fades any object whose
 * visibility lies in `(0.01, 0.99]`, forcing `TSMaterialList::Translucent` (`tsMesh.cc:778-779,823-824,1038-1048`).
 */
const MIN_VISIBLE = 0.01;
const OPAQUE_VISIBILITY = 0.99;

/** Whether a converted DTS material carries a flag (`extras.dts.dtsFlagNames`, which glTF keeps in `userData`). */
export const hasDtsFlag = (material: Material, flag: string) => {
  const { dts } = material.userData as { dts?: { dtsFlagNames?: unknown } };

  return Array.isArray(dts?.dtsFlagNames) && dts.dtsFlagNames.includes(flag);
};

/**
 * Fractional default object visibility recorded on a converted DTS mesh node (`extras.dtsVisibility`), or `undefined`
 * for opaque (`> 0.99`) and hidden (`<= 0.01`) objects.
 */
export const objectVisibilityOf = (object: Object3D) => {
  const { dtsVisibility } = object.userData as { dtsVisibility?: unknown };

  return typeof dtsVisibility === 'number' &&
    dtsVisibility > MIN_VISIBLE &&
    dtsVisibility <= OPAQUE_VISIBILITY
    ? dtsVisibility
    : undefined;
};

/**
 * Applies stock `TSMesh::setMaterial` (`vendor/Torque-Marble-Blast-Gold/engine/ts/tsMesh.cc:776-852`) blend state from
 * the converted DTS material flags and opacity: `additive` (`GL_SRC_ALPHA, GL_ONE`), `subtractive`
 * (`GL_ZERO, GL_ONE_MINUS_SRC_COLOR`), `translucent` (`GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`, keeping alpha-masked
 * cutouts opaque with depth write), and faded opacity (`<= 0.99`). Every blended material disables depth writes
 * (`tsMesh.cc:824`).
 */
// spec: docs/specs/game/engine/render-kit.md#materials
export const applyDtsMaterialFlags = (
  material: Material,
  objectVisibility?: number
) => {
  const additive = hasDtsFlag(material, 'additive');
  const subtractive = hasDtsFlag(material, 'subtractive');
  const translucent = hasDtsFlag(material, 'translucent');

  if (
    objectVisibility !== undefined &&
    objectVisibility > MIN_VISIBLE &&
    objectVisibility <= OPAQUE_VISIBILITY &&
    material.opacity > OPAQUE_VISIBILITY
  ) {
    material.opacity = objectVisibility;
  }

  const faded =
    material.opacity > MIN_VISIBLE && material.opacity <= OPAQUE_VISIBILITY;

  if (additive) {
    material.transparent = true;
    material.depthWrite = false;
    material.blending = AdditiveBlending;
  } else if (subtractive) {
    material.transparent = true;
    material.depthWrite = false;
    material.blending = CustomBlending;
    material.blendEquation = AddEquation;
    material.blendSrc = ZeroFactor;
    material.blendDst = OneMinusSrcColorFactor;
  } else if ((translucent && material.alphaTest === 0) || faded) {
    material.transparent = true;
    material.depthWrite = false;
    material.blending = NormalBlending;
  } else if (material.transparent && material.alphaTest === 0) {
    material.depthWrite = false;
  }
};

/** Copies glTF properties into the matching node material while keeping the source textures shared. */
export const createShapeNodeMaterial = (
  material: MeshBasicMaterial | MeshStandardMaterial,
  lighting: SceneLighting | undefined,
  kind: ShapeKind,
  objectVisibility?: number
) => {
  const node =
    material instanceof MeshBasicMaterial
      ? new MeshBasicNodeMaterial()
      : lighting === undefined
        ? new MeshStandardNodeMaterial()
        : new ShapeMaterial(lighting, kind);
  Object.assign(node, material);
  node.colorNode = materialColor;
  applyDtsMaterialFlags(node, objectVisibility);
  if (node instanceof ShapeMaterial) {
    trackReflectiveMaterial(node);
    // A lit surface takes generated maps; glow and shadow cards are effects.
    if (!isEffectBlend(node)) {
      const target = node;
      const { lighting: sceneLighting } = target;
      sceneLighting.trackMaterialMaps(target);
      target.addEventListener('dispose', () => {
        sceneLighting.untrackMaterialMaps(target);
      });
    }
  }
  // The detail fade masks every shape material (`detail-fade.ts`).
  maskDetailFade(node);

  return node;
};

/** Whether a glTF loader material still needs conversion to a scene node material. */
const isConvertibleMaterial = (
  material: Material
): material is MeshBasicMaterial | MeshStandardMaterial =>
  material instanceof MeshStandardMaterial ||
  (material instanceof MeshBasicMaterial &&
    !(material instanceof MeshBasicNodeMaterial));

/**
 * Converts glTF standard and unlit basic materials once per shared `(material, visibility)` pair, preserving their
 * properties and texture references while applying stock DTS blend flags and default object visibility.
 */
export const convertNodeMaterials = (
  root: Object3D,
  lighting?: SceneLighting,
  kind: ShapeKind = 'static'
) => {
  const converted = new Map<
    MeshBasicMaterial | MeshStandardMaterial,
    Map<number, MeshBasicNodeMaterial | MeshStandardNodeMaterial>
  >();
  const created: (MeshBasicNodeMaterial | MeshStandardNodeMaterial)[] = [];
  /** Uses the same property transfer as three.js's WebGPU NodeLibrary. */
  const convert = (
    material: MeshBasicMaterial | MeshStandardMaterial,
    visibility: number | undefined
  ) => {
    const key = visibility ?? 1;
    let byVis = converted.get(material);
    if (byVis === undefined) {
      byVis = new Map();
      converted.set(material, byVis);
    }
    let node = byVis.get(key);
    if (node === undefined) {
      node = createShapeNodeMaterial(material, lighting, kind, visibility);
      byVis.set(key, node);
      created.push(node);
    }
    return node;
  };
  root.traverse((object) => {
    if (object instanceof Mesh) {
      // A three.js Mesh owns only Material instances, including any material array.
      const mesh = object as Mesh;
      const material = mesh.material;
      const visibility = objectVisibilityOf(mesh);
      mesh.material = Array.isArray(material)
        ? material.map((item) =>
            isConvertibleMaterial(item) ? convert(item, visibility) : item
          )
        : isConvertibleMaterial(material)
          ? convert(material, visibility)
          : material;
    }
  });

  return created;
};

/**
 * The materials a faded actor's own mesh wears while its twin draws, one per source material: never drawn (`visible`
 * false), so never compiled. Each keeps its source's blending, so the lighting's shadow flags read the same from it.
 */
const hiddenStandIns = new WeakMap<Material, Material>();

/** The never-drawn stand-in of one source material. */
const hiddenFor = (material: Material) => {
  let hidden = hiddenStandIns.get(material);

  if (hidden === undefined) {
    hidden = new MeshBasicMaterial({
      blending: material.blending,
      visible: false
    });
    hiddenStandIns.set(material, hidden);
  }

  return hidden;
};

/** The `userData` key of an actor fade's twin: the mesh it draws for. */
export const FADE_TWIN_OF = 'fadeTwinOf';

/** A faded twin: the mesh it draws for, the materials that mesh wore when the fade began, and its hidden stand-ins. */
type FadeTwin = {
  hidden: Material | Material[];
  readonly mesh: Mesh;
  source: Material | Material[];
  readonly twin: Mesh;
};

/** Makes the twin of `mesh`: the same geometry (and skeleton), drawn where the mesh is, as its child. */
const makeTwin = (mesh: Mesh, material: Material | Material[]) => {
  let twin: Mesh;

  if (mesh instanceof SkinnedMesh) {
    const skinned = new SkinnedMesh(mesh.geometry, material);

    skinned.bindMode = mesh.bindMode;
    skinned.bind(mesh.skeleton, mesh.bindMatrix);
    twin = skinned;
  } else {
    twin = new Mesh(mesh.geometry, material);
  }
  twin.name = mesh.name;
  twin.userData = { ...mesh.userData, [FADE_TWIN_OF]: mesh };
  twin.castShadow = mesh.castShadow;
  twin.receiveShadow = mesh.receiveShadow;
  // The mesh's layers too: a projected-shadow slot draws its caster's meshes by a layer (`projected-shadow-view.ts`), so
  // a twin without it left a fading bot out of its own shadow bitmap (T-552).
  twin.layers.mask = mesh.layers.mask;
  twin.frustumCulled = mesh.frustumCulled;
  twin.renderOrder = mesh.renderOrder;
  twin.morphTargetInfluences = mesh.morphTargetInfluences;
  twin.morphTargetDictionary = mesh.morphTargetDictionary;
  twin.visible = false;
  shareDetailFadeCell(twin, mesh);
  mesh.add(twin);

  return twin;
};

/** Whether `node` is `root` or one of its descendants. */
const isUnder = (node: Object3D, root: Object3D) => {
  for (let at: null | Object3D = node; at !== null; at = at.parent) {
    if (at === root) return true;
  }

  return false;
};

/**
 * Gives one fading actor its own opacity while its model and textures remain shared.
 * TeleportGun and DecoyProducer call startFade on individual players.
 *
 * T-552: each mesh of the actor gets a twin (same geometry, skeleton and place, a transparent copy of its material) that
 * draws instead of it while the actor fades; the mesh itself then wears a never-drawn material. The twin is made at the
 * actor's first fade and kept, shown or hidden, until `dispose`. So neither the mesh's opaque render objects nor the twin's
 * transparent ones ever change state, and three.js keeps their pipelines (main, pre-pass, sun and volumetric shadow maps,
 * projected shadow) instead of releasing and building them again at every teleport, death and spawn. Swapping the mesh's
 * own material instead flipped the shadow passes' shared override material between opaque and transparent, which
 * released the other variant's pipeline each time.
 */
// spec: docs/specs/game/engine/render-kit.md#materials
export const createActorFade = () => {
  const twins = new Map<Mesh, FadeTwin>();
  const copies = new Map<Material, Material>();
  const alphaCell = new Float64Array([1]);
  let shown = false;
  /** The actor root of the last `update`. */
  let lastRoot: Object3D | undefined;
  /** Preserve the shape lighting registration on each temporary material. */
  const copy = (material: Material) => {
    let local = copies.get(material);
    if (local === undefined) {
      local =
        material instanceof ShapeMaterial
          ? new ShapeMaterial(material.lighting, material.kind).copy(material)
          : material.clone();
      local.transparent = true;
      local.opacity = (alphaCell[0] ?? 1) * material.opacity;
      if (local instanceof ShapeMaterial) trackReflectiveMaterial(local);
      if (local instanceof NodeMaterial) maskDetailFade(local);
      copies.set(material, local);
    }
    return local;
  };
  /** The never-drawn stand-in of a material or a material array. */
  const hiddenOf = (material: Material | Material[]) =>
    Array.isArray(material) ? material.map(hiddenFor) : hiddenFor(material);
  /** The twin's materials for what its mesh wears now. */
  const fadedOf = (material: Material | Material[]) =>
    Array.isArray(material) ? material.map(copy) : copy(material);
  /** Shows the twin in place of its mesh, taking up what the mesh wears now (an animated frame, a new weapon). */
  const showTwin = (entry: FadeTwin) => {
    const worn = entry.mesh.material;

    if (worn !== entry.hidden) {
      if (worn !== entry.source) {
        entry.source = worn;
        entry.hidden = hiddenOf(worn);
        entry.twin.material = fadedOf(worn);
      }
      entry.mesh.material = entry.hidden;
    }
    entry.twin.castShadow = entry.mesh.castShadow;
    entry.twin.receiveShadow = entry.mesh.receiveShadow;
    // A shadow slot taken or freed since the twin was made changed the mesh's layers (T-552).
    entry.twin.layers.mask = entry.mesh.layers.mask;
    entry.twin.visible = true;
  };
  /** Gives the mesh back its own materials and hides its twin. */
  const hideTwin = (entry: FadeTwin) => {
    if (entry.mesh.material === entry.hidden)
      entry.mesh.material = entry.source;
    entry.twin.visible = false;
  };
  /** Picks up meshes (weapon meshes that finish loading during the fade too), making each one's twin once. */
  const visit = (object: Object3D) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh;
    if (mesh.userData[FADE_TWIN_OF] !== undefined) return;
    const known = twins.get(mesh);
    if (known !== undefined) {
      showTwin(known);
      return;
    }
    const source = mesh.material;
    const entry: FadeTwin = {
      hidden: hiddenOf(source),
      mesh,
      source,
      twin: makeTwin(mesh, fadedOf(source))
    };
    twins.set(mesh, entry);
    showTwin(entry);
  };
  /** Apply the snapshot opacity relative to the original material opacity. */
  const updateOpacity = (local: Material, source: Material) => {
    local.opacity = (alphaCell[0] ?? 1) * source.opacity;
  };
  return {
    /** Frees the twins (their render objects) and the copies, and gives every mesh its own materials back. */
    dispose() {
      for (const entry of twins.values()) {
        hideTwin(entry);
        entry.twin.removeFromParent();
        entry.twin.dispatchEvent({ type: 'dispose' } as never);
      }
      for (const local of copies.values()) local.dispose();
      twins.clear();
      copies.clear();
      shown = false;
    },
    /**
     * Ends the fade: every mesh draws itself again and its twin waits, hidden, for the next fade. A mesh no longer under
     * the actor (a weapon taken off since) loses its twin here, once.
     */
    end() {
      if (!shown) return;
      shown = false;
      twins.forEach(hideTwin);
      for (const [mesh, entry] of twins) {
        if (lastRoot !== undefined && !isUnder(mesh, lastRoot)) {
          entry.twin.removeFromParent();
          entry.twin.dispatchEvent({ type: 'dispose' } as never);
          twins.delete(mesh);
        }
      }
    },
    /** Apply the current fade to the actor and its currently mounted image. */
    update(root: Object3D, opacity: number) {
      alphaCell[0] = opacity;
      shown = true;
      lastRoot = root;
      root.traverse(visit);
      copies.forEach(updateOpacity);
    }
  };
};
