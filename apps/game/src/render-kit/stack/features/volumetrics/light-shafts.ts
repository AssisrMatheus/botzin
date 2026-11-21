// The light shafts of Volumetrics `medium` (T-462; volumetrics.md "Light shafts by shadow-map march"): per pixel, at
// `shafts.scale` of the frame, the view ray from the camera to the scene depth (clipped to `shaftRange`) is marched in
// `shafts.steps` jittered steps, one tap of the volumetric shadow map each, weighted by the fog layers' extinction at
// the step and the transmittance before it, so shafts show where the fog is thick. The result `1 - exp( -illumination )`,
// capped by `shaftMaxDensity`, is blurred in the composite and added in the sun's colour through the layer's phase; the
// shadowed steps' share darkens the fog as the volume's shadowed cells do (`shadowAmbient`, `shadowStrength`), since the
// analytic fog under it is lit everywhere.
// Built as its own march, not r187 `GodraysNode`: that node reads `light.shadow.map` and `lightShadowMatrix( light )`,
// which only a shadow-casting light in the scene has (volumetrics.md "The volumetric shadow map"). It runs after the
// resolve, in the `resolve` slot (order 0.5, before depth of field), so a temporal resolve does not bypass it.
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

import type { PipelineStage, StageContext } from '../../pipeline.ts';
import type { VisibilityAt } from './fog-volume.ts';

import {
  exponentNode,
  heightsNode,
  type LayerFogUniforms,
  phaseNode
} from '../../world-fog-layers-node.ts';
import { goldenJitter, type VolumetricTuning } from './volumetric-params.ts';

/** The shafts stage's place in the `resolve` slot: after the resolve (0), before depth of field (1). */
export const SHAFTS_ORDER = 0.5;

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

          const visible = context.shadow(point);

          illumination.addAssign(visible.mul(optical).mul(transmittance));
          shadowed.addAssign(
            float(1).sub(visible).mul(optical).mul(transmittance)
          );
          transmittance.mulAssign(exp(optical.negate()));
        }
      );

      return vec4(illumination, shadowed, 0, 1);
    })();

  /** The stage: the blurred mask times the in-scatter colour toward the sun, added to the frame. */
  const stage: PipelineStage = {
    /** The composite over the previous stage, building the mask's RTT on the first build or a new scene pass. */
    build: (previous: Node, stageContext: StageContext) => {
      if (mask === undefined || maskPass !== stageContext.scenePass) {
        mask?.dispose();
        mask = rtt(march(stageContext.scenePass), null, null, {
          resolutionScale: scale
        });
        maskPass = stageContext.scenePass;
      }

      const source = mask;
      const colour = previous as Node<'vec4'>;

      return Fn(() => {
        // Five taps over a little more than one mask texel: the dither's blur (volumetrics.md, step 4).
        const sampled = source
          .sample(screenUV)
          .xy.mul(0.4)
          .add(
            source.sample(screenUV.add(texel.mul(vec2(1.5, 1.5)))).xy.mul(0.15)
          )
          .add(
            source.sample(screenUV.add(texel.mul(vec2(-1.5, 1.5)))).xy.mul(0.15)
          )
          .add(
            source.sample(screenUV.add(texel.mul(vec2(1.5, -1.5)))).xy.mul(0.15)
          )
          .add(
            source
              .sample(screenUV.add(texel.mul(vec2(-1.5, -1.5))))
              .xy.mul(0.15)
          );
        const amount = min(
          float(1).sub(exp(sampled.x.mul(density).negate())),
          maxDensity
        );
        const first = active[0];
        const mu = rayAt(screenUV).world.dot(toSun);
        // The sun's colour through the first layer's phase, normalised so an isotropic medium gives the sun colour
        // (the layer's sun weight scales its zero-mean lobe, not the shafts; `shaftDensity` is their strength).
        const tint =
          first === undefined
            ? vec3(0)
            : sunColour.mul(phaseNode(mu, first.anisotropy).mul(4 * Math.PI));

        // The shadowed fog loses what the volume's cells lose in shadow (`fog-volume.ts` inject): `1 - shadowAmbient`
        // of the first layer's ambient and `shadowStrength` of its sun lobe, weighted by the shadowed in-scatter.
        const loss =
          first === undefined
            ? vec3(0)
            : vec3(first.ambient)
                .mul(float(1).sub(shadowAmbient))
                .add(
                  vec3(first.sun)
                    .mul(sunColour)
                    .mul(phaseNode(mu, first.anisotropy))
                    .mul(shadowStrength)
                );
        const shafted = vec4(
          max(colour.rgb.sub(loss.mul(sampled.y)), vec3(0)).add(
            max(tint, vec3(0)).mul(amount)
          ),
          colour.a
        );
        // Debug views (`volumetrics.view`): 1 the shafts' amount, 2 the sun's visibility at the scene depth.
        const ray = rayAt(screenUV);
        const depthPoint = eye.add(
          ray.world.mul(
            stageContext.scenePass
              .getViewZNode()
              .div(min(ray.view.z, -1e-4))
              .min(range)
          )
        );
        const visible = context.shadow(depthPoint);

        return view
          .equal(1)
          .select(
            vec4(amount, sampled.y, 0, 1),
            view
              .equal(2)
              .select(
                vec4(vec3(visible), 1),
                context.shadowDebug === undefined
                  ? shafted
                  : view
                      .equal(3)
                      .select(
                        vec4(
                          vec3(
                            context.shadowDebug
                              .map(screenUV)
                              .greaterThan(0)
                              .select(float(1), float(0))
                          ),
                          1
                        ),
                        view
                          .equal(4)
                          .select(
                            vec4(
                              vec3(context.shadowDebug.depthAt(depthPoint)),
                              1
                            ),
                            shafted
                          )
                      )
              )
          );
      })();
    },
    enabled: true,
    id: 'light-shafts',
    order: SHAFTS_ORDER,
    slot: 'resolve'
  };

  return {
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
      jitter.value = goldenJitter(frameIndex);
      toSun.value.copy(sun.position).normalize();
      renderer.getDrawingBufferSize(size);
      texel.value.set(
        1 / Math.max(1, Math.floor(size.x * scale)),
        1 / Math.max(1, Math.floor(size.y * scale))
      );
    },
    stage
  };
};

/** The shafts: the success value of {@link createLightShafts}. */
export type LightShafts = ReturnType<typeof createLightShafts>;
