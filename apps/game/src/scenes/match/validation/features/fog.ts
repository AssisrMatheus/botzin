// The `fog` feature scene (T-455): a long sightline from a plateau over a height drop into a valley with a water body,
// fogged by the map's own fog (world_1 by default; `?map=`), and two rows of black probe panels at known distances
// and heights. A black panel's fogged colour is the fog's in-scatter alone, so its pixel is a direct read of the layer
// maths: the `check` renders a frame, reads each panel's centre and compares it with the CPU evaluator of the level
// drawn (`world-fog-layers.ts`, the same formulas as the shader), and checks that the fog grows with distance and, under
// a ceiling, thins with height. Torque axes in the geometry and the poses (the group turns them into scene axes).
// spec: docs/specs/game/scenes/validation.md#feature-scenes
// spec: docs/modern-rendering/fog.md#oracle-additions
import {
  type BufferAttribute,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector3
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import {
  evaluateVolumeLit,
  volumetricTuning
} from '../../../../render-kit/stack/features/volumetrics/volumetric-params.ts';
import { markModernFog } from '../../../../render-kit/stack/world-fog-layers-node.ts';
import {
  evaluateClosedForm,
  evaluateMarch,
  type FogSun,
  linearToSrgb,
  type Vec3
} from '../../../../render-kit/stack/world-fog-layers.ts';

/** The camera's place near the plateau's edge, 7 m above it (Torque axes), metres: it sees every probe over the edge. */
const EYE: Vec3 = [0, 25, 45];

/** The plateau's edge, the foot of the drop and the far end of the valley (Torque y), metres. */
const TERRAIN = { drop: 80, edge: 30, far: 700, plateau: 38 } as const;

/** The probe distances along the sightline (Torque y), metres, and the two rows' heights (Torque z). */
const PROBES = { distances: [120, 200, 300, 420], heights: [6, 70] } as const;

/** A probe panel's side as a share of its distance (about 24 pixels across in a 960-pixel-wide check frame). */
const PROBE_SIZE = 0.05;

/** The check frame's width; its height follows the camera's aspect. */
const CHECK_WIDTH = 960;

/** A probe passes when its centre is within this many 8-bit levels of the CPU evaluator, per channel. */
const PROBE_TOLERANCE = 4;

/**
 * The fog volume's probes (T-462): its cells are metres deep at these distances and half floats, so it is held to a
 * fine CPU march (64 steps) within 8 levels; frames drawn first so the 0.95 history settles (0.95^60 < 5 %).
 */
const VOLUME_TOLERANCE = 8;
const VOLUME_REFERENCE_STEPS = 64;
const VOLUME_SETTLE_FRAMES = 60;

/** The ground's height (Torque z) at Torque y: the plateau, a straight drop, the valley floor at 0. */
const groundHeight = (y: number) =>
  y <= TERRAIN.edge
    ? TERRAIN.plateau
    : y >= TERRAIN.drop
      ? 0
      : TERRAIN.plateau *
        (1 - (y - TERRAIN.edge) / (TERRAIN.drop - TERRAIN.edge));

/** One probe: its Torque centre and side. */
type Probe = Readonly<{
  centre: Vec3;
  distance: number;
  height: number;
  size: number;
}>;

/** The probe panels, staggered sideways so no panel hides another. */
const probes: readonly Probe[] = PROBES.heights.flatMap((height, row) =>
  PROBES.distances.map((distance, index) => ({
    centre: [
      distance * (-0.3 + 0.15 * index + 0.06 * row),
      distance,
      height
    ] as Vec3,
    distance,
    height,
    size: distance * PROBE_SIZE
  }))
);

/** The median of a channel over a 5x5 block around (`x`, `y`) of an RGBA frame read top row first. */
const sample = (
  pixels: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  channel: number
) => {
  const values: number[] = [];

  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const px = Math.min(width - 1, Math.max(0, Math.round(x) + dx));
      const py = Math.min(height - 1, Math.max(0, Math.round(y) + dy));

      values.push(pixels[(py * width + px) * 4 + channel] ?? 0);
    }
  }

  values.sort((left, right) => left - right);

  return values[12] ?? 0;
};

