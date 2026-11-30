import {
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  cameraProjectionMatrixInverse,
  cameraViewMatrix,
  float,
  Fn,
  getDistanceAttenuation,
  getViewPosition,
  instanceIndex,
  isBackgroundDepth,
  positionGeometry,
  projectionDepth,
  renderGroup,
  screenUV,
  select,
  texture,
  uniform,
  uniformArray,
  varying,
  vec3,
  vec4
} from 'three/tsl';
import {
  AdditiveBlending,
  BufferAttribute,
  type Camera,
  HalfFloatType,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  PointLight,
  type Renderer,
  RendererUtils,
  RenderTarget,
  RGBAFormat,
  Scene,
  type TextureNode,
  Vector2,
  Vector4
} from 'three/webgpu';

import type { LightingContribution } from '../../lighting-contributions.ts';

// The Modern local lights on the GPU (T-463, lighting-shadows.md "5. Local lights", "Local lights as built"). Each frame
// the frame's submissions (`pool.ts`, written by the effects, the items and a feature scene) and the static emitters are
// reduced to the level's slots by the steal rule, then reach the materials one of two ways:
//
// - `pool` (Shadow quality `low`, no pre-pass): a fixed set of three.js `PointLight`s, created once per level and never
//   added or removed while it lasts; an idle one has intensity 0, so a shot never changes the light set or a shader
//   (lighting-shadows.md oracle addition 5). Lit materials take them through three.js's own per-light path.
// - `buffer` (`medium` and up): the light buffer. One instanced draw of screen rectangles, one per active light,
//   bounding its sphere, adds `colour x N.L x falloff` from the pre-pass depth and normal into a half-float target before
//   the scene pass; the scene pass's opaque materials read it at their pixel as irradiance through the `lighting` seam's
//   `getGI` (slot `gi`), so a light appearing changes no material. Diffuse only, as the reference.
//
// Both paths use one falloff, r187 `getDistanceAttenuation` (`pool.ts` `distanceAttenuation`), so they agree up to the
// light buffer's resolution. Nothing exists at Shadow quality `classic`: the producers keep the Classic lights.
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
import { EMISSIVE_DECISIONS, emitsAt } from '../emissive/emissive-decisions.ts';
import {
  type LocalLightParams,
  localLightTuning,
  slotBudgetOf
} from './params.ts';
import {
  createSelectionScratch,
  FLOATS_PER_LIGHT,
  type LocalLightSink,
  MAX_PACKED_LIGHTS,
  selectLights,
  type StaticEmitter
} from './pool.ts';
import { isSignEmitter } from './static-emitters.ts';

/** The `lighting` contribution's id. */
export const LOCAL_LIGHTS_ID = 'local-lights';

/** The Inspector's row of the light buffer's draw (r187 `RendererInspector.js`: a render is named by its scene). */
export const LIGHT_BUFFER_PASS = 'local-lights';

/** What the light buffer draws with. */
type LightBufferInputs = Readonly<{
  camera: Camera;
  /** The pre-pass depth (frame input `prePassDepth`). */
  depth: TextureNode;
  /** The pre-pass view normal, unpacked (frame input `prePassNormal`). */
  normal: TextureNode;
}>;

/** Two `vec4` per light: `( x, y, z, cutoff )`, `( colour x intensity, rank )`, scene axes (`pool.ts` `pack`). */
const createLightUniforms = () => {
  const values = Array.from(
    { length: MAX_PACKED_LIGHTS * 2 },
    () => new Vector4()
  );

  return {
    node: uniformArray(values, 'vec4').setGroup(renderGroup),
    values
  };
};

/** What the local lights are built over. */
export type LocalLightsContext = Readonly<{
  /** Adds the light buffer's `getGI` contribution (the pipeline rebuilds its graph). */
  addLighting: (contribution: LightingContribution) => Error | undefined;
  camera: Camera;
  /** A frame input by name (`frame-setup.ts`). */
  input: (name: 'prePassDepth' | 'prePassNormal') => Error | Node;
  /** Removes a contribution. */
  removeLighting: (id: string) => Error | undefined;
  /** Where the pool's lights live. */
  scene: Scene;
  /** The frame's submissions. */
  sink: LocalLightSink;
}>;

/**
 * The light buffer: a half-float target and the instanced draw of the frame's lights into it. The pipeline draws it once a
 * frame before it renders (`draw`), outside every pass; the scene pass's materials then read the drawn texture as a plain
 * texture (`textureNode`), so the draw is never nested in the scene pass's render (T-463: nested there, it inherited the
 * scene pass's `lighting` context, bound its own target while drawing into it, and on `world_4` pulled the pre-pass and
 * the sun's shadow render inside the scene pass, which left the renderer on a pass target, so the frame went black).
 */
