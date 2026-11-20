// The sun's real-time shadow (T-454; lighting-shadows.md, "Sun shadows as built"): cascaded shadow maps on the scene's one
// `DirectionalLight` (r187 `CSMShadowNode`, practical splits, stabilised by the node), the level's filter (`pcf` is
// three.js's own 5-tap Vogel PCF; `pcf-wide` a 9-tap Gaussian-weighted comparison kernel; `pcss` a blocker search
// then a penumbra-sized 16-tap PCF), biases and filter radii set per cascade in metres from the `shadows` levers, and
// contact shadows (`contact-shadows.ts`, a fixed-step march over the pre-pass depth on r187 `SSSNode`'s pass) multiplied into the sun's shadow only, through the
// `lighting` seam's `getShadow` hook. The cascades follow the sun the `sky` levers move. The static sun shadow (wave B)
// is not built: the terrain casts into the cascades meanwhile (`terrainCastsInCascades`).
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import {
  float,
  interleavedGradientNoise,
  ivec2,
  positionView,
  reference,
  screenCoordinate,
  screenUV,
  smoothstep,
  texture,
  uniform,
  vec2,
  vogelDiskSample
} from 'three/tsl';
import {
  type Camera,
  type DepthTexture,
  type DirectionalLight,
  type LightShadow,
  type Node,
  type NodeFrame,
  PCFShadowMap,
  type TextureNode,
  type UniformNode,
  type WebGPURenderer
} from 'three/webgpu';

import type { LightingContribution } from '../lighting-contributions.ts';

import { ContactShadowNode } from './contact-shadows.ts';
import {
  cascadeValues,
  SHADOW_NEAR,
  type ShadowFilter,
  type ShadowTuning,
  STATIC_SUN_SHADOW_BUILT,
  type SunShadowParams,
  terrainCastsInCascades
} from './sun-shadow-params.ts';

/** A cascade's own uniforms a custom filter reads: its texel size and its shadow camera's depth range, in metres. */
type CascadeUniforms = {
  readonly range: FloatUniform;
  readonly texel: FloatUniform;
};

/** `LightShadow` with the r187 field the type definitions lack. */
type FilterableShadow = LightShadow & { filterNode?: FilterFn };

/** A filter function as `LightShadow.filterNode` takes it (r187 `ShadowNode.js:480`; not in the type definitions). */
type FilterFn = (inputs: FilterInputs) => Node<'float'>;

/** The inputs a three.js shadow filter function receives (r187 `ShadowNode.js` `setupShadowFilter`). */
type FilterInputs = {
  readonly depthTexture: DepthTexture;
  readonly shadow: LightShadow;
  readonly shadowCoord: Node<'vec3'>;
};

/** A float uniform node. */
type FloatUniform = UniformNode<'float'>;

/** A hardware 2x2 comparison of the shadow map at `uv` against `depth` (the hardware-PCF tap of r187 `PCFShadowFilter`). */
const compareAt = (map: DepthTexture, uv: Node<'vec2'>, depth: Node<'float'>) =>
  texture(map, uv).compare(depth) as unknown as Node<'float'>;

/** The 3x3 kernel's weights, 1-2-1 by 1-2-1 over 16 (`castano-witness`: a Gaussian-like bilinear comparison kernel). */
const WIDE_WEIGHTS = [1, 2, 1] as const;

/**
 * `pcf-wide` (lighting-shadows.md, "3. Filtering"): nine hardware 2x2 comparisons on a 3x3 grid spaced by the cascade's
 * radius in texels, weighted 1-2-1, so the kernel covers about six texels at a radius of two.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
const pcfWide: FilterFn = ({ depthTexture, shadow, shadowCoord }) => {
  const size = Number(depthTexture.image.width);
  const step = reference('radius', 'float', shadow).mul(1 / size);
  let sum: Node<'float'> = float(0);

  for (const [i, wx] of WIDE_WEIGHTS.entries()) {
    for (const [j, wy] of WIDE_WEIGHTS.entries()) {
      const uv = (shadowCoord.xy).add(vec2(i - 1, j - 1).mul(step));

      sum = sum.add(compareAt(depthTexture, uv, shadowCoord.z).mul(wx * wy / 16));
    }
  }

  return sum;
};

/** Blocker-search and filter tap counts of `pcss` (lighting-shadows.md, "3. Filtering": 8 to 12 search, 16 filter). */
const PCSS_SEARCH = 8;
const PCSS_FILTER = 16;
/** The tallest blocker the search looks for, metres above the receiver: it sizes the search disc. */
const PCSS_SEARCH_DEPTH = 8;
/** The largest penumbra, in texels: a cap on the filter disc. */
const PCSS_MAX_TEXELS = 24;