/** The fog scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the terrain, the water and the probes; their geometry and materials are released with the scene. */
  build: ({ camera, disposer, scene, stack }) => {
    const world = new Group();
    const ground = new MeshBasicNodeMaterial({ color: 0x6f7a5a });
    const water = markModernFog(
      new MeshBasicNodeMaterial({
        color: 0x2a5a7a,
        depthWrite: false,
        opacity: 0.7,
        transparent: true
      }),
      'fog'
    );
    const black = new MeshBasicNodeMaterial({
      color: 0x000000,
      side: DoubleSide
    });
    const terrainGeometry = new PlaneGeometry(800, TERRAIN.far + 100, 8, 160);
    const waterGeometry = new PlaneGeometry(160, 250);
    const probeGeometry = new PlaneGeometry(1, 1);
    const positions = terrainGeometry.getAttribute(
      'position'
    ) as BufferAttribute;

    // Classic draws its water without the scene fog (the water's own pass fogs it); the stage's plain water follows.
    water.fog = false;
    // The geometry is in Torque axes; the group turns them into scene axes (x, z, -y): a -90 degree turn about x.
    world.rotation.x = -Math.PI / 2;
    for (let index = 0; index < positions.count; index += 1) {
      const y = positions.getY(index) + (TERRAIN.far - 100) / 2;

      positions.setXYZ(index, positions.getX(index), y, groundHeight(y));
    }

    positions.needsUpdate = true;
    terrainGeometry.computeBoundingSphere();

    const terrain = new Mesh(terrainGeometry, ground);
    const lake = new Mesh(waterGeometry, water);

    terrain.name = 'fog: terrain';
    lake.name = 'fog: water';
    lake.position.set(0, 275, 1);
    world.add(terrain, lake);

    for (const probe of probes) {
      const panel = new Mesh(probeGeometry, black);

      panel.name = `fog: probe ${String(probe.distance)} m at ${String(probe.height)} m`;
      panel.position.set(...probe.centre);
      // Faces the camera along -y.
      panel.rotation.x = Math.PI / 2;
      panel.scale.setScalar(probe.size);
      world.add(panel);
    }

    scene.add(world);
    disposer.add(() => {
      world.removeFromParent();
      terrainGeometry.dispose();
      waterGeometry.dispose();
      probeGeometry.dispose();
      ground.dispose();
      water.dispose();
      black.dispose();
    });

    const scratch = new Vector3();

    return {
      /**
       * The frame check: renders a frame, reads every probe's centre and compares it with the CPU evaluator of the
       * level drawn, then checks the fog grows with distance in each row and is thinner on the high row at the same
       * distance when the layers have a height term. Classic returns null: there is no layer maths to check.
       */
      check: async () => {
        const drawn = stack.describeFog();

        // Classic has no layer maths to check: no verdict (the harness records none).
        if (drawn.model === 'original') return null;

        const { modern } = stack.fog;
        const look = modern.look();
        const layers = (
          modern.submerged() ? look.underwater : look.layers
        ).slice(0, drawn.layers);
        const sun: FogSun = {
          color: [
            stack.lighting.sun.color.r,
            stack.lighting.sun.color.g,
            stack.lighting.sun.color.b
          ],
          direction: (() => {
            const toward = stack.lighting.sun.position.clone().normalize();

            return [toward.x, toward.y, toward.z] as Vec3;
          })()
        };
        const width = CHECK_WIDTH;
        const height = Math.round(width / camera.aspect);
        // `high` and `ultra` read the fog volume (T-462): its reference is the CPU march of a fully lit volume
        // (`evaluateVolumeLit`), so the check forces the volumetric shadow map lit, turns the drifting noise off and lets
        // the history settle over real frames first, with the beam medium off (the reference has no air); it restores
        // them after.
        const volume = drawn.evaluator === 'volume';
        const kept = { ...volumetricTuning };

        if (volume) {
          volumetricTuning.forceLit = true;
          volumetricTuning.noiseAmount = 0;
          volumetricTuning.airDensity = 0;
          for (let index = 0; index < VOLUME_SETTLE_FRAMES; index += 1) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
          }
        }

        const pixels = await stack.readFrame(width, height);

        Object.assign(volumetricTuning, kept);
        const eye: Vec3 = [
          camera.position.x,
          camera.position.y,
          camera.position.z
        ];

        camera.updateMatrixWorld();

        const results = probes.map((probe) => {
          // Torque (x, y, z) is scene (x, z, -y).
          scratch.set(probe.centre[0], probe.centre[2], -probe.centre[1]);

          const toPoint: Vec3 = [
            scratch.x - eye[0],
            scratch.y - eye[1],
            scratch.z - eye[2]
          ];
          const t = Math.hypot(...toPoint);
          const d: Vec3 = [toPoint[0] / t, toPoint[1] / t, toPoint[2] / t];
          const fog =
            drawn.evaluator === 'closed-form'
              ? evaluateClosedForm(layers, eye, d, t, look.range, sun)
              : volume
                ? evaluateVolumeLit(
                    layers,
                    eye,
                    d,
                    t,
                    look.range,
                    sun,
                    {
                      anisotropy: volumetricTuning.beamAnisotropy,
                      scatter: volumetricTuning.sunScatter
                    },
                    VOLUME_REFERENCE_STEPS
                  )
                : evaluateMarch(
                    layers,
                    eye,
                    d,
                    t,
                    look.range,
                    sun,
                    modern.uniforms.marchSteps.value
                  );

          scratch.project(camera);

          const x = ((scratch.x + 1) / 2) * width;
          const y = ((1 - scratch.y) / 2) * height;
          const expected = fog.inscatter.map((value) =>
            Math.round(Math.min(1, linearToSrgb(value)) * 255)
          );
          const measured = [0, 1, 2].map((channel) =>
            sample(pixels, width, height, x, y, channel)
          );
          const worst = Math.max(
            ...expected.map((value, channel) =>
              Math.abs(value - (measured[channel] ?? 0))
            )
          );
          // The volume resolves a layer's hard start only to its slice (T-462): a probe also passes when it lies
          // between the reference one slice nearer and one slice farther (`bracket`), each channel within the tolerance.
          const bracket = volume
            ? (() => {
                const grid = stack.pipeline.volumetrics.describe().volume?.grid;
                const slices = grid?.[2] ?? 64;
                const reach =
                  volumetricTuning.range > 0
                    ? volumetricTuning.range
                    : look.range;
                const s = slices * Math.cbrt(t / reach);
                const slice =
                  reach * (((s + 1) / slices) ** 3 - (s / slices) ** 3);
                const ends = [t - slice, t + slice].map((at) =>
                  evaluateVolumeLit(
                    layers,
                    eye,
                    d,
                    Math.max(at, 0),
                    look.range,
                    sun,
                    {
                      anisotropy: volumetricTuning.beamAnisotropy,
                      scatter: volumetricTuning.sunScatter
                    },
                    VOLUME_REFERENCE_STEPS
                  ).inscatter.map((value) =>
                    Math.round(Math.min(1, linearToSrgb(value)) * 255)
                  )
                );

                return [0, 1, 2].every((channel) => {
                  const a = ends[0]?.[channel] ?? 0;
                  const b = ends[1]?.[channel] ?? 0;
                  const m = measured[channel] ?? 0;

                  return (
                    m >= Math.min(a, b) - VOLUME_TOLERANCE &&
                    m <= Math.max(a, b) + VOLUME_TOLERANCE
                  );
                });
              })()
            : false;

          return {
            distance: probe.distance,
            expected,
            fraction: 1 - fog.transmittance,
            height: probe.height,
            measured,
            ok:
              worst <= (volume ? VOLUME_TOLERANCE : PROBE_TOLERANCE) || bracket,
            pixel: [Math.round(x), Math.round(y)],
            worst
          };
        });
        const rows = PROBES.heights.map((h) =>
          results.filter((result) => result.height === h)
        );
        const growsWithDistance = rows.every((row) =>
          row.every(
            (result, index) =>
              index === 0 || result.fraction >= (row[index - 1]?.fraction ?? 0)
          )
        );
        const heightTerm = layers.some(
          (layer) => layer.ceilingFalloff > 0 || layer.floorFalloff > 0
        );
        const thinnerHigh = PROBES.distances.every((distance) => {
          const low = results.find(
            (result) =>
              result.distance === distance &&
              result.height === PROBES.heights[0]
          );
          const high = results.find(
            (result) =>
              result.distance === distance &&
              result.height === PROBES.heights[1]
          );

          // Where the low probe has no fog yet (before the layer's start) there is nothing to thin.
          if ((low?.fraction ?? 0) < 0.01)
            return (high?.fraction ?? 1) <= (low?.fraction ?? 0);

          return (high?.fraction ?? 1) < (low?.fraction ?? 0);
        });
        const measuredGrows = rows.every((row) =>
          row.every((result, index) => {
            const before = row[index - 1];

            return (
              before === undefined ||
              result.measured.reduce((a, b) => a + b, 0) + 3 >=
                before.measured.reduce((a, b) => a + b, 0)
            );
          })
        );

        return {
          evaluator: drawn.evaluator,
          growsWithDistance: growsWithDistance && measuredGrows,
          heightTerm,
          pass:
            results.every((result) => result.ok) &&
            growsWithDistance &&
            // The volume's beams vary the colour with the angle to the sun, so a farther probe may read darker; its
            // probes are held to the reference instead (T-462).
            (volume || measuredGrows) &&
            (!heightTerm || thinnerHigh),
          probes: results,
          size: [width, height],
          // The uniforms the shader reads, beside the look the CPU evaluated (a mismatch is a stale upload).
          slots: modern.uniforms.slots.slice(0, layers.length).map((slot) => ({
            heights: slot.heights.value.toArray(),
            shape: slot.shape.value.toArray()
          })),
          thinnerHigh
        };
      },
      /** The feature read-outs. */
      describe: () => ({ probes: probes.length, terrain: TERRAIN }),
      poses: {
        sightline: { eye: EYE, target: [0, 525, 35] },
        valley: { eye: [60, 140, 12], target: [-40, 600, 20] }
      }
    };
  },
  description:
    'a sightline from a plateau over a drop into a valley with water, and black probe panels at known distances and heights (the Modern fog phase)'
};
