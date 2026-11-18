// T-225: the world emitters over the real Rust module (`packages/movie/dist`, skipped when it is not built): the swamp's four
// nodes and world_3's ten emit from their datablocks, each node is its own draw, the draw order against the water follows the
// translucent BSP (`translucent-order.ts`), and a restart returns the pools to where a fresh load starts.
import { loadMovieWasm } from '@botzin/movie/movie-wasm';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataTexture, PerspectiveCamera, RGBAFormat } from 'three/webgpu';

import {
  readWorldEmitters,
  type WorldEmitters
} from '../../../effects/world-emitter-data.ts';
import {
  AFTER_WATER_ORDER,
  BEFORE_WATER_ORDER,
  loadWorldEmitters
} from './world-emitters.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const WASM = join(ROOT, 'packages/movie/dist/botzin_movie.wasm');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const present = existsSync(WASM);
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
const ADDITIVE = 7;
/** The swamp's one water block: surface -59.6687 + 100. */
const SWAMP_WATER = [{ area: 1024 * 1024, surfaceZ: 40.3313 }];

/** The map's emitters, which must read. */
const dataOf = (map: string): WorldEmitters => {
  const read = readWorldEmitters(content, map);

  if (read instanceof Error) throw read;

  return read;
};

/** Loads a map's emitters over the real module, with a plain texture. */
const load = async ({
  exact = false,
  map,
  waters
}: {
  readonly exact?: boolean;
  readonly map: string;
  readonly waters: {
    readonly area: number;
    readonly drawable?: { renderOrder: number };
    readonly surfaceZ: number;
  }[];
}) => {
  const wasm = await loadMovieWasm(readFileSync(WASM));

  if (wasm instanceof Error) throw wasm;

  const emitters = await loadWorldEmitters({
    additive: { layer: ADDITIVE },
    data: dataOf(map),
    /** Whether the exact additive accumulation is on. */
    exact: () => exact,
    /** A plain white texture. */
    loadTexture: () =>
      Promise.resolve(
        new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat)
      ),
    wasm,
    waters
  });

  if (emitters instanceof Error) throw emitters;

  return emitters;
};

/** A camera at Torque `(x, y, z)` looking at Torque `(tx, ty, tz)` (scene `(x, z, -y)`). */
const cameraAt = (
  from: readonly [number, number, number],
  to: readonly [number, number, number]
) => {
  const camera = new PerspectiveCamera(90, 1, 0.1, 5000);

  camera.position.set(from[0], from[2], -from[1]);
  camera.lookAt(to[0], to[2], -to[1]);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  return camera;
};

/** Runs frames of `frameMs` (fractions allowed) for `seconds`. */
const run = (
  emitters: Awaited<ReturnType<typeof load>>,
  seconds: number,
  frameMs = 16.7
) => {
  for (let elapsed = 0; elapsed < seconds * 1000; elapsed += frameMs) {
    emitters.advance(frameMs);
  }
};

const WIND = [0, 0, 0] as const;
/**
 * The swamp's nodes lie at x -88..121, y -438..-243, z -92..-77, and each one's box is the bounds of its smoke (Botzin
 * `bin:0x508280`): 100 m above the node (`ejectionOffset 100`), so z 8 to 23 two seconds in. An eye 300 above looks down on
 * all of them from the south; the other looks along -y from 20 under the water (surface 40.33).
 */
const SWAMP_ABOVE = [
  [16, -100, 300],
  [16, -340, 0]
] as const;
const SWAMP_BELOW = [
  [16, -100, -20],
  [16, -340, -20]
] as const;

