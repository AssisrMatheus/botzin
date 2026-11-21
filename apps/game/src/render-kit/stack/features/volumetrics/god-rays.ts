// Screen-space god rays (T-467 round 4; volumetrics.md "Screen-space god rays"): the crepuscular beams of Volumetrics
// `medium` and above, after Mitchell, "Volumetric Light Scattering as a Post-Process" (GPU Gems 3, ch. 13): an occlusion
// mask (the sky bright near the sun, geometry black) marched radially toward the sun's screen position with a decaying
// weight, at a quarter of the resolution, jittered per pixel and per frame (the temporal resolve averages the jitter). The mask is
// the scene's own: sky where the depth reaches the far plane, weighted by the sky's luminance at the sun (overcast or a storm
// at the sun gives weaker beams than clear sky, so cloud cover scales them) and by its screen distance from the sun.
// The beams are added to the scene's linear colour before the tone curve, tinted by the sun's colour, weighted by the air
// between the camera and each pixel (the near playfield takes no veil), and faded as the sun leaves the screen or turns
// behind the camera. The froxel volume and the shadow-map march stay for the fog; they never read as beams on real maps
// (`work/t-450/fix-a/w3-sunward9-sheet.png`). Built as its own pass, not r187 `GodraysNode` (which marches the shadow map
// in view space, the technique that did not read here).
// spec: docs/modern-rendering/volumetrics.md#screen-space-god-rays
import {
  dot,
  exp,
  float,
  Fn,
  int,
  interleavedGradientNoise,
  Loop,
  perspectiveDepthToViewZ,
  rtt,
  screenCoordinate,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  type Camera,
  type Color,
  type Node,
  type PerspectiveCamera,
  Vector2,
  Vector3
} from 'three/webgpu';

import type { StageContext } from '../../pipeline.ts';

import { goldenJitter, type VolumetricTuning } from './volumetric-params.ts';

/** The resolution of the march against the frame (a quarter: the beams are low-frequency; 0.5 cost 0.55 to 0.9 ms at 2560x1440). */
const GOD_RAY_SCALE = 0.25;
/** The occlusion mask's resolution against the frame. */
const MASK_SCALE = 0.25;
/** Rec. 709 luminance weights. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** What the god rays read. */
export type GodRaysContext = Readonly<{
  camera: Camera;
  sun: Readonly<{ color: Color; position: Vector3 }>;
}>;

