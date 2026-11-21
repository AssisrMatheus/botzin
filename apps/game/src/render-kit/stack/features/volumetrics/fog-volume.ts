// The froxel fog volume of Volumetrics `high` and `ultra` (T-462; volumetrics.md "The fog volume"): a grid of cells
// across the camera's frustum, cubic slices out to the fog's range, written by two compute passes before the scene pass
// and read by every material's fog (one filtered 3D lookup). Inject evaluates the map's fog layers (fog.md) at each
// cell, lit by the sun through the volumetric shadow map and the cloud shadow, plus local fog volumes and the local-light
// in-scatter input, and blends the result with last frame's cell reprojected (the history lives here, in the in-scatter
// volume, as Hillaire and Wronski filter theirs). Integrate walks each column front to back with the exact per-cell form
// and adds the lightning flashes after the history, so a flash never trails. Three volumes: two in-scatter volumes in
// turn (one written, the other last frame's) and the integrated one the materials read.
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
import {
  exp,
  float,
  Fn,
  globalId,
  If,
  int,
  interleavedGradientNoise,
  ivec3,
  Loop,
  max,
  mix,
  normalize,
  select,
  texture3D,
  textureStore,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  type Camera,
  type Color,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  type Node,
  Storage3DTexture,
  Vector3,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import {
  exponentNode,
  heightsNode,
  type LayerFogUniforms,
  phaseNode
} from '../../world-fog-layers-node.ts';
import { ISOTROPIC_PHASE } from '../../world-fog-layers.ts';
import {
  goldenJitter,
  LAMP_ANISOTROPY,
  type LocalFogVolume,
  MAX_FLASHES,
  MAX_LOCAL_VOLUMES,
  MAX_VOLUME_LAMPS,
  type VolumeFlash,
  type VolumeLamp,
  type VolumetricTuning
} from './volumetric-params.ts';

/** Camera moves past this many metres in a frame, or turns past this cosine, re-seed the history (a camera cut). */
const CUT_METRES = 20;
const CUT_COSINE = 0.9;

/** One `vec4` of a uniform array (the installed types leave the element untyped). */
const vec4At = (
  array: ReturnType<typeof uniformArray>,
  index: Node<'int'> | number
) => array.element(index) as unknown as Node<'vec4'>;

/**
 * A compute node over a 2D or 3D dispatch of workgroups: r187 `compute( node, count, workgroupSize )` takes a dispatch
 * size array as `count` (`ComputeNode.js:300-311`); the installed `@types/three` declares a number only.
 */
const dispatch = (node: Node, workgroups: readonly number[], size: number[]) =>
  (
    node as unknown as {
      compute: (
        count: readonly number[],
        workgroupSize: number[]
      ) => ReturnType<Node['compute']>;
    }
  ).compute(workgroups, size);

/** What the volume reads. */
export type FogVolumeContext = Readonly<{
  camera: Camera;
  /** The fog's shared layer uniforms (the same slots the per-fragment evaluators read). */
  fog: LayerFogUniforms;
  /** Layers injected (the level's cap). */
  layers: number;
  /** The layers' drifting 3D noise (`fog.volumeNoise`, `ultra`): a tiling noise volume, or none. */
  noise?: Storage3DTexture;
  renderer: WebGPURenderer;
  /** The volumetric shadow map's visibility. */
  shadow: VisibilityAt;
  /** The lighting's sun: its colour and its position toward the sun. */
  sun: Readonly<{ color: Color; position: Vector3 }>;
}>;

/** The inputs the passes are built over; a change rebuilds the passes, never the volumes the materials read. */
export type FogVolumeSources = Readonly<{
  /** The cloud shadow at a world point (T-460), or none with Clouds `classic`. */
  cloudShadow: undefined | VisibilityAt;
}>;

/** A node that gives the sun's visibility (0..1) at a world point. */
export type VisibilityAt = (point: Node<'vec3'>) => Node<'float'>;

/** Creates the three volumes and the two compute passes at `grid` cells, with history weight `history`. */
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
export const createFogVolume = (
  context: FogVolumeContext,
  grid: readonly [number, number, number],
  history: number,
  tuning: Readonly<VolumetricTuning>,
  lampLight: Readonly<{ decay: number; gain: number }> = { decay: 2, gain: 1 }
) => {
  const { camera, fog, renderer, sun } = context;
  const [X, Y, Z] = grid;
  /** A half-float RGBA volume of the grid: write-only storage in one pass, filtered reads in the others. */
  const make = (name: string) => {
    const volume = new Storage3DTexture(X, Y, Z);

    volume.type = HalfFloatType;
    volume.magFilter = LinearFilter;
    volume.minFilter = LinearFilter;
    volume.name = name;

    return volume;
  };
  // ( in-scatter per metre, extinction per metre ) per cell, two in turn; and ( L, 1 - T ) to each slice's far end.
  const scatter = [
    make('volumetrics: in-scatter A'),
    make('volumetrics: in-scatter B')
  ] as const;
  const integrated = make('volumetrics: integrated');

  const range = uniform(500);
  const eye = uniform(new Vector3());
  const previousEye = uniform(new Vector3());
  const cameraWorld = uniform(new Matrix4());
  const projectionInverse = uniform(new Matrix4());
  const viewProjection = uniform(new Matrix4());
  const previousViewProjection = uniform(new Matrix4());
  const historyWeight = uniform(0);
  const jitter = uniform(0.5);
  const jitterOn = uniform(1);
  const shadowStrength = uniform(tuning.shadowStrength);
  const shadowAmbient = uniform(tuning.shadowAmbient);
  const sunScatter = uniform(tuning.sunScatter);
  const beamAnisotropy = uniform(tuning.beamAnisotropy);
  const airDensity = uniform(tuning.airDensity);
  const airAmbient = uniform(tuning.airAmbient);
  const airScatter = uniform(tuning.airScatter);
  const airReach = uniform(tuning.shadowRange);
  const beamMedium = uniform(tuning.beamMedium);
  const beamExtinction = uniform(tuning.beamExtinction);
  const beamScatter = uniform(tuning.beamScatter);
  const beamLobe = uniform(tuning.beamLobe);
  const noiseDrift = uniform(new Vector3());
  const noiseScale = uniform(tuning.noiseScale);
  const noiseAmount = uniform(tuning.noiseAmount);

  const sunColour = uniform(sun.color) as unknown as Node<'vec3'>;
  const toSun = uniform(new Vector3(0, 1, 0));
  const flashPositions = uniformArray(
    Array.from({ length: MAX_FLASHES }, () => new Vector4()),
    'vec4'
  );
  const flashColours = uniformArray(
    Array.from({ length: MAX_FLASHES }, () => new Vector4()),
    'vec4'
  );
  const volumeCentres = uniformArray(
    Array.from({ length: MAX_LOCAL_VOLUMES }, () => new Vector4()),
    'vec4'
  );
  const volumeSizes = uniformArray(
    Array.from({ length: MAX_LOCAL_VOLUMES }, () => new Vector4()),
    'vec4'
  );
  const volumeColours = uniformArray(
    Array.from({ length: MAX_LOCAL_VOLUMES }, () => new Vector4()),
    'vec4'
  );
  const lampPositions = uniformArray(
    Array.from({ length: MAX_VOLUME_LAMPS }, () => new Vector4()),
    'vec4'
  );
  const lampColours = uniformArray(
    Array.from({ length: MAX_VOLUME_LAMPS }, () => new Vector4()),
    'vec4'
  );
  const lampCount = uniform(0, 'int');
  // The local lights' falloff exponent and gain (T-463 `localLights.decay`, `.gain`) times `lampScatter`.
  const lampDecay = uniform(1);
  const lampGain = uniform(1);
  const active = fog.slots.slice(0, Math.max(1, context.layers));

  /** View distance of slice coordinate `s` (cubic spacing). */
  const sliceDistance = (s: Node<'float'>) => range.mul(s.div(Z).pow(3));
  /** The world direction through a cell column's centre. */
  const columnDirection = (x: Node<'int'>, y: Node<'int'>) => {
    const ndc = vec2(
      x.toFloat().add(0.5).div(X).mul(2).sub(1),
      y.toFloat().add(0.5).div(Y).mul(2).sub(1)
    );
    const view = projectionInverse.mul(vec4(ndc, 0.5, 1));
    const direction = cameraWorld.mul(vec4(view.xyz.div(view.w), 0)).xyz;

    return normalize(direction);
  };
  /** The extinction of the local fog volumes at a point, and their colour weighted by it. */
  const localVolumes = (point: Node<'vec3'>) => {
    const sigma = float(0).toVar();
    const source = vec3(0).toVar();

    for (let index = 0; index < MAX_LOCAL_VOLUMES; index += 1) {
      const centre = vec4At(volumeCentres, index);
      const size = vec4At(volumeSizes, index);
      const colour = vec4At(volumeColours, index);
      const offset = point.sub(centre.xyz).div(max(size.xyz, vec3(1e-3)));
      // Box: the largest axis; ellipsoid: the length (shape in `size.w`: 1 = box). Edge: `colour.w` of the half size.
      const reach = select(
        size.w.greaterThan(0.5),
        max(max(offset.x.abs(), offset.y.abs()), offset.z.abs()),
        offset.length()
      );
      const edge = max(colour.w, 1e-3);
      const weight = float(1).sub(
        reach.sub(float(1).sub(edge)).div(edge).clamp(0, 1)
      );
      const s = centre.w.mul(weight);

      sigma.addAssign(s);
      source.addAssign(colour.xyz.mul(s));
    }

    return { sigma, source };
  };

  /** The inject pass writing `scatter[ write ]` with the history from the other volume. */
  const inject = (write: 0 | 1, sources: FogVolumeSources) =>
    dispatch(
      Fn(() => {
        const cell = ivec3(globalId);

        If(
          cell.x
            .lessThan(int(X))
            .and(cell.y.lessThan(int(Y)))
            .and(cell.z.lessThan(int(Z))),
          () => {
            const direction = columnDirection(cell.x, cell.y);
            // The cell's sample inside its slice: blue-noise-like interleaved gradient noise plus the golden ratio per frame.
            const noise = interleavedGradientNoise(
              vec2(
                cell.x.toFloat().add(cell.z.toFloat().mul(5.588)),
                cell.y.toFloat()
              )
            )
              .add(jitter)
              .fract();
            const offset = mix(float(0.5), noise, jitterOn);
            const distance = sliceDistance(cell.z.toFloat().add(offset));
            const cellNear = sliceDistance(cell.z.toFloat());
            const cellFar = sliceDistance(cell.z.toFloat().add(1));
            const point = eye.add(direction.mul(distance)).toVar();
            const visibility = context.shadow(point).toVar();

            if (sources.cloudShadow !== undefined)
              visibility.mulAssign(sources.cloudShadow(point));

            const mu = direction.dot(toSun);
            // The layers' drifting noise (volumetrics.md "Weather mood"): mean 1, `noiseAmount` deep, moving with the
            // drawn wind; 1 without the noise volume.
            const noiseFactor =
              context.noise === undefined
                ? float(1)
                : mix(
                    float(1),
                    texture3D(
                      context.noise,
                      point.add(noiseDrift).div(noiseScale),
                      float(0)
                    ).r.mul(2),
                    noiseAmount
                  ).toVar();
            const sigma = float(0).toVar();
            const source = vec3(0).toVar();

            for (const slot of active) {
              const { ceilingH, floorH } = heightsNode(slot, eye.y);
              // The share of the cell past the layer's hard start (as the march's segments): a start inside a cell
              // gives that cell part of its density, not all or nothing at the jittered sample.
              const density = cellFar
                .sub(slot.shape.x)
                .div(max(cellFar.sub(cellNear), 1e-3))
                .clamp(0, 1)
                .mul(slot.shape.y)
                .mul(float(1).add(slot.shape.z.mul(distance)))
                .mul(exp(exponentNode(slot, point.y, floorH, ceilingH)))
                .mul(noiseFactor);
              const sunTerm = vec3(slot.sun).mul(sunColour);
              const phase = phaseNode(mu, slot.anisotropy);
              // The per-fragment colour when lit (fog.md "Sun": zero-mean lobe); where shadowed, the ambient keeps
              // `shadowAmbient` of itself (the sky the caster hides) and `shadowStrength` sun lobes go.
              // Lit: the per-fragment colour (fog.md "Sun", the zero-mean lobe) plus `sunScatter` lobes of direct sun,
              // the beams; shadowed: no direct sun, `shadowStrength` lobes less, and `shadowAmbient` of the ambient.
              const colour = max(
                vec3(slot.ambient)
                  .mul(mix(shadowAmbient, float(1), visibility))
                  .add(sunTerm.mul(phase.sub(ISOTROPIC_PHASE)))
                  .add(
                    sunTerm
                      .mul(phaseNode(mu, beamAnisotropy))
                      .mul(sunScatter)
                      .mul(visibility)
                      .sub(
                        sunTerm
                          .mul(phase)
                          .mul(shadowStrength)
                          .mul(float(1).sub(visibility))
                      )
                  ),
                vec3(0)
              );

              sigma.addAssign(density);
              source.addAssign(colour.mul(density));
            }

            // The beam medium (`volumetrics.airDensity`): a thin haze of the first layer's colour within the
            // volumetric shadow map's reach, fading out over its last 30 %, whose sun scatter through the beam lobe is
            // what the shadow map carves into readable shafts where the map's own fog starts far from the camera.
            const first = active[0];

            if (first !== undefined) {
              const air = airDensity.mul(
                float(1).sub(
                  distance
                    .sub(airReach.mul(0.7))
                    .div(airReach.mul(0.3))
                    .clamp(0, 1)
                )
              );
              const airColour = vec3(first.ambient)
                .mul(airAmbient)
                .mul(mix(shadowAmbient, float(1), visibility))
                .add(
                  sunColour
                    .mul(phaseNode(mu, beamAnisotropy))
                    .mul(airScatter)
                    .mul(visibility)
                );

              sigma.addAssign(air);
              source.addAssign(airColour.mul(air));
            }

            // The shaft medium (`volumetrics.beamMedium`, T-450 fix wave): its own density, independent of the playfield
            // haze, over the same reach; it scatters only the sun through the beam lobe where the shadow map sees it, so a
            // cell under a caster gains nothing (the beams' contrast) and nothing veils the shade. Its extinction is a
            // small share of its scattering (`beamExtinction`).
            const beam = beamMedium.mul(
              float(1).sub(
                distance
                  .sub(airReach.mul(0.7))
                  .div(airReach.mul(0.3))
                  .clamp(0, 1)
              )
            );
            const beamSigma = beam.mul(beamExtinction);

            sigma.addAssign(beamSigma);
            source.addAssign(
              sunColour
                .mul(phaseNode(mu, beamLobe))
                .mul(beamScatter)
                .mul(visibility)
                .mul(beam)
            );

            const local = localVolumes(point);

            sigma.addAssign(local.sigma);
            source.addAssign(local.source);

            // Placed lamps (`fog.volumeLamps`): unshadowed, r187's windowed falloff, a forward-peaked lobe, weighted by the
            // cell's extinction (volumetrics.md "Lights").
            Loop(
              { condition: '<', end: lampCount, start: int(0), type: 'int' },
              ({ i }: { i: Node<'int'> }) => {
                const at = vec4At(lampPositions, i);
                const tint = vec4At(lampColours, i);
                const offset = point.sub(at.xyz);
                const d2 = offset.dot(offset);
                const ratio = d2.div(max(at.w.mul(at.w), 1e-6));
                const window = float(1).sub(ratio.mul(ratio)).clamp(0, 1);
                const falloff = float(1)
                  .div(max(d2.pow(lampDecay.mul(0.5)), 0.01))
                  .mul(
                    select(at.w.greaterThan(0), window.mul(window), float(1))
                  );
                const cosine = direction.dot(offset.div(max(d2.sqrt(), 1e-4)));

                source.addAssign(
                  tint.xyz
                    .mul(lampGain)
                    .mul(falloff)
                    .mul(phaseNode(cosine, float(LAMP_ANISOTROPY)))
                    .mul(sigma)
                );
              }
            );

            const current = vec4(source, sigma);
            // Last frame's cell at this cell's centre (not its jittered sample: a jittered read would blend the next
            // slice in every frame and let the fog creep toward the camera): its camera's screen position and slice.
            const centre = eye.add(
              direction.mul(sliceDistance(cell.z.toFloat().add(0.5)))
            );
            const clip = previousViewProjection.mul(vec4(centre, 1));
            const ndc = clip.xy.div(max(clip.w, 1e-6));
            const back = centre.sub(previousEye).length();
            const uvw = vec3(
              ndc.x.mul(0.5).add(0.5),
              ndc.y.mul(0.5).add(0.5),
              back.div(max(range, 1e-3)).pow(1 / 3)
            );
            const inside = clip.w
              .greaterThan(0)
              .and(uvw.x.greaterThanEqual(0))
              .and(uvw.x.lessThanEqual(1))
              .and(uvw.y.greaterThanEqual(0))
              .and(uvw.y.lessThanEqual(1))
              .and(uvw.z.lessThanEqual(1));
            const previous = texture3D(
              scatter[write === 0 ? 1 : 0],
              uvw,
              float(0)
            );
            const blended = select(
              inside,
              mix(current, previous, historyWeight),
              current
            );

            textureStore(scatter[write], cell, blended).toWriteOnly();
          }
        );
      })(),
      [Math.ceil(X / 4), Math.ceil(Y / 4), Math.ceil(Z / 4)],
      [4, 4, 4]
    ).setName('volumetrics: inject');

  /** The integrate pass reading `scatter[ read ]`. */
  const integrate = (read: 0 | 1) =>
    dispatch(
      Fn(() => {
        const x = int(globalId.x);
        const y = int(globalId.y);

        If(x.lessThan(int(X)).and(y.lessThan(int(Y))), () => {
          const direction = columnDirection(x, y);
          const light = vec3(0).toVar();
          const flash = vec3(0).toVar();
          const transmittance = float(1).toVar();

          Loop(
            { end: int(Z), start: int(0), type: 'int' },
            ({ i }: { i: Node<'int'> }) => {
              const near = sliceDistance(i.toFloat());
              const far = sliceDistance(i.toFloat().add(1));
              const length = far.sub(near);
              const uvw = vec3(
                x.toFloat().add(0.5).div(X),
                y.toFloat().add(0.5).div(Y),
                i.toFloat().add(0.5).div(Z)
              );
              const cell = texture3D(scatter[read], uvw, float(0));
              const sigma = max(cell.w, 0);
              const colour = cell.xyz.div(max(sigma, 1e-9));
              const keep = exp(sigma.mul(length).negate());

              light.addAssign(
                transmittance.mul(colour).mul(float(1).sub(keep))
              );

              // Lightning, per frame and outside the history (volumetrics.md "Lights"): isotropic in-scatter of each live
              // flash at the slice's middle, falling to half at the flash's radius.
              const middle = eye.add(direction.mul(near.add(far).mul(0.5)));

              for (let index = 0; index < MAX_FLASHES; index += 1) {
                const at = vec4At(flashPositions, index);
                const tint = vec4At(flashColours, index);
                const toFlash = middle.sub(at.xyz).length().div(max(tint.w, 1));
                const reach = at.w.div(toFlash.mul(toFlash).add(1));

                flash.addAssign(
                  tint.xyz
                    .mul(reach)
                    .mul(sigma.mul(length))
                    .mul(transmittance)
                    .mul(ISOTROPIC_PHASE)
                );
              }

              transmittance.mulAssign(keep);
              textureStore(
                integrated,
                ivec3(x, y, i),
                vec4(light.add(flash), float(1).sub(transmittance))
              ).toWriteOnly();
            }
          );
        });
      })(),
      [Math.ceil(X / 8), Math.ceil(Y / 8)],
      [8, 8]
    ).setName('volumetrics: integrate');

  /** Builds both frames' passes over the sources. */
  const build = (sources: FogVolumeSources) =>
    [
      { inject: inject(0, sources), integrate: integrate(0) },
      { inject: inject(1, sources), integrate: integrate(1) }
    ] as const;
  let sources: FogVolumeSources = { cloudShadow: undefined };
  let passes = build(sources);
  /** Passes replaced by `setSources`, freed after the next frame ran the new ones. */
  let retired: (typeof passes)[] = [];
  /** Frees a set of passes. */
  const free = (old: typeof passes) => {
    for (const pass of old) {
      pass.inject.dispose();
      pass.integrate.dispose();
    }
  };
  const lastForward = new Vector3();
  const forward = new Vector3();
  const scratch = new Matrix4();
  let frame = 0;
  let cuts = 0;
  let seeded = false;

  return {
    /** What a test reads. */
    describe: () => ({
      cells: X * Y * Z,
      cloudShadow: sources.cloudShadow !== undefined,
      cuts,
      grid: [X, Y, Z],
      history,
      lamps: lampCount.value,
      megabytes: Math.round((X * Y * Z * 8 * 3) / 1e5) / 10
    }),
    /** Frees the volumes and the passes. */
    dispose: () => {
      free(passes);
      for (const old of retired) free(old);
      retired = [];

      scatter[0].dispose();
      scatter[1].dispose();
      integrated.dispose();
    },
    /**
     * Writes this frame's camera, sun and look into the uniforms and runs inject then integrate. `fogRange` is the
     * fog's range (`range` lever 0) unless the lever sets one.
     */
    frame: (
      clock?: Readonly<{
        seconds: number;
        windSpeed: number;
        windX: number;
        windY: number;
      }>
    ) => {
      // The noise drifts with the drawn wind (Torque x, y are scene x, -z).
      if (clock !== undefined) {
        const travel = clock.seconds * clock.windSpeed;

        noiseDrift.value.set(-clock.windX * travel, 0, clock.windY * travel);
      }

      camera.updateMatrixWorld();
      // Last frame's camera first: the history reprojects into it.
      previousViewProjection.value.copy(viewProjection.value);
      previousEye.value.copy(eye.value);
      eye.value.setFromMatrixPosition(camera.matrixWorld);
      cameraWorld.value.copy(camera.matrixWorld);
      projectionInverse.value.copy(camera.projectionMatrixInverse);
      viewProjection.value.multiplyMatrices(
        camera.projectionMatrix,
        scratch.copy(camera.matrixWorld).invert()
      );
      camera.getWorldDirection(forward);

      const cut =
        !seeded ||
        eye.value.distanceTo(previousEye.value) > CUT_METRES ||
        forward.dot(lastForward) < CUT_COSINE;

      if (cut) cuts += 1;
      lastForward.copy(forward);
      seeded = true;
      historyWeight.value = cut ? 0 : history;
      range.value = tuning.range > 0 ? tuning.range : fog.range.value;
      jitterOn.value = tuning.jitter ? 1 : 0;
      jitter.value = goldenJitter(frame);
      shadowStrength.value = tuning.shadowStrength;
      shadowAmbient.value = tuning.shadowAmbient;
      sunScatter.value = tuning.sunScatter;
      beamAnisotropy.value = tuning.beamAnisotropy;
      airDensity.value = tuning.airDensity;
      airAmbient.value = tuning.airAmbient;
      airScatter.value = tuning.airScatter;
      airReach.value = tuning.shadowRange;
      beamMedium.value = tuning.beamMedium;
      beamExtinction.value = tuning.beamExtinction;
      beamScatter.value = tuning.beamScatter;
      beamLobe.value = tuning.beamLobe;
      lampGain.value = tuning.lampScatter * lampLight.gain;
      lampDecay.value = lampLight.decay;
      noiseScale.value = tuning.noiseScale;
      noiseAmount.value = tuning.noiseAmount;

      toSun.value.copy(sun.position).normalize();

      const pass = passes[frame % 2];

      if (pass !== undefined) {
        void renderer.compute(pass.inject);
        void renderer.compute(pass.integrate);
      }

      frame += 1;
      for (const old of retired) free(old);
      retired = [];
    },
    /**
     * The fog at a world point `distance` metres from the camera, or `undefined` outside the volume's frustum: the
     * transmittance and the in-scatter from one filtered lookup at its screen position and slice (`lookupW`).
     */
    lookup: (point: Node<'vec3'>, distance: Node<'float'>) => {
      const clip = viewProjection.mul(vec4(point, 1));
      const ndc = clip.xy.div(max(clip.w, 1e-6));
      const s = distance
        .div(max(range, 1e-3))
        .pow(1 / 3)
        .mul(Z);
      const w = s
        .sub(0.5)
        .div(Z)
        .clamp(0.5 / Z, 1 - 0.5 / Z);
      // Cubic B-spline over x and y in four bilinear taps (Sigg and Hadwiger): the cells' blocks at the frame's far
      // edge smooth out with no noise, which a temporal resolve's neighbourhood clamp would keep; z stays linear.
      const size = vec2(X, Y);
      const coord = vec2(ndc.x.mul(0.5).add(0.5), ndc.y.mul(0.5).add(0.5))
        .mul(size)
        .sub(0.5);
      const base = coord.floor();
      const f = coord.sub(base);
      const f2 = f.mul(f);
      const f3 = f2.mul(f);
      const w0 = float(1).sub(f).pow(3).div(6);
      const w1 = f3.mul(3).sub(f2.mul(6)).add(4).div(6);
      const w2 = f3.mul(-3).add(f2.mul(3)).add(f.mul(3)).add(1).div(6);
      const w3 = f3.div(6);
      const g0 = w0.add(w1);
      const g1 = w2.add(w3);
      const h0 = base.sub(1).add(w1.div(g0)).add(0.5).div(size);
      const h1 = base.add(1).add(w3.div(g1)).add(0.5).div(size);
      /** One trilinear tap at an x, y position and the slice. */
      const tap = (x: Node<'float'>, y: Node<'float'>) =>
        texture3D(integrated, vec3(x, y, w), float(0));
      const value = tap(h0.x, h0.y)
        .mul(g0.x.mul(g0.y))
        .add(tap(h1.x, h0.y).mul(g1.x.mul(g0.y)))
        .add(tap(h0.x, h1.y).mul(g0.x.mul(g1.y)))
        .add(tap(h1.x, h1.y).mul(g1.x.mul(g1.y)));
      const inside = clip.w
        .greaterThan(0)
        .and(ndc.x.abs().lessThanEqual(1.02))
        .and(ndc.y.abs().lessThanEqual(1.02));
      return { inside, light: value.xyz, transmittance: float(1).sub(value.w) };
    },
    /** Sets the live lightning flashes (at most {@link MAX_FLASHES}; the weather phase). Per frame, never in the history. */
    setFlashes: (flashes: readonly VolumeFlash[]) => {
      for (let index = 0; index < MAX_FLASHES; index += 1) {
        const flash = flashes[index];
        const position = flashPositions.array[index] as Vector4;
        const colour = flashColours.array[index] as Vector4;

        if (flash === undefined) {
          position.set(0, 0, 0, 0);
          colour.set(0, 0, 0, 1);
        } else {
          // Indexed, not spread: a spread call made an argument array per flash per frame (T-466 allocation profile).
          position.set(
            flash.position[0],
            flash.position[1],
            flash.position[2],
            Math.max(flash.intensity, 0)
          );
          colour.set(
            flash.colour[0],
            flash.colour[1],
            flash.colour[2],
            Math.max(flash.radius, 1)
          );
        }
      }
    },
    /** Sets the placed lamps the volume injects (at most {@link MAX_VOLUME_LAMPS}); an empty list injects none. */
    setLamps: (lamps: readonly VolumeLamp[]) => {
      let count = 0;

      for (const lamp of lamps) {
        if (count >= MAX_VOLUME_LAMPS) break;

        const position = lampPositions.array[count] as Vector4;
        const colour = lampColours.array[count] as Vector4;

        position.set(
          lamp.position[0],
          lamp.position[1],
          lamp.position[2],
          Math.max(lamp.cutoff, 0)
        );
        colour.set(
          lamp.colour[0] * lamp.intensity,
          lamp.colour[1] * lamp.intensity,
          lamp.colour[2] * lamp.intensity,
          0
        );
        count += 1;
      }

      lampCount.value = count;
    },
    /** Sets the local fog volumes (at most {@link MAX_LOCAL_VOLUMES}); an empty list adds nothing. */
    setLocalVolumes: (volumes: readonly LocalFogVolume[]) => {
      for (let index = 0; index < MAX_LOCAL_VOLUMES; index += 1) {
        const volume = volumes[index];
        const centre = volumeCentres.array[index] as Vector4;
        const size = volumeSizes.array[index] as Vector4;
        const colour = volumeColours.array[index] as Vector4;

        if (volume === undefined) {
          centre.set(0, 0, 0, 0);
          size.set(1, 1, 1, 0);
          colour.set(0, 0, 0, 1);
        } else {
          centre.set(...volume.centre, Math.max(volume.density, 0));
          size.set(...volume.halfSize, volume.shape === 'box' ? 1 : 0);
          colour.set(...volume.colour, Math.min(1, Math.max(volume.edge, 0)));
        }
      }
    },
    /** Rebuilds the passes over new sources (a Clouds level change, the local lights); the volumes stay. */
    setSources: (next: FogVolumeSources) => {
      if (next.cloudShadow === sources.cloudShadow) return;
      retired.push(passes);
      sources = next;
      passes = build(sources);
    }
  };
};

/** The fog volume: the success value of {@link createFogVolume}. */
export type FogVolume = ReturnType<typeof createFogVolume>;