describe.skipIf(!present)('the swamp emitters over the real module', () => {
  test('four nodes, four draws, each holding what its datablock makes', async () => {
    const emitters = await load({ map: 'swamp', waters: SWAMP_WATER });
    // Above the water, looking at the nodes' area.
    const camera = cameraAt([0, -200, 120], [60, -350, -80]);

    expect(emitters.stats()).toMatchObject({
      effects: 1,
      nodes: 4,
      storageBuffers: 4
    });
    // 12 s: more than the smoke's 6976 ms life, so the pools are at their steady state: one particle per 190 +- 2 ms for
    // 6976 +- 224 ms is 33 to 40 live per node (the quantised client lifetime, `clientLifetime`).
    run(emitters, 12);
    emitters.render({ camera, wind: WIND });

    const { particles } = emitters.stats();

    expect(particles).toBeGreaterThan(4 * 30);
    expect(particles).toBeLessThan(4 * 42);
    emitters.dispose();
  });

  test('a node below the water is drawn before it with the eye above, and after it with the eye below', async () => {
    const emitters = await load({ map: 'swamp', waters: SWAMP_WATER });

    run(emitters, 2);
    // The eye at z 300 over the water at 40.33: the reference point (the box of the smoke, z 8 to 23 after 2 s) is below the
    // surface.
    const above = cameraAt(...SWAMP_ABOVE);

    emitters.render({ camera: above, wind: WIND });

    const meshes = emitters.group.children.filter((child) => child.visible);

    expect(meshes.length).toBeGreaterThan(0);
    expect(
      meshes.every((mesh) => mesh.renderOrder === BEFORE_WATER_ORDER)
    ).toBe(true);

    // The eye under the surface looking down: the BSP draws the back side (below) after the water image.
    const below = cameraAt(...SWAMP_BELOW);

    emitters.render({ camera: below, wind: WIND });

    const under = emitters.group.children.filter((child) => child.visible);

    expect(under.length).toBeGreaterThan(0);
    expect(under.every((mesh) => mesh.renderOrder === AFTER_WATER_ORDER)).toBe(
      true
    );
    emitters.dispose();
  });

  test('an emitter after the water joins the exact additive accumulation, one before it stays in the scene pass', async () => {
    const emitters = await load({
      exact: true,
      map: 'swamp',
      waters: SWAMP_WATER
    });

    run(emitters, 2);
    emitters.render({ camera: cameraAt(...SWAMP_ABOVE), wind: WIND });
    expect(emitters.additiveAlive()).toBe(false);
    expect(
      emitters.group.children.every((mesh) => mesh.layers.isEnabled(0))
    ).toBe(true);
    emitters.render({ camera: cameraAt(...SWAMP_BELOW), wind: WIND });
    expect(emitters.additiveAlive()).toBe(true);
    expect(
      emitters.group.children
        .filter((mesh) => mesh.visible)
        .every(
          (mesh) => mesh.layers.isEnabled(ADDITIVE) && !mesh.layers.isEnabled(0)
        )
    ).toBe(true);
    emitters.dispose();
  });

  test('an emitter whose box is out of view is not drawn (`isObjectRendered`)', async () => {
    const emitters = await load({ map: 'swamp', waters: SWAMP_WATER });

    run(emitters, 2);
    // Looking away from the area: +Y, while the boxes lie at negative y.
    emitters.render({
      camera: cameraAt([600, 600, 120], [600, 1600, 120]),
      wind: WIND
    });
    expect(emitters.group.children.some((child) => child.visible)).toBe(false);
    emitters.dispose();
  });

  test('a restart leaves the pools and GPU counts where a fresh load has them, and replays the same particles', async () => {
    const emitters = await load({ map: 'swamp', waters: SWAMP_WATER });
    const camera = cameraAt([0, -200, 120], [60, -350, -80]);
    const fresh = emitters.stats();

    run(emitters, 9);
    emitters.render({ camera, wind: WIND });

    const first = emitters.stats();

    expect(first.particles).toBeGreaterThan(0);
    emitters.reset();
    expect(emitters.stats()).toEqual(fresh);
    run(emitters, 9);
    emitters.render({ camera, wind: WIND });
    // The generator is reseeded, so the same frames give the same particles; the node, effect and buffer counts never moved.
    expect(emitters.stats()).toEqual(first);
    emitters.dispose();
  });

  test('the sky wind reaches the particles: the smoke (windCoefficient 1) drifts along it', async () => {
    const still = await load({ map: 'swamp', waters: SWAMP_WATER });
    const blown = await load({ map: 'swamp', waters: SWAMP_WATER });
    const camera = cameraAt([0, -200, 120], [60, -350, -80]);

    run(still, 6);
    still.render({ camera, wind: [0, 0, 0] });
    blown.render({ camera, wind: [8, 0, 0] });
    run(blown, 6);
    blown.render({ camera, wind: [8, 0, 0] });

    /** The mean Torque x of the live particles of the first node. */
    const centre = (set: typeof still) => {
      const buffer = set.group.children[0] as unknown as {
        geometry: { getAttribute: (name: string) => { array: Float32Array } };
      };
      const records = buffer.geometry.getAttribute('particleRecords').array;
      let total = 0;
      let live = 0;

      for (let index = 0; index + 8 < records.length; index += 9) {
        if ((records[index + 3] ?? 0) > 0) {
          total += records[index] ?? 0;
          live += 1;
        }
      }

      return total / Math.max(1, live);
    };

    // A wind of 8 m/s along +X over the particles' life moves their mean well along +X (the records are in Torque axes).
    expect(centre(blown) - centre(still)).toBeGreaterThan(20);
    still.dispose();
    blown.dispose();
  });
});