/** Creates the god-ray pass (its low-resolution target is made on the first composite). */
// spec: docs/modern-rendering/volumetrics.md#screen-space-god-rays
export const createGodRays = (
  context: GodRaysContext,
  tuning: Readonly<VolumetricTuning>
) => {
  const { camera, sun } = context;
  const sunUv = uniform(new Vector2(0.5, 0.5));
  const aspect = uniform(1);
  const fade = uniform(0);
  const near = uniform(0.1);
  const far = uniform(1000);
  const samples = uniform(Math.round(tuning.godRaySamples), 'int');
  const density = uniform(tuning.godRayDensity);
  const decay = uniform(tuning.godRayDecay);
  const intensity = uniform(tuning.godRayIntensity);
  const sunFalloff = uniform(tuning.godRaySun);
  const air = uniform(tuning.godRayAir);
  const jitter = uniform(0);
  const view = uniform(0, 'int');
  const sunColour = uniform(sun.color) as unknown as Node<'vec3'>;
  const toSun = new Vector3();
  const projected = new Vector3();
  const forward = new Vector3();
  const eye = new Vector3();
  let beams: ReturnType<typeof rtt> | undefined;
  let mask: ReturnType<typeof rtt> | undefined;
  let beamsPass: StageContext['scenePass'] | undefined;

  /**
   * The occlusion mask at a quarter of the frame: the sky (depth near the far plane) weighted by its screen distance from
   * the sun, geometry 0. One depth tap per texel; the march reads this small target instead of the full-resolution depth
   * (16 scattered depth taps a pixel cost 0.42 ms at 2560x1440).
   */
  const maskOf = (scenePass: StageContext['scenePass']) =>
    Fn(() => {
      const z = perspectiveDepthToViewZ(
        scenePass.getTextureNode('depth').sample(screenUV).r,
        near,
        far
      ).negate();
      // The sky: depth near the far plane (the Modern sky dome draws inside it, at the visible distance).
      const sky = smoothstep(far.mul(0.5), far.mul(0.7), z);
      const toward = screenUV.sub(sunUv).mul(vec2(aspect, 1));
      const source = exp(dot(toward, toward).sqrt().mul(sunFalloff).negate());

      return vec4(sky.mul(source), 0, 0, 1);
    })();

  /** The radial march over the mask at one pixel of the low-resolution target. */
  const marchOf = (
    scenePass: StageContext['scenePass'],
    mask: ReturnType<typeof rtt>
  ) =>
    Fn(() => {
      // The sky's brightness at the sun, one tap per pixel: overcast or a storm at the sun gives weaker beams than a
      // clear sky (the cloud cover's scale).
      const lit = dot(scenePass.getTextureNode().sample(sunUv).rgb, vec3(...LUMA))
        .min(1)
        .toVar();
      const step = sunUv.sub(screenUV).mul(density).div(samples.toFloat());
      const offset = interleavedGradientNoise(screenCoordinate.xy)
        .add(jitter)
        .fract();
      const coord = screenUV.add(step.mul(offset)).toVar();
      const weight = float(1).toVar();
      const sum = float(0).toVar();

      Loop(
        { condition: '<', end: samples, start: int(0), type: 'int' },
        () => {
          sum.addAssign(mask.sample(coord).r.mul(weight));
          weight.mulAssign(decay);
          coord.addAssign(step);
        }
      );

      return vec4(sum.mul(lit).div(samples.toFloat()), 0, 0, 1);
    })();

  /** The beams over the scene's linear colour (before the tone curve); builds the target on the first call. */
  const apply = (previous: Node, scenePass: StageContext['scenePass']) => {
    if (beams === undefined || mask === undefined || beamsPass !== scenePass) {
      beams?.dispose();
      mask?.dispose();
      mask = rtt(maskOf(scenePass), null, null, {
        resolutionScale: MASK_SCALE
      });
      beams = rtt(marchOf(scenePass, mask), null, null, {
        resolutionScale: GOD_RAY_SCALE
      });
      beamsPass = scenePass;
    }

    const source = beams;
    const colour = previous as Node<'vec4'>;

    return Fn(() => {
      const z = scenePass.getViewZNode().negate();
      // The light the air between the eye and the pixel scatters toward it: none on the near playfield.
      const reach = float(1).sub(exp(z.mul(air).negate()));
      const ray = source.sample(screenUV).r;
      const beamed = vec4(
        colour.rgb.add(
          sunColour.mul(ray.mul(reach).mul(intensity).mul(fade))
        ),
        colour.a
      );
      // Debug views (`volumetrics.view`): 5 the march's result, 6 the sky mask at the pixel.
      const sky = smoothstep(far.mul(0.5), far.mul(0.7), z);

      return view
        .equal(5)
        .select(
          vec4(vec3(ray), 1),
          view.equal(6).select(vec4(vec3(sky), 1), beamed)
        );
    })();
  };

  return {
    apply,
    /** What a test reads: the sun's screen position and fade this frame. */
    describe: () => ({
      fade: fade.value,
      samples: samples.value,
      scale: GOD_RAY_SCALE,
      sunUv: [sunUv.value.x, sunUv.value.y]
    }),
    /** Frees the target. */
    dispose: () => {
      beams?.dispose();
      mask?.dispose();
      beams = undefined;
      mask = undefined;
    },
    /**
     * Writes this frame's sun position on screen, its fade and the tuning (nothing allocated). The fade is 1 while the
     * sun is on screen and in front, falls to 0 as it leaves by a third of the screen, and is 0 behind the camera.
     */
    frame: (frameIndex: number) => {
      camera.updateMatrixWorld();
      toSun.copy(sun.position).normalize();
      camera.getWorldDirection(forward);

      const facing = forward.dot(toSun);

      eye.setFromMatrixPosition(camera.matrixWorld);
      projected.copy(toSun).multiplyScalar(1000).add(eye).project(camera);

      // `screenUV` runs from the top left (WebGPU), so v is flipped from NDC.
      const u = (projected.x + 1) / 2;
      const v = (1 - projected.y) / 2;
      const outside = Math.max(0, -u, u - 1, -v, v - 1);
      const perspective = camera as Partial<PerspectiveCamera>;

      sunUv.value.set(u, v);
      fade.value =
        facing <= 0.05
          ? 0
          : Math.min(1, (facing - 0.05) / 0.2) *
            Math.max(0, 1 - outside / 0.35);
      aspect.value = perspective.aspect ?? 1;
      near.value = perspective.near ?? 0.1;
      far.value = perspective.far ?? 1000;
      samples.value = Math.round(tuning.godRaySamples);
      density.value = tuning.godRayDensity;
      decay.value = tuning.godRayDecay;
      intensity.value = tuning.godRayIntensity;
      sunFalloff.value = tuning.godRaySun;
      air.value = tuning.godRayAir;
      view.value = tuning.view;
      jitter.value = goldenJitter(frameIndex);
    }
  };
};

/** The god rays: the success value of {@link createGodRays}. */
export type GodRays = ReturnType<typeof createGodRays>;
