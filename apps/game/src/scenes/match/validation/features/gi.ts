import {
  BLOCK_SIZE,
  buildTerrainGeometry,
  HEIGHT_SCALE
} from '@botzin/terrain-view/terrain-mesh';
// The `gi` feature scene (T-464): probe GI's stage. A flat 512 m terrain block (2 m squares, neutral grey), a strongly
// coloured block (6 x 6 x 5 m, saturated red) on it, a 12 m slab overhang on a column, and a closed 6 m test box that
// holds probes. The terrain and the three objects are the pipeline's static world (the BVH the probes trace, with the
// materials' albedo); the probe grid is centred on Torque (0, 0) so the test box sits on a probe column at 4 and 8 m
// spacing. Lit by the map's sun through the `sky` levers. Its frame check (`check`) does what T-464's oracle asks:
//   1. relocation: every probe whose nominal position is inside the test box is switched off or moved out of it;
//   2. determinism: the target copy after a chunked rebake (`rebake.frameBudgetMs` 0.25) equals, bit for bit, the one of
//      the load bake (every chunk in one frame) and of a second one-frame bake;
//   3. colour bleed: the red/green ratio of the ground 1.5 m off the block's sun-lit face, over the same ratio on open
//      ground 24 m away, rises with probes against the sky ambient alone (`gi.share` 0, GI quality medium's term);
//   4. no leak: under the overhang the ground stays under 0.8 of the open ground in front, and the probes lift it by
//      less than 30 % over the sky ambient alone;
//   5. no pop: after a `sky.sunIntensity` change the ground under the slab (shadowed before and after, lit only
//      indirectly) moves over several frames: no single frame carries more than 40 % of the whole change.
// The bounds were set before the first run. Torque axes in the poses.
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  Vector3
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

/** The block: 2 m squares, south-west corner at Torque (-256, -256), flat at 10 m. */
const SQUARE = 2;
const ORIGIN: [number, number] = [-256, -256];
const BASE = 10;
/** The red block: centre Torque (x, y), 6 x 6 m, 5 m tall. */
const BLOCK: readonly [number, number] = [12, -20];
const BLOCK_HALF = 3;
const BLOCK_HEIGHT = 5;
/** The slab overhang: 12 x 12 m, 3 m above the ground, centred here. */
const SLAB: readonly [number, number] = [-24, 16];
/** The closed test box: on a probe column at 4 and 8 m spacing (columns at 4 + 8k and 2 + 4k with the grid at -256). */
const TEST_BOX: readonly [number, number] = [36, 36];
const TEST_HALF = 3;
const TEST_HEIGHT = 6;
/** Readback size of the check's frames. */
const CHECK_WIDTH = 960;
/** Frames drawn before a measured frame (a temporal resolve converges). */
const SETTLE = 16;
/** The bounds of the check (set before the first run). */
const BOUNDS = {
  /** Bleed: the near-over-far red/green ratio rises by at least this much with probes. */
  bleed: 0.02,
  /** Leak: the ground under the overhang against open ground, with probes, stays under this. */
  leakRatio: 0.8,
  /** Leak: probes lift the ground under the overhang by less than this over the sky ambient alone. */
  leakLift: 1.3,
  /** No pop: the largest one-frame step against the whole change. */
  popStep: 0.4,
  /** No pop: the change must be at least this many 8-bit luma levels for the check to mean anything. */
  popMinimum: 2
} as const;

/** Raw heights of a flat block. */
const heights = () => {
  const raw = new Uint16Array(BLOCK_SIZE * BLOCK_SIZE);

  raw.fill(Math.round(BASE / HEIGHT_SCALE));

  return raw;
};

/** Mean RGB of a 5x5 block at pixel (x, y), top-left origin. */
const rgbAt = (
  pixels: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number
): [number, number, number] => {
  const sum: [number, number, number] = [0, 0, 0];

  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const px = Math.min(width - 1, Math.max(0, Math.round(x) + dx));
      const py = Math.min(height - 1, Math.max(0, Math.round(y) + dy));
      const at = (py * width + px) * 4;

      sum[0] += pixels[at] ?? 0;
      sum[1] += pixels[at + 1] ?? 0;
      sum[2] += pixels[at + 2] ?? 0;
    }
  }

  return [sum[0] / 25, sum[1] / 25, sum[2] / 25];
};