describe.skipIf(!present)('world_3 bubbles', () => {
  test('ten nodes make ten draws, each a bubble every 100 +- 2 ms for 3968 +- 224 ms', async () => {
    const emitters = await load({
      map: 'world_3',
      waters: [{ area: 2048 * 2048, surfaceZ: -508.2 + 800 }]
    });
    const camera = cameraAt([-230, 300, 160], [-230, 400, 150]);

    expect(emitters.stats()).toMatchObject({
      effects: 1,
      nodes: 10,
      storageBuffers: 10
    });
    run(emitters, 6);
    emitters.render({ camera, wind: WIND });
    // 3968 ms of life at 100 ms: about 38 to 42 a node.
    expect(emitters.stats().particles).toBeGreaterThan(10 * 30);
    expect(emitters.stats().particles).toBeLessThan(10 * 46);
    emitters.dispose();
  });
});

describe.skipIf(!present)('world_4: two lava blocks (T-251)', () => {
  /** `Magma_1` (192) and `Magma_2` (261.504), each with a stand-in draw object. */
  const blocks = () => ({
    first: { renderOrder: 0 },
    second: { renderOrder: 0 }
  });
  /** A camera at `z` above the volcano node, looking at it. */
  const volcanoAt = (z: number) =>
    cameraAt([42.7, -256, z], [42.7, -256, 259.195]);

  test('the volcano node is drawn between the blocks with the eye above both, after both between them, and the blocks swap below', async () => {
    const { first, second } = blocks();
    const emitters = await load({
      map: 'world_4',
      waters: [
        { area: 2048 * 2048, drawable: first, surfaceZ: 192 },
        { area: 128 * 128, drawable: second, surfaceZ: 261.504 }
      ]
    });

    // 0.5 s in: the node's first smoke is at z 259.2 to 260.6, inside the box `bin:0x508280` builds from it, below Magma_2's
    // surface (261.504). `renderNode` `bin:0x5dfc60`: the root's back side, Magma_1, then its front side (the eye is in front
    // of Magma_2's plane too: its back side, Magma_2, its front side). The smoke's box is in Magma_2's back side: between.
    run(emitters, 0.5);
    emitters.render({ camera: volcanoAt(300), wind: WIND });
    expect([first.renderOrder, second.renderOrder]).toEqual([0, 2]);

    const orders = emitters.group.children
      .filter((child) => child.visible)
      .map((child) => child.renderOrder);

    expect(orders).toContain(1);
    // 12 s in: the plume reaches past 261.504 (the box top is the highest particle), so its reference point for an eye at 300
    // is above Magma_2 too and it is drawn after both blocks.
    run(emitters, 11.5);
    emitters.render({ camera: volcanoAt(300), wind: WIND });
    expect(
      emitters.group.children
        .filter((child) => child.visible)
        .map((child) => child.renderOrder)
    ).toContain(5);
    // Eye between the blocks: Magma_1, Magma_2, then the volcano node.
    emitters.render({ camera: volcanoAt(220), wind: WIND });
    expect([first.renderOrder, second.renderOrder]).toEqual([0, 2]);
    expect(
      emitters.group.children
        .filter((child) => child.visible)
        .map((child) => child.renderOrder)
    ).not.toContain(1);
    // Eye below the big block: Magma_2 first.
    emitters.render({ camera: volcanoAt(150), wind: WIND });
    expect([first.renderOrder, second.renderOrder]).toEqual([2, 0]);
    emitters.dispose();
  });

  test('the plume is in view from the crater rim although its emission point is below the view (T-261)', async () => {
    const emitters = await load({
      map: 'world_4',
      waters: [
        { area: 2048 * 2048, drawable: { renderOrder: 0 }, surfaceZ: 192 },
        { area: 128 * 128, drawable: { renderOrder: 0 }, surfaceZ: 261.504 }
      ]
    });

    run(emitters, 12);
    // `work/t-229/world_4/frames/cameras.md` crater-rim: the eye 32 above the node, 31 m from it, looking along +x with a
    // vertical half angle of 37 degrees (4:3): the point of emission (the old box's top) is out of view, the smoke that has
    // risen over seven seconds is not. The original draws the plume there (`crater-rim.png`).
    const camera = new PerspectiveCamera(73.74, 4 / 3, 0.1, 5000);

    camera.position.set(11.5394, 291.5314, 252.1986);
    camera.lookAt(12.5394, 291.5314, 252.1986);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    emitters.render({ camera, wind: WIND });
    expect(
      emitters.group.children.some(
        (child) => child.visible && child.name.includes('volcano_smoke')
      )
    ).toBe(true);
    emitters.dispose();
  });
});