/**
 * `pcss` (`fernando-pcss`, lighting-shadows.md "3. Filtering"): eight raw depth loads on a rotated Vogel disc find the
 * blockers nearer the sun than the receiver; their mean depth gives the penumbra `( receiver - blocker ) x range x
 * tan( sunAngularSize )` in metres, turned into texels by the cascade's texel size, and sixteen hardware comparisons on a
 * disc of that radius filter it. With no blocker the point is lit and the filter is skipped by the select.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
const pcssFilter =
  (cascade: CascadeUniforms, tanSun: FloatUniform, reversed: boolean): FilterFn =>
  ({ depthTexture, shadowCoord }) => {
    const size = Number(depthTexture.image.width);
    const texelUv = 1 / size;
    const phi = interleavedGradientNoise(screenCoordinate.xy).mul(6.28318530718);
    const receiver = shadowCoord.z;
    const raw = texture(depthTexture);
    const searchTexels = tanSun
      .mul(PCSS_SEARCH_DEPTH)
      .div(cascade.texel)
      .clamp(1, PCSS_MAX_TEXELS);
    let blockerSum: Node<'float'> = float(0);
    let blockers: Node<'float'> = float(0);

    for (let index = 0; index < PCSS_SEARCH; index += 1) {
      const offset = vogelDiskSample(float(index), float(PCSS_SEARCH), phi).mul(searchTexels);
      const texel = ivec2(
        (shadowCoord.xy).mul(size).add(offset).floor().clamp(0, size - 1)
      );
      const depth = raw.load(texel).x;
      const blocked = reversed ? depth.greaterThan(receiver) : depth.lessThan(receiver);

      blockerSum = blockerSum.add(blocked.select(depth, float(0)));
      blockers = blockers.add(blocked.select(float(1), float(0)));
    }

    const blocker = blockerSum.div(blockers.max(1));
    const penumbraTexels = receiver
      .sub(blocker)
      .abs()
      .mul(cascade.range)
      .mul(tanSun)
      .div(cascade.texel)
      .clamp(1, PCSS_MAX_TEXELS);
    const taps: Node<'float'>[] = [];

    for (let index = 0; index < PCSS_FILTER; index += 1) {
      const offset = vogelDiskSample(float(index), float(PCSS_FILTER), phi).mul(penumbraTexels).mul(texelUv);

      taps.push(
        compareAt(depthTexture, (shadowCoord.xy).add(offset), receiver)
      );
    }

    const filtered = taps
      .reduce<Node<'float'>>((sum, tap) => sum.add(tap), float(0))
      .mul(1 / PCSS_FILTER);

    return blockers.greaterThan(0).select<'float'>(filtered, float(1));
  };

/** The private parts of r187 `CSMShadowNode` this file extends (not in the type definitions). */
type CsmInternals = {
  _init(this: CSMShadowNode, builder: { camera: Camera; renderer: WebGPURenderer }): void;
  updateBefore(this: CSMShadowNode, frame: NodeFrame): void;
};

/** The parent's methods, called on an instance of the subclass. */
const csmProto = CSMShadowNode.prototype as unknown as CsmInternals;

/** What the sun shadow is built over: the view camera, the sun, the renderer and, for contact shadows, the pre-pass depth. */
export type SunShadowContext = {
  readonly camera: Camera;
  /** The pre-pass depth (`frameInputs` `prePassDepth`); required when the level has contact shadows. */
  readonly prePassDepth?: Node | undefined;
  readonly renderer: WebGPURenderer;
  readonly sun: DirectionalLight;
};

