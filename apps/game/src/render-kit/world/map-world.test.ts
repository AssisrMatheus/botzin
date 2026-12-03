// The map world's per-frame pass (`map-world.ts`): the statics get the frame's view cells, the sky follows the eye at the
// frame clock, the terrain's level of detail reads the canvas height. The parts it builds are stand-ins that record.
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
import { afterAll, describe, expect, mock, test } from 'bun:test';
import { Object3D, type PerspectiveCamera } from 'three/webgpu';

import type { Disposer } from '../../engine/disposer.ts';

import {
  createWorldTextures,
  NO_TEXTURE_VARIANTS
} from '../../engine/textures/world-textures.ts';
import { DETAIL_VIEWPORT_WIDTH } from '../shapes/static-detail.ts';
import { WORLD_CANVAS_HEIGHT } from './world-view-cells.ts';

/** The renderer's texture loader over a stub KTX2 loader: no index, every URL loads as named. */
const STUB_TEXTURES = createWorldTextures({
  /** No index. */
  fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS),
  ktx: {} as never
});

const FACTORY = '@botzin/terrain-view/terrain-factory';
const ENVIRONMENT = './environment.ts';
const STATICS = './static-view.ts';
const INTERIORS = './interior-view.ts';

const realFactory = {
  ...(await import('@botzin/terrain-view/terrain-factory'))
};
const realEnvironment = { ...(await import('./environment.ts')) };
const realStatics = { ...(await import('./static-view.ts')) };
const realInteriors = { ...(await import('./interior-view.ts')) };

/** What the stand-in parts saw. */
const seen = {
  followed: [] as unknown[],
  lodScales: [] as number[],
  staticsCalls: [] as { readonly view: unknown; readonly width: number }[]
};

await mock.module(FACTORY, () => ({
  ...realFactory,
  /** A terrain whose level of detail records the scale it is given. */
  createTerrainMesh: () =>
    Promise.resolve({
      /** Fake: dispose. */
      dispose: () => undefined,
      lod: {
        /** Fake: update. */
        update: (_eye: unknown, scale: number) => {
          seen.lodScales.push(scale);
        }
      },
      mesh: new Object3D()
    })
}));
await mock.module(ENVIRONMENT, () => ({
  ...realEnvironment,
  /** A sky that records the clock it follows the eye at. */
  loadEnvironment: () =>
    Promise.resolve({
      /** Fake: dispose. */
      dispose: () => undefined,
      /** Fake: follow. */
      follow: (_eye: unknown, clock: unknown) => {
        seen.followed.push(clock);
      }
    })
}));
await mock.module(STATICS, () => ({
  ...realStatics,
  /** Statics that record the view cells of each update. */
  loadStatics: () =>
    Promise.resolve({
      group: new Object3D(),
      /** Fake: update. */
      update: (_camera: unknown, width: number, view: unknown) => {
        seen.staticsCalls.push({ view, width });
      }
    })
}));
await mock.module(INTERIORS, () => ({
  ...realInteriors,
  /** Fake: loadInteriors. */
  loadInteriors: () =>
    Promise.resolve({
      /** Fake: dispose. */
      dispose: () => undefined,
      grounds: [],
      group: new Object3D()
    })
}));

afterAll(async () => {
  await mock.module(FACTORY, () => realFactory);
  await mock.module(ENVIRONMENT, () => realEnvironment);
  await mock.module(STATICS, () => realStatics);
  await mock.module(INTERIORS, () => realInteriors);
});

const { loadMapWorld } = await import('./map-world.ts');

describe('the map world’s frame pass', () => {
  test('the statics get the frame’s view cells and the detail width, the sky the frame clock, the terrain the canvas scale', async () => {
    const added: (() => void)[] = [];
    const disposer = {
      /** Fake: add. */
      add: (release: () => void) => {
        added.push(release);
      }
    } as never as Disposer;
    const stack = {
      fog: {
        /** Fake: hazeAt. */
        hazeAt: () => undefined
      },
      geometryDetail: { scale: 1 },
      lighting: {
        /** Fake: applyTerrainLightmap. */
        applyTerrainLightmap: () => undefined,
        /** Fake: setInteriorProbe. */
        setInteriorProbe: () => undefined,
        /** Fake: setTerrainHeight. */
        setTerrainHeight: () => undefined,
        sunDirection: [0, 0, 1]
      }
    };
    const world = await loadMapWorld(stack as never, disposer, {
      content: {},
      environment: {
        terrain: {
          detailTexture: undefined,
          position: [0, 0, 0],
          squareSize: 8
        }
      },
      fullTerrain: false,
      interiorHazeOnly: false,
      lightmap: false,
      /** Fake: loadTexture. */
      loadTexture: () => Promise.reject(new Error('no textures')),
      map: 'world_1',
      previewLayers: 0,
      selections: {},
      terrainData: {
        alphaMaps: [],
        heights: new Uint16Array(4),
        materials: []
      },
      textures: STUB_TEXTURES
    } as never);

    if (world instanceof Error) throw world;

    const view = new Float64Array(8);
    const clock = { seconds: 3.5 };
    const camera = {
      fov: 90,
      position: { x: 0, y: 0, z: 0 }
    } as never as PerspectiveCamera;

    view[WORLD_CANVAS_HEIGHT] = 720;
    world.update(camera, clock, view);
    expect(seen.staticsCalls).toHaveLength(1);
    expect(seen.staticsCalls[0]?.view).toBe(view);
    expect(seen.staticsCalls[0]?.width).toBe(DETAIL_VIEWPORT_WIDTH);
    expect(seen.followed).toEqual([clock]);
    // `dglProjectRadius(1, 1)`: the canvas height over `2 tan(fov / 2)`; a right-angle fov gives half the height.
    expect(seen.lodScales[0]).toBeCloseTo(360, 6);

    stack.geometryDetail.scale = 1.5;
    world.update(camera, clock, view);
    expect(seen.lodScales[1]).toBeCloseTo(540, 6);
  });
});