describe.skipIf(!present)(
  'world_4 smoke under the original capture wind (T-275)',
  () => {
    /**
     * The wind the original's world_4 frames were taken under: the HUD text 22 KM/H is `mCeil(ST * 3.6 * 2)`, so `ST` 3
     * (`script:base/client/game.cs:52`), and its arrow turned toward the player camera's left in `crater-rim` and toward the
     * camera in `bridges-lava`: about `+y`. `updateWind` makes the wind `dir * ST` (`script:base/server/game.cs:1497`).
     */
    const CAPTURE_WIND = [0, 3, 0] as const;
    /** The `crater-rim` eye (`work/t-229/world_4/frames/cameras.json`), looking along +x. */
    const CRATER_EYE = [11.5394, -252.1986, 291.5314] as const;

    test('the volcano plume is in view of the crater-rim eye in steady state under the original wind', async () => {
      const emitters = await load({ map: 'world_4', waters: [] });
      const camera = cameraAt(CRATER_EYE, [
        CRATER_EYE[0] + 100,
        CRATER_EYE[1],
        CRATER_EYE[2]
      ]);

      run(emitters, 20);
      emitters.render({ camera, wind: CAPTURE_WIND });
      run(emitters, 8);
      emitters.render({ camera, wind: CAPTURE_WIND });

      const visible = emitters.group.children.filter((child) => child.visible);

      // The node (31 m ahead) and its plume in the view: at least one draw, holding the steady count (7 s over 190 ms).
      expect(visible.length).toBeGreaterThanOrEqual(1);
      expect(emitters.stats().drawn).toBeGreaterThanOrEqual(1);
      expect(emitters.stats().particles).toBeGreaterThan(150);
    });
  }
);