/**
 * r187 `CSMShadowNode` with what the port needs around it: the view camera given (not the first builder's, which could
 * be a reflection's), the per-cascade bias, normal offset, filter radius and depth range in metres (`cascadeValues`),
 * a custom filter set on each cascade's own `LightShadow` (r187 `LightShadow.copy` does not copy `filterNode`), the
 * frustums refitted when the camera's projection changes (16 compares a frame, no allocation), and a dispose that also
 * frees the cascades' shadow nodes and is safe to call twice.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
class SunCascades extends CSMShadowNode {
  /** The cascades' shadow nodes (r187 `CSMShadowNode._shadowNodes`). */
  declare _shadowNodes: Node[];
  /** Each cascade's custom-filter uniforms. */
  readonly cascadeUniforms: CascadeUniforms[] = [];
  readonly filter: ShadowFilter;
  readonly mapSize: number;
  readonly reversed: boolean;
  readonly tanSun: FloatUniform;
  readonly tuning: Readonly<ShadowTuning>;
  readonly viewCamera: Camera;
  /** The projection the frustums were last fitted to. */
  private readonly fitted = new Float64Array(16);
  private released = false;

  /** The cascades of `light` for one level, over the view camera, with the tuning they read. */
  constructor(
    light: DirectionalLight,
    options: {
      readonly camera: Camera;
      readonly params: SunShadowParams;
      readonly reversed: boolean;
      readonly tanSun: FloatUniform;
      readonly tuning: Readonly<ShadowTuning>;
    }
  ) {
    super(light, {
      cascades: options.params.cascades,
      lightMargin: options.tuning.lightMargin,
      maxFar: options.params.distance,
      mode: 'practical'
    });
    this.fade = options.params.fade;
    this.filter = options.params.filter;
    this.mapSize = options.params.mapSize;
    this.reversed = options.reversed;
    this.tanSun = options.tanSun;
    this.tuning = options.tuning;
    this.viewCamera = options.camera;
  }

  /** Clones the cascades from the sun's shadow (r187), on the view camera, then gives each its filter. */
  _init(builder: { renderer: WebGPURenderer }) {
    for (let index = 0; index < this.cascades; index += 1) {
      this.cascadeUniforms.push({ range: uniform(1), texel: uniform(1) });
    }

    csmProto._init.call(this, { camera: this.viewCamera, renderer: builder.renderer });

    for (const [index, light] of this.lights.entries()) {
      const shadow = light.shadow as FilterableShadow | undefined;
      const cascade = this.cascadeUniforms[index];

      if (shadow === undefined || cascade === undefined) continue;
      if (this.filter === 'pcf-wide') shadow.filterNode = pcfWide;
      if (this.filter === 'pcss') shadow.filterNode = pcssFilter(cascade, this.tanSun, this.reversed);
    }
  }

  /** Writes every cascade's values from its square's side and the tuning (`cascadeValues`). */
  applyCascades() {
    for (const [index, light] of this.lights.entries()) {
      const shadow = light.shadow;

      if (shadow === undefined) continue;

      const camera = shadow.camera;
      const values = cascadeValues(camera.right - camera.left, this.mapSize, this.tuning);

      camera.near = SHADOW_NEAR;
      camera.far = values.far;
      camera.updateProjectionMatrix();
      shadow.bias = values.bias;
      shadow.normalBias = values.normalBias;
      shadow.radius = values.radius;

      const cascade = this.cascadeUniforms[index];

      if (cascade !== undefined) {
        cascade.range.value = values.far - SHADOW_NEAR;
        cascade.texel.value = values.texel;
      }
    }
  }

  /** Frees the cascade placeholders (r187), the cascades' shadow maps, once. */
  override dispose() {
    if (this.released) return;
    this.released = true;
    for (const node of this._shadowNodes) node.dispose();
    super.dispose();
  }

  /** Refits when the view camera's projection changed (a FOV, aspect or far-plane change), then places the cascades. */
  override updateBefore(frame: NodeFrame): boolean | undefined {
    const elements = this.viewCamera.projectionMatrix.elements;

    for (let index = 0; index < 16; index += 1) {
      if (elements[index] !== this.fitted[index]) {
        this.updateFrustums();
        break;
      }
    }

    csmProto.updateBefore.call(this, frame);

    return undefined;
  }

  /** Refits the cascades (r187), then writes each one's depth range, biases and filter radius. */
  override updateFrustums() {
    // Before the first build there is nothing to fit: `_init` fits the cascades with the values set by then.
    if (this.camera === null) return;
    super.updateFrustums();
    this.fitted.set(this.viewCamera.projectionMatrix.elements);
    this.applyCascades();
  }
}

/** The contact shadow's lighting contribution id. */
export const CONTACT_SHADOW_ID = 'contact-shadows';