/** Rec. 709 luma of an RGB. */
const luma = (rgb: readonly [number, number, number]) =>
  0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

/** The console levers of a debug page (`window.botzin.levers`), when present. */
const leverCommands = () =>
  (
    globalThis as {
      botzin?: {
        levers?: {
          get: (path: string) => unknown;
          set: (path: string, value: unknown) => Promise<unknown>;
        };
      };
    }
  ).botzin?.levers;

/** The `gi` scene. */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const feature: FeatureDefinition = {
  /** Adds the terrain, the red block, the overhang and the test box, and registers the static world. */
  build: ({ camera, disposer, scene, stack }) => {
    const raw = heights();
    const terrain = buildTerrainGeometry(raw, SQUARE);
    const terrainGeometry = new BufferGeometry();

    terrainGeometry.setAttribute(
      'position',
      new BufferAttribute(terrain.positions, 3)
    );
    terrainGeometry.setIndex(new BufferAttribute(terrain.indices, 1));
    terrainGeometry.computeVertexNormals();

    // Neutral ground: the BVH's terrain albedo is the ambient's `groundAlbedo` grey; the drawn ground is grey too.
    const groundMaterial = new MeshStandardNodeMaterial({
      color: 0x8a8a8a,
      roughness: 1
    });
    const redMaterial = new MeshStandardNodeMaterial({
      color: 0xd81c0c,
      roughness: 1
    });
    const stoneMaterial = new MeshStandardNodeMaterial({
      color: 0x9a9a9a,
      roughness: 1
    });
    const ground = new Mesh(terrainGeometry, groundMaterial);
    const statics = new Group();
    const blockGeometry = new BoxGeometry(
      BLOCK_HALF * 2,
      BLOCK_HEIGHT,
      BLOCK_HALF * 2
    );
    const slabGeometry = new BoxGeometry(12, 0.5, 12);
    const columnGeometry = new BoxGeometry(1, 3, 1);
    const testGeometry = new BoxGeometry(
      TEST_HALF * 2,
      TEST_HEIGHT,
      TEST_HALF * 2
    );
    /** Adds a static mesh at Torque (x, y, z) of its centre. */
    const place = (
      mesh: Mesh,
      [x, y, z]: readonly [number, number, number]
    ) => {
      mesh.position.set(x, z, -y);
      statics.add(mesh);
    };

    ground.name = 'gi: terrain';
    statics.name = 'gi: statics';
    ground.position.set(ORIGIN[0], 0, -ORIGIN[1]);
    place(new Mesh(blockGeometry, redMaterial), [
      BLOCK[0],
      BLOCK[1],
      BASE + BLOCK_HEIGHT / 2
    ]);
    place(new Mesh(slabGeometry, stoneMaterial), [
      SLAB[0],
      SLAB[1],
      BASE + 3.25
    ]);
    place(new Mesh(columnGeometry, stoneMaterial), [
      SLAB[0] - 5,
      SLAB[1] - 5,
      BASE + 1.5
    ]);
    place(new Mesh(testGeometry, stoneMaterial), [
      TEST_BOX[0],
      TEST_BOX[1],
      BASE + TEST_HEIGHT / 2
    ]);
    scene.add(ground, statics);

    for (const root of [ground, statics])
      stack.lighting.register(root, { cast: true, receive: true });

    const fog = stack.fog.colorLinear;

    stack.pipeline.setStaticWorld({
      horizon: [fog.r, fog.g, fog.b],
      probeCentre: [0, 0],
      roots: [statics],
      terrain: { heights: raw, origin: ORIGIN, squareSize: SQUARE }
    });

    disposer.add(() => {
      stack.pipeline.setStaticWorld(undefined);
      for (const root of [ground, statics]) {
        stack.lighting.unregister(root);
        root.removeFromParent();
      }
      terrainGeometry.dispose();
      blockGeometry.dispose();
      slabGeometry.dispose();
      columnGeometry.dispose();
      testGeometry.dispose();
      groundMaterial.dispose();
      redMaterial.dispose();
      stoneMaterial.dispose();
    });

    const point = new Vector3();
    /** A Torque point as screen fractions of the current camera, or null off screen. */
    const onScreen = (torque: readonly [number, number, number]) => {
      point.set(torque[0], torque[2], -torque[1]).project(camera);

      const u = (point.x + 1) / 2;
      const v = (1 - point.y) / 2;

      return point.z > 1 || u < 0 || u > 1 || v < 0 || v > 1 ? null : [u, v];
    };
    const ambient = stack.pipeline.ambient;
    const probes = ambient.probes;

    // TEMP-DEBUG T-464
    (globalThis as Record<string, unknown>).__gi = { ambient, probes, stack };
    /** The sun-lit face of the red block: the ground 1.5 m off it, and open ground 24 m beyond, Torque. */
    const bleedPoints = () => {
      const toSun = stack.lighting.sun.position.clone().normalize();
      // Scene (x, z) to Torque (x, -z); the face whose outward normal is most toward the sun.
      const sx = toSun.x;
      const sy = -toSun.z;
      const alongX = Math.abs(sx) >= Math.abs(sy);
      const sign = alongX ? Math.sign(sx) || 1 : Math.sign(sy) || 1;
      const off = BLOCK_HALF + 1.5;
      const near: [number, number, number] = alongX
        ? [BLOCK[0] + sign * off, BLOCK[1], BASE]
        : [BLOCK[0], BLOCK[1] + sign * off, BASE];
      const far: [number, number, number] = alongX
        ? [BLOCK[0] + sign * (off + 24), BLOCK[1], BASE]
        : [BLOCK[0], BLOCK[1] + sign * (off + 24), BASE];

      return { far, near };
    };

    return {
      /** The frame check (see the header). Null when the probes are not built (a mix below GI quality high). */
      check: async () => {
        /** Draws until the probes are built, faded in, and the scheduler is idle. */
        const settle = async (limit: number) => {
          for (let frame = 0; frame < limit; frame += 1) {
            const state = ambient.describe();

            if (
              state.scheduler.state === 'idle' &&
              state.probes?.ready === true &&
              state.probes.shown >= 1
            ) {
              return true;
            }

            await stack.readFrame(64, 36);
          }

          return false;
        };
        const settled = await settle(900);
        const described = ambient.describe();

        if (described.probes === null) return null;

        const layout = probes.layout();
        const width = CHECK_WIDTH;
        const height = Math.round(width / camera.aspect);

        // 1. Relocation: probes nominally inside the test box are off or out of it.
        const layoutGpu = await probes.read('layout');
        const relocation: unknown[] = [];
        let relocationOk = layout !== undefined && layoutGpu !== undefined;

        if (layout !== undefined && layoutGpu !== undefined) {
          for (let probe = 0; probe < layout.count; probe += 1) {
            const x = layout.positions[probe * 4] ?? 0;
            const y = layout.positions[probe * 4 + 1] ?? 0;
            const ty = -(layout.positions[probe * 4 + 2] ?? 0);

            if (
              Math.abs(x - TEST_BOX[0]) < TEST_HALF &&
              Math.abs(ty - TEST_BOX[1]) < TEST_HALF &&
              y > BASE &&
              y < BASE + TEST_HEIGHT
            ) {
              const gx = layoutGpu[probe * 4] ?? 0;
              const gy = layoutGpu[probe * 4 + 1] ?? 0;
              const gty = -(layoutGpu[probe * 4 + 2] ?? 0);
              const active = (layoutGpu[probe * 4 + 3] ?? 0) > 0.5;
              const outside =
                Math.abs(gx - TEST_BOX[0]) >= TEST_HALF ||
                Math.abs(gty - TEST_BOX[1]) >= TEST_HALF ||
                gy <= BASE ||
                gy >= BASE + TEST_HEIGHT;
              const ok = !active || outside;

              relocationOk &&= ok;
              relocation.push({
                active,
                gpu: [gx, gy, gty],
                nominal: [x, y, ty],
                ok,
                probe
              });
            }
          }
        }

        relocationOk &&= relocation.length > 0;

        // 2. Determinism: the load bake's target, a second one-frame bake's, and a chunked rebake's, bit for bit.
        const loadTarget = await probes.read('target');

        probes.bakeNow();

        const nowTarget = await probes.read('target');
        const commands = leverCommands();
        const budget = ambient.rebakeTuning().frameBudgetMs;

        ambient.setRebakeTuning({ frameBudgetMs: 0.25 });
        ambient.setGiTuning({ rayRange: probes.tuning().rayRange });
        await settle(900);

        const chunkedTarget = await probes.read('target');
        const chunkFrames = ambient.describe().scheduler.lastBakeFrames;

        ambient.setRebakeTuning({ frameBudgetMs: budget });

        /** Index of the first differing float, or -1. */
        const firstDifference = (
          left: Float32Array | undefined,
          right: Float32Array | undefined
        ) => {
          if (left === undefined || right === undefined) return -2;
          if (left.length !== right.length) return -3;
          for (let at = 0; at < left.length; at += 1) {
            if (!Object.is(left[at], right[at])) return at;
          }

          return -1;
        };
        const determinism = {
          chunkFrames,
          chunkedVsLoad: firstDifference(loadTarget, chunkedTarget),
          nowVsLoad: firstDifference(loadTarget, nowTarget)
        };
        const determinismOk =
          determinism.chunkedVsLoad === -1 && determinism.nowVsLoad === -1;

        // 3-4. The frames, with probes and with the sky ambient alone.
        const saved = {
          position: camera.position.clone(),
          quaternion: camera.quaternion.clone()
        };
        /** Places the camera at a Torque pose. */
        const look = (pose: {
          readonly eye: readonly [number, number, number];
          readonly target: readonly [number, number, number];
        }) => {
          camera.position.set(pose.eye[0], pose.eye[2], -pose.eye[1]);
          camera.lookAt(pose.target[0], pose.target[2], -pose.target[1]);
          camera.updateMatrixWorld();
        };
        /** RGB at Torque points after `SETTLE` frames. */
        const measure = async (
          points: Readonly<Record<string, readonly [number, number, number]>>
        ) => {
          let pixels = await stack.readFrame(width, height);

          for (let frame = 1; frame < SETTLE; frame += 1) {
            pixels = await stack.readFrame(width, height);
          }

          const values: Record<string, [number, number, number] | null> = {};

          for (const [name, torque] of Object.entries(points)) {
            const at = onScreen(torque);

            values[name] =
              at === null
                ? null
                : rgbAt(
                    pixels,
                    width,
                    height,
                    (at[0] ?? 0) * width,
                    (at[1] ?? 0) * height
                  );
          }

          return values;
        };
        const { far, near } = bleedPoints();
        const under: [number, number, number] = [SLAB[0], SLAB[1], BASE];
        const open: [number, number, number] = [SLAB[0], SLAB[1] - 14, BASE];
        /** Both measures at the current `gi.share`. */
        const sample = async () => {
          look({
            eye: [BLOCK[0] - 2, BLOCK[1] - 6, BASE + 46],
            target: [BLOCK[0] + 4, BLOCK[1], BASE]
          });

          const bleed = await measure({ far, near });

          look({
            eye: [SLAB[0], SLAB[1] - 26, BASE + 1.5],
            target: [SLAB[0], SLAB[1], BASE + 0.5]
          });

          const leak = await measure({ open, under });

          return { bleed, leak };
        };
        const withProbes = await sample();

        ambient.setGiTuning({ share: 0 });
        const skyOnly = await sample();

        ambient.setGiTuning({ share: 1 });

        /** Red over green of a measured RGB, or null. */
        const redness = (rgb: [number, number, number] | null | undefined) =>
          rgb === null || rgb === undefined || rgb[1] <= 0
            ? null
            : rgb[0] / rgb[1];
        /** The near-over-far redness of a sample. */
        const bleedOf = (values: Record<string, [number, number, number] | null>) => {
          const n = redness(values.near);
          const f = redness(values.far);

          return n === null || f === null || f === 0 ? null : n / f;
        };
        const bleedProbes = bleedOf(withProbes.bleed);
        const bleedSky = bleedOf(skyOnly.bleed);
        const bleedOk =
          bleedProbes !== null &&
          bleedSky !== null &&
          bleedProbes - bleedSky >= BOUNDS.bleed;
        /** Luma of a measured point, or null. */
        const lumaOf = (rgb: [number, number, number] | null | undefined) =>
          rgb === null || rgb === undefined ? null : luma(rgb);
        const underProbes = lumaOf(withProbes.leak.under);
        const openProbes = lumaOf(withProbes.leak.open);
        const underSky = lumaOf(skyOnly.leak.under);
        const leakRatio =
          underProbes === null || openProbes === null || openProbes === 0
            ? null
            : underProbes / openProbes;
        const leakLift =
          underProbes === null || underSky === null || underSky === 0
            ? null
            : underProbes / underSky;
        const leakOk =
          leakRatio !== null &&
          leakLift !== null &&
          leakRatio < BOUNDS.leakRatio &&
          leakLift < BOUNDS.leakLift;

        // 5. No pop: the ground under the slab across a sun intensity change, frame by frame.
        const pop: number[] = [];
        let popOk = false;
        let popTotal = 0;
        let popMaxStep = 0;

        if (commands !== undefined) {
          const before = Number(commands.get('sky.sunIntensity') ?? 1);
          const at = onScreen(under);

          if (at !== null) {
            const readUnder = async () => {
              const pixels = await stack.readFrame(width, height);

              return luma(
                rgbAt(
                  pixels,
                  width,
                  height,
                  (at[0] ?? 0) * width,
                  (at[1] ?? 0) * height
                )
              );
            };

            pop.push(await readUnder());
            await commands.set('sky.sunIntensity', before * 2);
            for (let frame = 0; frame < 240; frame += 1) {
              pop.push(await readUnder());
              if (
                frame > 8 &&
                ambient.describe().scheduler.state === 'idle'
              ) {
                break;
              }
            }
            for (let frame = 0; frame < 8; frame += 1) pop.push(await readUnder());
            await commands.set('sky.sunIntensity', before);
            await settle(900);

            popTotal = (pop[pop.length - 1] ?? 0) - (pop[0] ?? 0);
            for (let index = 1; index < pop.length; index += 1) {
              popMaxStep = Math.max(
                popMaxStep,
                Math.abs((pop[index] ?? 0) - (pop[index - 1] ?? 0))
              );
            }
            popOk =
              Math.abs(popTotal) >= BOUNDS.popMinimum &&
              popMaxStep <= BOUNDS.popStep * Math.abs(popTotal);
          }
        }

        camera.position.copy(saved.position);
        camera.quaternion.copy(saved.quaternion);
        camera.updateMatrixWorld();

        return {
          bounds: BOUNDS,
          determinism,
          frame: {
            bleedOk,
            bleedProbes,
            bleedSky,
            leakLift,
            leakOk,
            leakRatio,
            pop,
            popMaxStep,
            popOk,
            popTotal,
            skyOnly,
            withProbes
          },
          pass:
            settled &&
            relocationOk &&
            determinismOk &&
            bleedOk &&
            leakOk &&
            popOk,
          probes: ambient.describe().probes,
          relocation,
          relocationOk,
          settled
        };
      },
      /** The probe GI's description. */
      describe: () => ({ ambient: ambient.describe() }),
      poses: {
        // Oblique over the block, the overhang and the test box.
        overview: { eye: [-30, -70, 48], target: [4, 4, 10] },
        // Steep over the red block: the coloured ground around its lit face.
        bleed: { eye: [10, -26, 56], target: [14, -20, 10] },
        // Low under the slab's front edge.
        under: { eye: [-24, -10, 11.5], target: [-24, 16, 10.5] }
      }
    };
  },
  description:
    'a red block, a slab overhang and a closed test box on a flat grey 512 m block under the map sun (the probe GI phase, T-464)'
};