class LightBuffer {
  /** The number of lights drawn this frame (the instance count). */
  count = 0;

  /** The drawing-buffer share the target is sized at (`localLights.bufferScale`). */
  scale = 0.5;

  /** The buffer texture readers sample at their screen position. */
  readonly textureNode: TextureNode;

  /** The light data the draw reads. */
  readonly uniforms = createLightUniforms();

  private readonly camera: Camera;
  private readonly decay = uniform(1);
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: MeshBasicNodeMaterial;
  private readonly mesh: Mesh;
  private readonly scene = new Scene();
  private readonly size = new Vector2();
  private state:
    ReturnType<typeof RendererUtils.resetRendererState> | undefined;
  private readonly target: RenderTarget;

  /** Builds the draw over the pre-pass inputs. */
  constructor(inputs: LightBufferInputs) {
    this.camera = inputs.camera;
    // Sized to the drawing buffer by each draw, which runs before any reader samples it.
    this.target = new RenderTarget(1, 1, {
      depthBuffer: false,
      format: RGBAFormat,
      type: HalfFloatType
    });
    this.target.texture.name = 'local-lights';
    this.geometry = new InstancedBufferGeometry();
    // A unit quad, corners at +-1: the vertex stage scales it to the light's sphere.
    this.geometry.setAttribute(
      'position',
      new BufferAttribute(
        new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
        3
      )
    );
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometry.instanceCount = 0;
    this.material = this.buildMaterial(inputs);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.scene.name = LIGHT_BUFFER_PASS;
    this.scene.add(this.mesh);
    this.textureNode = texture(this.target.texture);
  }

  /** The target's size and the lights drawn. */
  describe() {
    return {
      count: this.count,
      height: this.target.height,
      scale: this.scale,
      type: 'rgba16float',
      width: this.target.width
    };
  }

  /** Frees the target, the geometry and the material. */
  dispose() {
    this.target.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }

  /** Draws the frame's lights into the target (cleared to zero); nothing to draw still clears it. */
  draw(renderer: Renderer) {
    // r187 `resetRendererState` saves into the state it is given, or a new one on the first frame.
    this.state = RendererUtils.resetRendererState(
      renderer,
      this.state as unknown as ReturnType<
        typeof RendererUtils.resetRendererState
      >
    );
    renderer.getDrawingBufferSize(this.size);

    const width = Math.max(1, Math.round(this.size.width * this.scale));
    const height = Math.max(1, Math.round(this.size.height * this.scale));

    if (width !== this.target.width || height !== this.target.height) {
      this.target.setSize(width, height);
    }

    this.decay.value = localLightTuning.decay;
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    RendererUtils.restoreRendererState(renderer, this.state);
  }

  /**
   * The draw: the vertex stage places a quad over the light's sphere at its nearest depth (a sphere the camera is in or
   * near covers the screen; one behind the camera is dropped), the fragment adds the light at the pre-pass surface.
   */
  private buildMaterial({ depth, normal }: LightBufferInputs) {
    const material = new MeshBasicNodeMaterial();
    const lights = this.uniforms.node;
    const centre = lights.element(
      instanceIndex.mul(2)
    ) as unknown as Node<'vec4'>;
    const tint = lights.element(
      instanceIndex.mul(2).add(1)
    ) as unknown as Node<'vec4'>;
    const view = cameraViewMatrix.mul(vec4(centre.xyz, 1)).xyz;
    const radius = centre.w;
    const front = vec3(
      view.xy.add(positionGeometry.xy.mul(radius)),
      view.z.add(radius)
    );
    const clip = cameraProjectionMatrix.mul(vec4(front, 1));
    // The quad sits mid-depth (z = w / 2) so neither clip plane cuts it; there is no depth test.
    const placed = vec4(clip.xy, clip.w.mul(0.5), clip.w);
    const covering = view.z.negate().sub(radius).lessThan(cameraNear.mul(2));
    const behind = view.z.greaterThan(radius);

    material.vertexNode = select(
      behind,
      vec4(2, 2, 2, 1),
      select(covering, vec4(positionGeometry.xy, 0.5, 1), placed)
    );

    const lightView = varying(
      view,
      'vLocalLightView'
    ) as unknown as Node<'vec3'>;
    const lightCutoff = varying(
      radius,
      'vLocalLightCutoff'
    ) as unknown as Node<'float'>;
    const lightColour = varying(
      tint.rgb,
      'vLocalLightColour'
    ) as unknown as Node<'vec3'>;
    const decay = this.decay;

    material.colorNode = Fn(() => {
      const raw = projectionDepth(
        depth.sample(screenUV).r,
        cameraNear,
        cameraFar
      );

      isBackgroundDepth(raw).discard();

      const surface = getViewPosition(
        screenUV,
        raw,
        cameraProjectionMatrixInverse
      );
      const toLight = lightView.sub(surface);
      const distance = toLight.length();
      const n = normal.sample(screenUV).xyz.normalize();
      const lambert = n.dot(toLight.div(distance.max(1e-4))).max(0);
      const falloff = getDistanceAttenuation({
        cutoffDistance: lightCutoff,
        decayExponent: decay,
        lightDistance: distance
      });

      return vec4(lightColour.mul(lambert.mul(falloff)), float(1));
    })();
    material.blending = AdditiveBlending;
    material.depthTest = false;
    material.depthWrite = false;
    material.fog = false;
    material.toneMapped = false;

    return material;
  }
}