/**
 * Creates the sun shadow for one level: sets the sun's shadow map size, puts the cascades on `sun.shadow.shadowNode`,
 * and builds the contact shadows' node and contribution when the level has them. The caller turns the renderer's shadow
 * map and the registered casters on (`lighting.setShadows`), adds the contribution, and calls `detach` then (after a
 * frame) `dispose` when the level goes.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const createSunShadows = (
  context: SunShadowContext,
  params: SunShadowParams,
  tuning: Readonly<ShadowTuning>
) => {
  const { camera, renderer, sun } = context;
  let current = params;
  const tanSun = uniform(Math.tan((tuning.sunAngularSize * Math.PI) / 180));
  const contactFade = uniform(tuning.contactFade);

  renderer.shadowMap.type = PCFShadowMap;
  sun.shadow.mapSize.set(params.mapSize, params.mapSize);
  sun.shadow.camera.near = SHADOW_NEAR;

  const node = new SunCascades(sun, {
    camera,
    params,
    reversed: renderer.reversedDepthBuffer,
    tanSun,
    tuning
  });

  sun.shadow.shadowNode = node;

  let contact: ContactShadowNode | undefined;
  let contribution: LightingContribution | undefined;

  if (params.contactScale !== null) {
    if (context.prePassDepth === undefined) {
      throw new Error('contact shadows need the pre-pass depth (frame input prePassDepth)');
    }

    const sssNode = new ContactShadowNode(context.prePassDepth as TextureNode, camera, sun);
    // A plain texture of the pass's target: no `updateBefore`, so drawing a material never draws the pass (contact-shadows.ts).
    const contactTexture = texture(sssNode.output);
    // The contact term, faded to 1 between 60 % and 100 % of `contactFade` metres from the eye.
    const contactTerm = contactTexture
      .sample(screenUV)
      .r.max(smoothstep(contactFade.mul(0.6), contactFade, positionView.z.negate()));

    sssNode.resolutionScale = params.contactScale;
    sssNode.maxDistance.value = tuning.contactDistance;
    sssNode.thickness.value = tuning.contactThickness;
    sssNode.distanceBias.value = tuning.contactBias;
    contact = sssNode;
    contribution = {
      context: {
        /**
         * The sun's shadow times the contact term; any other light keeps its own (r187 `AnalyticLightNode.js:233`, the
         * same rule as `builtinShadowContext`, `ContextNode.js:228-241`).
         */
        getShadow: ({
          light,
          shadowColorNode
        }: {
          readonly light: unknown;
          readonly shadowColorNode: Node<'vec3'>;
        }) =>
          light === sun
            ? shadowColorNode.mul(contactTerm)
            : shadowColorNode
      },
      id: CONTACT_SHADOW_ID,
      slot: 'shadow'
    };
  }

  let detached = false;
  let disposed = false;

  return {
    /** Draws the contact pass for this frame, before the frame's graph (`contact-shadows.ts` `renderNow`). */
    beforeFrame: (renderer: WebGPURenderer) => {
      if (!disposed && !detached) contact?.renderNow(renderer);
    },
    /** The contact shadows' `lighting` contribution, when the level has them. */
    contribution,
    /** What a test reads: the level's values, the splits and the cascades' sides, the terrain's role and the hooks. */
    describe: () => ({
      breaks: [...node.breaks],
      cascades: current.cascades,
      contact: current.contactScale,
      distance: current.distance,
      fade: current.fade,
      filter: current.filter,
      mapSize: current.mapSize,
      sides: node.lights.map((light) =>
        light.shadow === undefined ? 0 : light.shadow.camera.right - light.shadow.camera.left
      ),
      staticSunShadow: 'not-built',
      terrainCasts: terrainCastsInCascades(current, STATIC_SUN_SHADOW_BUILT)
    }),
    /**
     * Takes the cascades off the sun: three.js keeps a light's shadow node in its light node until the light's
     * `dispose` event (r187 `AnalyticLightNode.js:101-107` `disposeShadow`), which also bumps the light node's version so
     * every lit material rebuilds (`LightsNode.js:166-170`). Without it a new level's cascades would never be read.
     */
    detach: () => {
      if (detached) return;
      detached = true;
      if ((sun.shadow.shadowNode as unknown) === node) sun.shadow.shadowNode = undefined;
      sun.dispatchEvent({ type: 'dispose' });
    },
    /** Frees the cascades' shadow maps and the contact target (after a frame has drawn without them). */
    dispose: () => {
      if (disposed) return;
      disposed = true;
      node.dispose();
      contact?.dispose();
    },
    node,
    /** One render target per cascade, plus the contact shadows' target. */
    ownedResources: () => (disposed ? 0 : current.cascades + (contact === undefined ? 0 : 1)),
    /** Applies the live values of the same level (distance, contact scale); the caller rebuilt on any other change. */
    update: (next: SunShadowParams) => {
      current = next;
      node.maxFar = next.distance;
      node.updateFrustums();
      if (contact !== undefined && next.contactScale !== null) contact.resolutionScale = next.contactScale;
    },
    /** Applies a changed tuning (the `shadows` levers): margins, biases, radii, the sun's size and the contact march. */
    updateTuning: () => {
      tanSun.value = Math.tan((tuning.sunAngularSize * Math.PI) / 180);
      contactFade.value = tuning.contactFade;
      node.lightMargin = tuning.lightMargin;
      node.updateFrustums();
      if (contact !== undefined) {
        contact.maxDistance.value = tuning.contactDistance;
        contact.thickness.value = tuning.contactThickness;
        contact.distanceBias.value = tuning.contactBias;
      }
    }
  };
};

/** One level's sun shadow: the success value of {@link createSunShadows}. */
export type SunShadows = ReturnType<typeof createSunShadows>;
