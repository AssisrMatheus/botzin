// The light shafts of Volumetrics `medium` (T-462; volumetrics.md "Light shafts by shadow-map march"): per pixel, at
// `shafts.scale` of the frame, the view ray from the camera to the scene depth (clipped to `shaftRange`) is marched in
// `shafts.steps` jittered steps, one tap of the volumetric shadow map each, splitting the fog's in-scatter weight into
// its lit and shadowed shares. The composite, blurred by a depth-aware 3x3 tent, adds what the fog volume's lit cells
// gain (`sunScatter` sun lobes) and takes away what its shadowed cells lose (`shadowAmbient`, `shadowStrength`), so
// `medium` and `high` read alike. It is applied to the scene pass's colour before the additive particles and before
// the resolve (`pipeline.ts`, the scene stage), so shafts never draw over the additive particles and a temporal resolve
// averages the jitter. Built as its own march, not r187 `GodraysNode`: that node reads `light.shadow.map` and
// `lightShadowMatrix( light )`, which only a shadow-casting light in the scene has.
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
import {
  exp,
  float,
  Fn,
  int,
  interleavedGradientNoise,
  Loop,
  max,
  min,
  normalize,
  rtt,
  screenCoordinate,
  screenUV,
  uniform,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  type Camera,
  type Color,
  Matrix4,
  type Node,
  Vector2,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { StageContext } from '../../pipeline.ts';
import type { VisibilityAt } from './fog-volume.ts';

import {
  exponentNode,
  heightsNode,
  type LayerFogUniforms,
  phaseNode
} from '../../world-fog-layers-node.ts';
import { goldenJitter, type VolumetricTuning } from './volumetric-params.ts';

/** The blur's taps over the mask: offsets in mask texels and tent weights. */
const TAPS = [
  [0, 0, 4],
  [1, 0, 2],
  [-1, 0, 2],
  [0, 1, 2],
  [0, -1, 2],
  [1, 1, 1],
  [-1, 1, 1],
  [1, -1, 1],
  [-1, -1, 1]
] as const;

/** What the shafts read. */
export type LightShaftsContext = Readonly<{
  camera: Camera;
  fog: LayerFogUniforms;
  /** Layers weighted (the level's cap). */
  layers: number;
  renderer: WebGPURenderer;
  shadow: VisibilityAt;
  /** Debug views 3 and 4: the map itself and a point's map depth. */
  shadowDebug?: Readonly<{
    depthAt: (point: Node<'vec3'>) => Node<'float'>;
    map: (uv: Node<'vec2'>) => Node<'float'>;
  }>;
  sun: Readonly<{ color: Color; position: Vector3 }>;
}>;

/** Creates the shafts stage at `scale` of the frame and `steps` march steps. */
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
export const createLightShafts = (
  context: LightShaftsContext,
  scale: number,
  steps: number,
  tuning: Readonly<VolumetricTuning>
) => {
  const { camera, fog, renderer, sun } = context;
  const eye = uniform(new Vector3());
  const cameraWorld = uniform(new Matrix4());
  const projectionInverse = uniform(new Matrix4());
  const stepCount = uniform(steps, 'int');
  const range = uniform(tuning.shaftRange);
  const density = uniform(tuning.shaftDensity);
  const maxDensity = uniform(tuning.shaftMaxDensity);
  const view = uniform(0, 'int');
  const shadowAmbient = uniform(tuning.shadowAmbient);
  const shadowStrength = uniform(tuning.shadowStrength);
  const sunScatter = uniform(tuning.sunScatter);
  const beamAnisotropy = uniform(tuning.beamAnisotropy);
  const beamMedium = uniform(tuning.beamMedium);
  const beamScatter = uniform(tuning.beamScatter);
  const beamLobe = uniform(tuning.beamLobe);
  const beamReach = uniform(tuning.shadowRange);
  const jitter = uniform(0);
  const texel = uniform(new Vector2(1, 1));
  const toSun = uniform(new Vector3(0, 1, 0));
  const sunColour = uniform(sun.color) as unknown as Node<'vec3'>;
  const active = fog.slots.slice(0, Math.max(1, context.layers));
  const size = new Vector2();
  let mask: ReturnType<typeof rtt> | undefined;
  let maskPass: StageContext['scenePass'] | undefined;

  /** The world direction through a screen position. */
  const rayAt = (uv: Node<'vec2'>) => {
    const ndc = vec2(uv.x.mul(2).sub(1), float(1).sub(uv.y.mul(2)));
    const view = projectionInverse.mul(vec4(ndc, 0.5, 1));
    const v = normalize(view.xyz.div(view.w));

    return { view: v, world: normalize(cameraWorld.mul(vec4(v, 0)).xyz) };
  };

  /** The march over one pixel of the mask: the shadowed in-scatter weight along its ray. */
  const march = (scenePass: StageContext['scenePass']) =>
    Fn(() => {
      const ray = rayAt(screenUV);
      const viewZ = scenePass.getViewZNode();
      // The ray's length to the depth, from view Z along a unit view direction.
      const toDepth = viewZ.div(min(ray.view.z, -1e-4));
      const length = min(toDepth, range);
      const step = length.div(stepCount.toFloat());
      const offset = interleavedGradientNoise(screenCoordinate.xy)
        .add(jitter)
        .fract();
      const illumination = float(0).toVar();
      // The in-scatter weight of the shadowed steps: the share of the fog's light the casters take away.
      const shadowed = float(0).toVar();
      const transmittance = float(1).toVar();
      // The shaft medium's lit path (`volumetrics.beamMedium`, T-450 fix wave): optically thin, so its in-scatter is its
      // density times the lit length, through the map fog's transmittance.
      const beamLit = float(0).toVar();

      Loop(
        { condition: '<', end: stepCount, start: int(0), type: 'int' },
        ({ i }: { i: Node<'int'> }) => {
          const t = i.toFloat().add(offset).mul(step);
          const point = eye.add(ray.world.mul(t));
          const sigma = float(0).toVar();

          for (const slot of active) {
            const { ceilingH, floorH } = heightsNode(slot, eye.y);

            sigma.addAssign(
              slot.shape.y
                .mul(
                  t.greaterThanEqual(slot.shape.x).select(float(1), float(0))
                )
                .mul(float(1).add(slot.shape.z.mul(t)))
                .mul(exp(exponentNode(slot, point.y, floorH, ceilingH)))
            );
          }

          const optical = sigma.mul(step);
          // Hillaire's per-segment in-scatter weight: T x ( 1 - e^-optical ).
          const keep = exp(optical.negate());
          const weight = transmittance.mul(float(1).sub(keep));
          const visible = context.shadow(point);

          illumination.addAssign(visible.mul(weight));
          shadowed.addAssign(float(1).sub(visible).mul(weight));
          beamLit.addAssign(
            visible
              .mul(transmittance)
              .mul(step)
              .mul(
                beamMedium.mul(
                  float(1).sub(
                    t
                      .sub(beamReach.mul(0.7))
                      .div(beamReach.mul(0.3))
                      .clamp(0, 1)
                  )
                )
              )
          );
          transmittance.mulAssign(keep);
        }
      );

      // The march's length (km) rides along for the depth-aware blur.
      return vec4(illumination, shadowed, length.mul(0.001), beamLit);
    })();

  /**
   * The composite over the scene pass's colour, before the additive particles are composited onto it (so shafts never
   * draw over them) and before any resolve (a temporal one averages the jitter). Builds the mask's RTT on the first call
   * or for a new scene pass.
   */
  const apply = (previous: Node, scenePass: StageContext['scenePass']) => {
    if (mask === undefined || maskPass !== scenePass) {
      mask?.dispose();
      mask = rtt(march(scenePass), null, null, { resolutionScale: scale });
      maskPass = scenePass;
    }

    const source = mask;
    const colour = previous as Node<'vec4'>;

    return Fn(() => {
      const ray = rayAt(screenUV);
      const toDepth = scenePass.getViewZNode().div(min(ray.view.z, -1e-4));
      const centre = min(toDepth, range).mul(0.001);
      // A 3x3 tent over the mask's texels, each tap weighted by how close its march length is to this pixel's: the
      // jitter's blur that stops at depth edges (volumetrics.md, step 4: bilateral blur, depth-aware composite).
      const sum = vec3(0).toVar();
      const total = float(0).toVar();

      for (const [dx, dy, w] of TAPS) {
        const tap = source.sample(screenUV.add(texel.mul(vec2(dx, dy))));
        const close = exp(
          tap.z.sub(centre).abs().div(centre.mul(0.08).add(0.002)).negate()
        ).mul(w);

        sum.addAssign(tap.xyw.mul(close));
        total.addAssign(close);
      }

      const sampled = sum.div(max(total, 1e-4));
      const first = active[0];
      const mu = ray.world.dot(toSun);
      // What the volume's cells gain lit and lose shadowed (`fog-volume.ts` inject), on the first layer, weighted by the
      // lit and shadowed in-scatter: the same look as `high`, on the analytic fog that is lit everywhere.
      const sunTerm =
        first === undefined
          ? vec3(0)
          : vec3(first.sun).mul(sunColour).mul(phaseNode(mu, first.anisotropy));
      const gain =
        first === undefined
          ? vec3(0)
          : vec3(first.sun)
              .mul(sunColour)
              .mul(phaseNode(mu, beamAnisotropy))
              .mul(sunScatter);
      const loss =
        first === undefined
          ? vec3(0)
          : vec3(first.ambient)
              .mul(float(1).sub(shadowAmbient))
              .add(sunTerm.mul(shadowStrength));
      const lit = min(sampled.x, maxDensity);
      // The shaft medium's beams: the sun through the beam lobe on its lit path (nothing where the casters shade it).
      const beams = sunColour
        .mul(phaseNode(mu, beamLobe))
        .mul(beamScatter)
        .mul(sampled.z);
      const shafted = vec4(
        max(
          colour.rgb.add(
            gain.mul(lit).sub(loss.mul(sampled.y)).add(beams).mul(density)
          ),
          vec3(0)
        ),
        colour.a
      );
      // Debug views (`volumetrics.view`): 1 the lit and shadowed weights, 2 the sun's visibility at the scene depth,
      // 3 the shadow map over the frame, 4 whether a caster covers the scene point's texel.
      const depthPoint = eye.add(ray.world.mul(min(toDepth, range)));
      const visible = context.shadow(depthPoint);
      const debugMap =
        context.shadowDebug === undefined
          ? vec4(0)
          : vec4(
              vec3(
                context.shadowDebug
                  .map(screenUV)
                  .greaterThan(0)
                  .select(float(1), float(0))
              ),
              1
            );
      const debugCover =
        context.shadowDebug === undefined
          ? vec4(0)
          : vec4(vec3(context.shadowDebug.depthAt(depthPoint)), 1);

      return view
        .equal(1)
        .select(
          vec4(sampled.x, sampled.y, 0, 1),
          view
            .equal(2)
            .select(
              vec4(vec3(visible), 1),
              view
                .equal(3)
                .select(debugMap, view.equal(4).select(debugCover, shafted))
            )
        );
    })();
  };

  return {
    apply,
    /** What a test reads. */
    describe: () => ({ scale, steps }),
    /** Frees the mask. */
    dispose: () => {
      mask?.dispose();
      mask = undefined;
    },
    /** Writes this frame's camera, tuning and jitter. */
    frame: (frameIndex: number) => {
      camera.updateMatrixWorld();
      eye.value.setFromMatrixPosition(camera.matrixWorld);
      cameraWorld.value.copy(camera.matrixWorld);
      projectionInverse.value.copy(camera.projectionMatrixInverse);
      range.value = tuning.shaftRange;
      density.value = tuning.shaftDensity;
      maxDensity.value = tuning.shaftMaxDensity;
      view.value = tuning.view;
      shadowAmbient.value = tuning.shadowAmbient;
      shadowStrength.value = tuning.shadowStrength;
      sunScatter.value = tuning.sunScatter;
      beamAnisotropy.value = tuning.beamAnisotropy;
      beamMedium.value = tuning.beamMedium;
      beamScatter.value = tuning.beamScatter;
      beamLobe.value = tuning.beamLobe;
      beamReach.value = tuning.shadowRange;
      jitter.value = goldenJitter(frameIndex);
      toSun.value.copy(sun.position).normalize();
      renderer.getDrawingBufferSize(size);
      texel.value.set(
        1 / Math.max(1, Math.floor(size.x * scale)),
        1 / Math.max(1, Math.floor(size.y * scale))
      );
    }
  };
};

/** The shafts: the success value of {@link createLightShafts}. */
export type LightShafts = ReturnType<typeof createLightShafts>;