/**
 * Creates the local lights controller; nothing is built until a level asks (`set`). `frame` runs once per frame before
 * the pipeline renders; `retire` hands replaced GPU resources to the pipeline, freed after the next frame.
 */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const createLocalLights = (context: LocalLightsContext) => {
  const { camera, scene, sink } = context;
  const packed = new Float32Array(MAX_PACKED_LIGHTS * FLOATS_PER_LIGHT);
  const scratch = createSelectionScratch();
  const eye: [number, number, number] = [0, 0, 0];
  let params: LocalLightParams | undefined;
  let placed: readonly StaticEmitter[] = [];
  let statics: readonly StaticEmitter[] = [];
  /** Static emitters eligible for the fog volume (T-517 Part F: excludes self-lit signs, cached off the frame path). */
  let volumeStatics: readonly StaticEmitter[] = [];
  let staticLevel = 'classic';

  /** Keeps the eligible emitters when the map or Shadow quality changes. */
  const refreshStatics = () => {
    statics = placed.filter(
      (light) =>
        EMISSIVE_DECISIONS[light.source]?.levels === undefined ||
        emitsAt(light.source, staticLevel)
    );
    volumeStatics = statics.filter((light) => !isSignEmitter(light.source));
  };
  let pool: PointLight[] = [];
  let buffer: LightBuffer | undefined;
  /** The static share the pool was built with (a change rebuilds it). */
  let poolShare = localLightTuning.staticShare;
  let written = 0;

  /** Drops what the current level built; returns what the pipeline frees after the next frame. */
  const teardown = () => {
    const retired: { dispose: () => void }[] = [];

    if (buffer !== undefined) {
      const old = buffer;

      context.removeLighting(LOCAL_LIGHTS_ID);
      retired.push({
        /** Frees the buffer's target and draw. */
        dispose: () => {
          old.dispose();
        }
      });
      buffer = undefined;
    }

    for (const light of pool) {
      light.removeFromParent();
      light.dispose();
    }

    pool = [];
    sink.active = false;

    return retired;
  };

  /** Builds the level's path. */
  const build = (next: LocalLightParams) => {
    if (next.mode === 'pool') {
      const budget = slotBudgetOf(next, localLightTuning.staticShare);
      const count = budget.events + budget.statics;

      poolShare = localLightTuning.staticShare;
      pool = Array.from({ length: count }, (_, index) => {
        const light = new PointLight(0xffffff, 0, 1, localLightTuning.decay);

        light.name = `local-light ${String(index)}`;
        scene.add(light);

        return light;
      });
      sink.active = true;

      return undefined;
    }

    const depth = context.input('prePassDepth');
    const normal = context.input('prePassNormal');

    if (depth instanceof Error) return depth;
    if (normal instanceof Error) return normal;

    const node = new LightBuffer({
      camera,
      depth: depth as TextureNode,
      normal: normal as TextureNode
    });
    const irradiance = node.textureNode.sample(screenUV).rgb;
    const failure = context.addLighting({
      context: {
        /** The light buffer's irradiance for an opaque lit material; transparents are not in the pre-pass. */
        getGI: (
          input: Node<'vec3'> | null,
          { material }: { material: { transparent: boolean } }
        ) =>
          material.transparent
            ? input
            : input === null
              ? irradiance
              : input.add(irradiance)
      },
      id: LOCAL_LIGHTS_ID,
      slot: 'gi'
    });

    if (failure !== undefined) {
      node.dispose();

      return failure;
    }

    buffer = node;
    sink.active = true;

    return undefined;
  };

  return {
    /** What a test reads: the mode, the slots and the lights drawn last frame. */
    describe: () =>
      params === undefined
        ? undefined
        : {
            ...params,
            buffer: buffer?.describe(),
            lights: written,
            pool: pool.length,
            statics: statics.length,
            submitted: sink.count()
          },
    /** Frees everything now (the pipeline's own disposal). */
    dispose: () => {
      for (const old of teardown()) old.dispose();
      params = undefined;
    },
    /**
     * Draws the light buffer for this frame (`medium` and up), after {@link frame} and before the pipeline renders: at the
     * top level, never inside a pass. The pool and Classic draw nothing here.
     */
    // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
    draw: (renderer: Renderer) => {
      buffer?.draw(renderer);
    },
    /**
     * Reduces the frame's submissions and the static emitters to the level's slots and hands them to the built path,
     * then empties the sink. Classic does nothing (the producers keep the Classic lights and submit nothing).
     */
    frame: () => {
      if (params === undefined) {
        sink.clear();

        return;
      }

      // The eye from the world matrix's translation: no `Vector3` per frame.
      const world = camera.matrixWorld.elements;

      eye[0] = world[12];
      eye[1] = world[13];
      eye[2] = world[14];
      written = selectLights(
        sink,
        statics,
        slotBudgetOf(params, poolShare),
        eye,
        localLightTuning.gain,
        packed,
        scratch
      );
      sink.clear();

      if (buffer !== undefined) {
        const values = buffer.uniforms.values;

        for (let slot = 0; slot < written; slot += 1) {
          const at = slot * FLOATS_PER_LIGHT;

          values[slot * 2]?.set(
            packed[at] ?? 0,
            packed[at + 1] ?? 0,
            packed[at + 2] ?? 0,
            packed[at + 3] ?? 0
          );
          values[slot * 2 + 1]?.set(
            packed[at + 4] ?? 0,
            packed[at + 5] ?? 0,
            packed[at + 6] ?? 0,
            packed[at + 7] ?? 0
          );
        }

        buffer.count = written;
        buffer.scale = localLightTuning.bufferScale;

        return;
      }

      for (let slot = 0; slot < pool.length; slot += 1) {
        const light = pool[slot];

        if (light === undefined) continue;

        if (slot >= written) {
          light.intensity = 0;
          continue;
        }

        const at = slot * FLOATS_PER_LIGHT;

        light.position.set(
          packed[at] ?? 0,
          packed[at + 1] ?? 0,
          packed[at + 2] ?? 0
        );
        light.distance = packed[at + 3] ?? 0;
        light.decay = localLightTuning.decay;
        // The packed colour already holds the intensity: the light's own intensity is 1.
        light.color.setRGB(
          packed[at + 4] ?? 0,
          packed[at + 5] ?? 0,
          packed[at + 6] ?? 0
        );
        light.intensity = 1;
      }
    },
    /** The light buffer's texture node (frame input `localLights`), or `undefined` when no buffer is built. */
    input: (): TextureNode | undefined => buffer?.textureNode,
    /** The live resources: the buffer's target, or the pool's lights. */
    ownedResources: () => (buffer === undefined ? pool.length : 1),
    /** The packed lights of the last frame (a test or a frame check reads them). */
    packed: (): { readonly count: number; readonly data: Float32Array } => ({
      count: written,
      data: packed
    }),
    /** The level built now. */
    params: () => params,
    /**
     * Builds, keeps or replaces the level's path at a frame boundary (after the frame backbone, whose pre-pass the light
     * buffer reads); `undefined` (Classic) tears it down. Returns what to free after the next frame, or why it failed.
     */
    set: (
      next: LocalLightParams | undefined
    ): Error | readonly { dispose: () => void }[] => {
      if (
        next?.mode === params?.mode &&
        next?.maxLocal === params?.maxLocal &&
        !(next?.mode === 'pool' && poolShare !== localLightTuning.staticShare)
      ) {
        return [];
      }

      const retired = teardown();

      params = undefined;
      written = 0;

      if (next === undefined) return retired;

      const failure = build(next);

      if (failure !== undefined) return failure;

      params = next;

      return retired;
    },
    /** Changes the eligibility of level-limited static emitters. */
    setStaticLevel: (level: string) => {
      if (level === staticLevel) return;
      staticLevel = level;
      refreshStatics();
    },
    /** Replaces the static emitters (a map's lava, a feature scene's patch); the list is read every frame. */
    setStatics: (next: readonly StaticEmitter[]) => {
      placed = next;
      refreshStatics();
    },
    /** The static emitters now (probe GI and the light buffer read them). */
    statics: () => statics,
    /** Static emitters that light the fog volume (real lamps and lava only; self-lit signs excluded, T-517 Part F). */
    volumeStatics: () => volumeStatics
  };
};

/** The controller: the success value of {@link createLocalLights}. */
export type LocalLights = ReturnType<typeof createLocalLights>;
