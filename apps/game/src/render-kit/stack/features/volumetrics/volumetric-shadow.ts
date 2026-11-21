// The volumetric shadow map (T-462; volumetrics.md "The volumetric shadow map"): one more orthographic sun depth map,
// centred on the camera, covering the shafts' and the fog volume's near range, with the scene's shadow casters only.
// The shaft march and the fog volume read it at points in the air, one tap each, where the cascades would need a
// cascade choice per sample. It is a plain pass with three's caster filter (r187
// `ShadowBaseNode.js` `_getShadowRenderObjectFunction`) writing each caster's distance along the sun axis into a float
// target, not a second `DirectionalLight`: a light
// in the scene, even at zero intensity, enters every material's lights node and rebuilds them all. It re-renders when
// the sun turns, when the camera leaves the snapped fit, and every `shadowInterval` frames for moving casters.
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
import {
  float,
  Fn,
  int,
  ivec2,
  positionWorld,
  select,
  texture,
  uniform,
  vec2,
  vec4
} from 'three/tsl';
import {
  type Camera,
  type DirectionalLight,
  FloatType,
  Matrix4,
  NearestFilter,
  NoBlending,
  type Node,
  NodeMaterial,
  type Object3D,
  OrthographicCamera,
  RedFormat,
  RendererUtils,
  RenderTarget,
  type Scene,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { VolumetricTuning } from './volumetric-params.ts';

/** Metres between the box centre and the light camera, along the sun (the map's terrain and props fit under it). */
const LIGHT_DISTANCE = 2000;

/** The snapped fit: the box re-centres when the camera leaves its cell of this share of the half size. */
const FIT_STEP = 1 / 8;

/** Metres added to the sun-axis distance so every stored caster is above 0, the cleared "no caster" value. */
const AXIS_OFFSET = 10_000;

/** Bias along the sun axis, metres: a point within this of its caster's surface is lit. */
const AXIS_BIAS = 0.3;

/**
 * r187's `RendererUtils` save and restore of the renderer and the scene: the source takes `( renderer, scene, state )`
 * (`RendererUtils.js:192-215`); the installed `@types/three` still declares the two-argument form.
 */
const rendererUtils = RendererUtils as unknown as {
  resetRendererAndSceneState: (
    renderer: WebGPURenderer,
    scene: Scene,
    state: object
  ) => object;
  restoreRendererAndSceneState: (
    renderer: WebGPURenderer,
    scene: Scene,
    state: object
  ) => void;
};

/** What the shadow map renders and follows. */
export type VolumetricShadowContext = Readonly<{
  camera: Camera;
  renderer: WebGPURenderer;
  scene: Scene;
  /** The scene lighting's sun: `position` points toward the sun from the origin. */
  sun: DirectionalLight;
}>;

/** Creates the volumetric shadow map at `size` texels per side. */
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
export const createVolumetricShadow = (
  context: VolumetricShadowContext,
  size: number,
  tuning: Readonly<VolumetricTuning>
) => {
  const { camera, renderer, scene, sun } = context;
  // The map stores each texel's nearest caster as metres along the sun axis plus OFFSET in a float red channel (0, the
  // clear, is "no caster"), not a depth texture: metres compare exactly, need no projection's depth convention, and
  // the debug views show them directly. The depth buffer only orders the casters.
  const target = new RenderTarget(size, size, {
    depthBuffer: true,
    format: RedFormat,
    magFilter: NearestFilter,
    minFilter: NearestFilter,
    type: FloatType
  });

  target.texture.name = 'volumetrics: shadow map';
  const sunAxis = uniform(new Vector3(0, 1, 0));

  const lightCamera = new OrthographicCamera(
    -1,
    1,
    1,
    -1,
    1,
    LIGHT_DISTANCE * 2
  );
  const material = new NodeMaterial();

  // The stored value is the material's output, not its colour (T-450 fix wave): in a shadow pass three.js replaces an
  // override's `colorNode` with the caster's own alpha (`vec4( 0, alpha )`, r187 `Renderer.js:3960-3976`) for every
  // caster with a map or a colour node, so on the real maps (textured terrain, statics, interiors) the map stored 0, "no
  // caster", everywhere (coverage 0 on world_1, `work/t-450/fix-a/w3-vol`) and the shafts had nothing to cut them; the
  // feature scene's plain materials hid it. The output keeps the caster's alpha test and discard (its `colorNode` still
  // runs in `setupDiffuseColor`) and writes the distance.
  material.outputNode = vec4(
    positionWorld.dot(sunAxis).add(AXIS_OFFSET),
    0,
    0,
    1
  );
  material.blending = NoBlending;
  material.fog = false;
  material.name = 'volumetrics: shadow pass';
  // The flag three's shadow pass sets: the caster's shadow side, alpha test and mask apply.
  (
    material as NodeMaterial & { isShadowPassMaterial?: boolean }
  ).isShadowPassMaterial = true;

  /** The scene's shadow casters only (three's own filter for a shadow pass). */
  const casters = (
    object: Object3D,
    target: Scene,
    view: Camera,
    geometry: unknown,
    override: unknown,
    group: unknown,
    lightsNode: unknown,
    clipping: unknown,
    passId: unknown
  ) => {
    if (!object.castShadow) return;
    (
      renderer as unknown as {
        renderObject: (...args: unknown[]) => void;
      }
    ).renderObject(
      object,
      target,
      view,
      geometry,
      override,
      group,
      lightsNode,
      clipping,
      passId
    );
  };

  const matrix = uniform(new Matrix4());
  const forceLit = uniform(0);
  const mapSize = uniform(size, 'int');
  const mapNode = texture(target.texture);
  /** The map texel of a map position. */
  const texelOf = (uv: Node<'vec2'>) =>
    ivec2(uv.mul(mapSize.toFloat()).clamp(0, mapSize.sub(int(1)).toFloat()));
  const centre = new Vector3();
  const toSun = new Vector3();
  const lastSun = new Vector3(Number.NaN, 0, 0);
  const state = {};
  let framesSince = Number.POSITIVE_INFINITY;
  let renders = 0;
  let halfSize = 0;

  /** Re-fits the box on the camera, snapped; returns whether the fit or the sun changed. */
  const fit = () => {
    const half = tuning.shadowRange;
    const step = half * FIT_STEP;
    const x = Math.round(camera.position.x / step) * step;
    const y = Math.round(camera.position.y / step) * step;
    const z = Math.round(camera.position.z / step) * step;

    toSun.copy(sun.position).normalize();

    const moved =
      x !== centre.x ||
      y !== centre.y ||
      z !== centre.z ||
      half !== halfSize ||
      toSun.distanceToSquared(lastSun) > 1e-8 ||
      Number.isNaN(lastSun.x);

    if (!moved) return false;
    centre.set(x, y, z);
    lastSun.copy(toSun);
    halfSize = half;
    lightCamera.left = -half;
    lightCamera.right = half;
    lightCamera.top = half;
    lightCamera.bottom = -half;
    lightCamera.position.copy(centre).addScaledVector(toSun, LIGHT_DISTANCE);
    // A sun straight overhead would make `lookAt`'s up degenerate.
    lightCamera.up.set(
      Math.abs(toSun.y) > 0.99 ? 1 : 0,
      Math.abs(toSun.y) > 0.99 ? 0 : 1,
      0
    );
    lightCamera.lookAt(centre);
    lightCamera.updateMatrixWorld(true);
    lightCamera.updateProjectionMatrix();

    return true;
  };

  return {
    /** Debug read-out: the share of the map's texels a caster covers (one GPU readback; never per frame). */
    coverage: async () => {
      const pixels = (await renderer.readRenderTargetPixelsAsync(
        target,
        0,
        0,
        size,
        size
      )) as Float32Array;
      let covered = 0;

      for (const value of pixels) {
        if (value > 0) covered += 1;
      }

      return covered / pixels.length;
    },
    /** Debug: the map's stored sun-axis distance (km) at a screen position, and a point's (km). */
    debug: {
      /** 1 where a caster covers the point's map texel, else 0. */
      depthAt: (point: Node<'vec3'>) => {
        const clip = matrix.mul(vec4(point, 1));
        const uv = vec2(
          clip.x.mul(0.5).add(0.5),
          float(0.5).sub(clip.y.mul(0.5))
        );

        return mapNode
          .load(texelOf(uv))
          .x.greaterThan(0)
          .select(float(1), float(0));
      },
      /** The stored sun-axis distance in km at a map position. */
      map: (uv: Node<'vec2'>) => mapNode.load(texelOf(uv)).x.mul(0.001)
    },
    /** What a test reads. */
    describe: () => ({ halfSize, renders, size }),
    /** Frees the target and the pass material. */
    dispose: () => {
      target.dispose();
      material.dispose();
    },
    /**
     * Re-renders the map when the fit or the sun changed, or every `shadowInterval` frames; before the scene pass and
     * never inside it.
     */
    frame: () => {
      forceLit.value = tuning.forceLit ? 1 : 0;
      framesSince += 1;

      const changed = fit();

      if (!changed && framesSince < tuning.shadowInterval) return;
      framesSince = 0;
      sunAxis.value.copy(toSun);

      const saved = rendererUtils.resetRendererAndSceneState(
        renderer,
        scene,
        state
      );

      scene.overrideMaterial = material;
      renderer.setRenderObjectFunction(casters);
      renderer.setRenderTarget(target);
      renderer.render(scene, lightCamera);
      rendererUtils.restoreRendererAndSceneState(renderer, scene, saved);
      // The renderer sets the camera's coordinate system (WebGPU depth 0..1) on its first render.
      matrix.value.multiplyMatrices(
        lightCamera.projectionMatrix,
        lightCamera.matrixWorldInverse
      );
      renders += 1;
    },
    /**
     * The sun's visibility at a world point, 0 or 1, one nearest tap: outside the box it is lit (the far fog is not
     * shafted). Usable in compute and in fragment code.
     */
    visibility: (point: Node<'vec3'>) =>
      Fn(() => {
        const clip = matrix.mul(vec4(point, 1));
        const uv = vec2(
          clip.x.mul(0.5).add(0.5),
          float(0.5).sub(clip.y.mul(0.5))
        );
        const inside = uv.x
          .greaterThanEqual(0)
          .and(uv.x.lessThan(1))
          .and(uv.y.greaterThanEqual(0))
          .and(uv.y.lessThan(1));
        const stored = mapNode.load(texelOf(uv)).x;
        // Lit when no caster drew there (0) or the point is no farther from the sun than the caster's surface.
        const lit = select(
          stored.lessThan(point.dot(sunAxis).add(AXIS_OFFSET + AXIS_BIAS)),
          float(1),
          float(0)
        );

        return select(inside, lit, float(1)).max(forceLit);
      })()
  };
};

/** The volumetric shadow map: the success value of {@link createVolumetricShadow}. */
export type VolumetricShadow = ReturnType<typeof createVolumetricShadow>;
