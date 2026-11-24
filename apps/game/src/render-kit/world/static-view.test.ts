// T-097 oracle part 1: every `TSStatic` of world_1.mis is in the content pack and in the scene the renderer builds,
// with the mission's shape, position, rotation and scale. The mission text is parsed here independently of
// `tooling/content-import` and of `placeStatic`, and the placement is checked on a probe point carried through the
// engine's own transform order (scale, rotation, translation) rather than through the code under test.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';

import type { HazeAt } from '../stack/world-fog-shapes.ts';

import { FOG_CULL } from '../shapes/static-detail.ts';
import { createWorldFogModel } from '../stack/world-fog.ts';
import {
  createMatchStatics,
  detailSizesOf,
  readStaticEntries,
  staticModelUrl,
  type StaticShape
} from './static-view.ts';
import { WORLD_1_SKY } from './world-environment.ts';
import { WORLD_DETAIL_HEIGHT, WORLD_VIEW_CELLS } from './world-view-cells.ts';

const ROOT = join(import.meta.dir, '../../../../..');
const MISSION = join(
  ROOT,
  'work/scripts/decompiled/base/data/missions/world_1.mis'
);
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const CONVERTED = join(ROOT, 'work/converted/data/shapes/scene');
const present = existsSync(MISSION);

type MissionStatic = {
  readonly line: number;
  readonly name: string | undefined;
  readonly position: number[];
  readonly rotation: number[];
  readonly scale: number[];
  readonly shapeName: string;
};

/** Every `TSStatic` block of the mission, in file order, from its `key = "value";` lines. */
const missionStatics = (text: string) => {
  const lines = text.split('\n');
  const found: MissionStatic[] = [];

  for (const [index, line] of lines.entries()) {
    const header = /new TSStatic\((\w*)\)/.exec(line);

    if (header === null) {
      continue;
    }

    const fields = new Map<string, string>();

    for (let next = index + 1; next < lines.length; next += 1) {
      const text = lines[next] ?? '';

      if (/^\s*};/.test(text)) {
        break;
      }

      const match = /^\s+(\w+)\s*=\s*"(.*)";/.exec(text);

      if (match?.[1] !== undefined && match[2] !== undefined) {
        fields.set(match[1], match[2]);
      }
    }

    /** The numbers of one mission field. */
    const numbers = (key: string) =>
      (fields.get(key) ?? '').split(/\s+/).map(Number);

    found.push({
      line: index + 1,
      name: header[1] === '' ? undefined : header[1],
      position: numbers('position'),
      rotation: numbers('rotation'),
      scale: numbers('scale'),
      shapeName: fields.get('shapeName') ?? ''
    });
  }

  return found;
};

/** A Torque point through a TSStatic's transform: `position + R(rotation) * (scale * point)`, in Torque axes. */
const torqueWorld = (mission: MissionStatic, point: number[]) => {
  const [px = 0, py = 0, pz = 0] = point;
  const [sx = 1, sy = 1, sz = 1] = mission.scale;
  const [ax = 0, ay = 0, az = 1, degrees = 0] = mission.rotation;
  const length = Math.hypot(ax, ay, az) || 1;
  const k = [ax / length, ay / length, az / length] as const;
  const v = [px * sx, py * sy, pz * sz] as const;
  // Torque turns a positive angle clockwise (`QuatF::setMatrix`), so the right-handed angle is negative.
  const phi = (-degrees * Math.PI) / 180;
  const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const cross = [
    k[1] * v[2] - k[2] * v[1],
    k[2] * v[0] - k[0] * v[2],
    k[0] * v[1] - k[1] * v[0]
  ] as const;
  const rotated = [0, 1, 2].map(
    (axis) =>
      (v[axis] ?? 0) * Math.cos(phi) +
      (cross[axis] ?? 0) * Math.sin(phi) +
      (k[axis] ?? 0) * dot * (1 - Math.cos(phi))
  );

  return rotated.map((value, axis) => value + (mission.position[axis] ?? 0));
};

/** A model with two detail levels of one visual object, a collision node and a probe point (converted axes). */
const fakeShape = (probe: number[], sizes: number[]): StaticShape => {
  const model = new Object3D();

  for (const size of sizes) {
    const node = new Object3D();

    node.userData = { dtsDetailSize: size, dtsObject: 0, role: 'visual' };
    model.add(node);
  }

  const collision = new Object3D();

  collision.userData = { role: 'collision' };
  model.add(collision);
  const marker = new Object3D();
  const [x = 0, y = 0, z = 0] = probe;

  // The converter writes Torque `(x, y, z)` as `(-x, z, y)`.
  marker.position.set(-x, z, y);
  marker.name = 'probe';
  model.add(marker);

  return {
    header: { radius: 5.9127, smallestVisibleSize: 2 },
    model,
    sizes: detailSizesOf(model)
  };
};

/** A view whose detail-height cell holds `height` (the statics' only input besides the camera and the width). */
const viewOf = (height: number) => {
  const view = new Float64Array(WORLD_VIEW_CELLS);

  view[WORLD_DETAIL_HEIGHT] = height;

  return view;
};

describe.skipIf(!present)('world_1 TSStatic objects against the scene', () => {
  // Bun runs a skipped describe's body too, so the reads wait for the data to be there.
  const mission = present ? missionStatics(readFileSync(MISSION, 'utf8')) : [];
  const probe = [1.5, -2.25, 3.75];
  const content: unknown = present
    ? JSON.parse(readFileSync(CONTENT, 'utf8'))
    : undefined;
  const entries = readStaticEntries(content, 'world_1');

  test('the mission places 34 TSStatic objects: 29 named and 5 unnamed moai', () => {
    expect(mission).toHaveLength(34);
    expect(mission.filter((entry) => entry.name !== undefined)).toHaveLength(
      29
    );
    expect(
      mission.filter((entry) => entry.shapeName.endsWith('/moai.dts'))
    ).toHaveLength(5);
  });

  test('every mission shape has a converted model on the dev route, and no TSStatic names another shape file', () => {
    const shapes = new Set(
      mission.map((entry) =>
        entry.shapeName.replace('~/data/shapes/scene/', 'scene/')
      )
    );

    expect([...shapes].toSorted()).toEqual([
      'scene/alientree.dts',
      'scene/moai.dts',
      'scene/ribon.dts',
      'scene/skull.dts',
      'scene/woodbridge.dts',
      'scene/woodbridge2.dts'
    ]);
  });

  test.skipIf(!existsSync(CONVERTED))(
    'every mission shape has a converted file under work/converted',
    () => {
      const shapes = new Set(
        mission.map((entry) =>
          entry.shapeName.replace('~/data/shapes/scene/', 'scene/')
        )
      );

      for (const shape of shapes) {
        expect(
          existsSync(
            join(CONVERTED, staticModelUrl(shape).replace('/__dev/', ''))
          )
        ).toBe(true);
      }
    }
  );

  test('the content pack and the scene hold every mission object with its shape, name, position, rotation and scale', () => {
    expect(entries).not.toBeInstanceOf(Error);

    if (entries instanceof Error) {
      return;
    }

    expect(entries).toHaveLength(mission.length);

    const shapes = new Map(
      entries.map((entry) => [entry.shape, fakeShape(probe, [128, 64])])
    );
    const statics = createMatchStatics(entries, shapes);

    expect(statics).not.toBeInstanceOf(Error);

    if (statics instanceof Error) {
      return;
    }

    statics.group.updateMatrixWorld(true);
    const scene = statics.describe();
    const problems: string[] = [];

    expect(scene).toHaveLength(mission.length);

    for (const [index, expected] of mission.entries()) {
      const label = `${expected.name ?? 'unnamed'} (world_1.mis:${String(expected.line)})`;
      const entry = entries[index];
      const built = scene[index];
      const holder = statics.group.children[index];
      const marker = holder?.getObjectByName('probe');
      const shape = expected.shapeName.replace('~/data/shapes/', '');

      if (entry === undefined || built === undefined || marker === undefined) {
        problems.push(`${label}: missing`);
        continue;
      }

      if (entry.shape !== shape || built.shape !== shape) {
        problems.push(
          `${label}: shape ${shape} vs content ${entry.shape} vs scene ${built.shape}`
        );
      }

      if (entry.name !== expected.name || built.name !== expected.name) {
        problems.push(`${label}: name`);
      }

      /** Whether two vectors agree within the placement tolerance. */
      const near = (a: readonly number[], b: readonly number[]) =>
        a.length === b.length &&
        a.every((value, axis) => Math.abs(value - (b[axis] ?? NaN)) < 2e-3);

      if (
        !near(entry.position, expected.position) ||
        !near(entry.rotation, expected.rotation) ||
        !near(entry.scale, expected.scale)
      ) {
        problems.push(`${label}: content transform`);
      }

      const [wx = 0, wy = 0, wz = 0] = torqueWorld(expected, probe);
      const at = marker.getWorldPosition(new Vector3());
      // The scene is `(x, z, -y)` of Torque.
      const error = Math.hypot(at.x - wx, at.y - wz, at.z + wy);

      if (!(error < 2e-3)) {
        problems.push(
          `${label}: probe ${at
            .toArray()
            .map((value) => value.toFixed(3))
            .join(
              ','
            )} vs torque ${wx.toFixed(3)},${wz.toFixed(3)},${(-wy).toFixed(3)}`
        );
      }
    }

    expect(problems).toEqual([]);
  });
});

describe.skipIf(!present)('detail level at the T-089 original camera', () => {
  test('both ribs left of the camera draw detail64, the straight truncated pillar of the original (work/t-089/original/fog.png)', () => {
    const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
    const entries = readStaticEntries(content, 'world_1');

    expect(entries).not.toBeInstanceOf(Error);

    if (entries instanceof Error) {
      return;
    }

    const shapes = new Map(
      entries.map((entry) => [
        entry.shape,
        fakeShape([0, 0, 0], [128, 64, 32, 2])
      ])
    );
    const statics = createMatchStatics(entries, shapes);

    expect(statics).not.toBeInstanceOf(Error);

    if (statics instanceof Error) {
      return;
    }

    // The camera `work/t-089/original/README.md` reads from the original: Torque (-142.8579, -260.4836, 79.2854),
    // 90 degrees horizontal, so 73.7398 vertical at 1024x768.
    const camera = new PerspectiveCamera(
      (2 * Math.atan(Math.tan(Math.PI / 4) * (768 / 1024)) * 180) / Math.PI
    );

    camera.position.set(-142.8579, 79.2854, 260.4836);
    statics.update(camera, 1024, viewOf(768));
    const ribs = statics
      .describe()
      .filter((item) => item.name?.startsWith('ribon_'));

    expect(ribs.map((item) => [item.name, item.detail])).toEqual([
      ['ribon_1', 64],
      ['ribon_2', 64],
      ['ribon_3', 64],
      // 5.9127 / 30.1 m * 819.2 = 161 px, above 128.
      ['ribon_4', 128],
      ['ribon_5', 64],
      ['ribon_6', 64]
    ]);
  });
});

// spec: docs/modern-rendering/quality-tiers.md#geometry-detail
test('raising geometry detail extends a static’s finer level without extending its fog visibility', () => {
  const shape = 'scene/probe.dts';
  const entry = {
    name: 'probe',
    position: [30, 0, 0],
    rotation: [0, 0, 1, 0],
    scale: [1, 1, 1],
    shape
  };
  const statics = createMatchStatics(
    [entry],
    new Map([[shape, fakeShape([0, 0, 0], [160, 64])]]),
    (_height, distance) => (distance >= 40 ? 1 : 0)
  );
  if (statics instanceof Error) throw statics;
  const camera = new PerspectiveCamera(60);
  const view = viewOf(600);
  const geometryDetail = { scale: 1 };

  statics.update(camera, 800, view, geometryDetail);
  expect(statics.describe()[0]?.detail).toBe(64);
  geometryDetail.scale = 1.5;
  statics.update(camera, 800, view, geometryDetail);
  expect(statics.describe()[0]?.detail).toBe(160);

  camera.position.x = -10;
  statics.update(camera, 800, view, geometryDetail);
  expect(statics.group.children[0]?.visible).toBe(false);
});

describe('the statics cull on the full haze (TSStatic::prepRenderImage, bin:0x4e0720, tsStatic.cc:175)', () => {
  /** Two statics 50 away from a camera 30 up: one level with it, one 100 above (outside the volume). */
  const build = (fogHaze: HazeAt) => {
    /** One static of the probe shape at Torque `(50, 0, z)`. */
    const entry = (name: string, z: number) => ({
      name,
      position: [50, 0, z],
      rotation: [0, 0, 1, 0],
      scale: [1, 1, 1],
      shape: 'scene/probe.dts'
    });
    const shapes = new Map([
      ['scene/probe.dts', fakeShape([0, 0, 0], [128, 64])]
    ]);
    const statics = createMatchStatics(
      [entry('level', 30), entry('high', 130)],
      shapes,
      fogHaze
    );

    if (statics instanceof Error) {
      throw statics;
    }

    // Torque (0, 0, 30) is scene (0, 30, 0).
    const camera = new PerspectiveCamera(60);

    camera.position.set(0, 30, 0);
    statics.update(camera, 800, viewOf(600));

    return statics.group.children.map((holder) => holder.visible);
  };

  test('a static inside a live volume is culled where the distance ramp alone would draw it', () => {
    // A volume (visible distance 15, heights 10 to 41) around a camera at 30.
    const live = createWorldFogModel({
      ...WORLD_1_SKY,
      fogVolumes: [
        { maxHeight: 41, minHeight: 10, percentage: 1, visibleDistance: 15 }
      ]
    });

    // level: distance 50, deltaZ 0 stays in the band: 50 / 15 = 3.3, clamped to 1, above 0.99: culled. high: distance
    // hypot(50, 100) = 111.8, deltaZ 100: the 11-high band takes 111.8 * 11 / 100 = 12.3 of the distance, and
    // 12.3 / 15 = 0.82 is under 0.99: drawn. The ramp alone (0 inside 300) draws both.
    expect(build(live.hazeAt)).toEqual([false, true]);
    expect(build(createWorldFogModel(WORLD_1_SKY).hazeAt)).toEqual([
      true,
      true
    ]);
  });

  test('the cull compares against (double)0.99f, strictly greater (bin:0x726798, bin:0x4e081d)', () => {
    // 0x3fefae1480000000 is 0.9900000095367432: a haze above the double 0.99 but not above it is still drawn.
    const above = Math.fround(0.99) + 1e-9;

    expect(FOG_CULL).toBe(0.9900000095367432);
    expect(build(() => 0.99)).toEqual([true, true]);
    expect(build(() => 0.9900000095)).toEqual([true, true]);
    expect(build(() => Math.fround(0.99))).toEqual([true, true]);
    expect(build(() => above)).toEqual([false, false]);
  });
});

describe('static shape keys (T-264)', () => {
  /** A content with one static of the given shape. */
  const placed = (shape: string) => ({
    maps: {
      m: {
        statics: [
          {
            position: [0, 0, 0],
            rotation: [1, 0, 0, 0],
            scale: [1, 1, 1],
            shape
          }
        ]
      }
    }
  });

  test('accept a shape outside scene/ and refuse one that leaves the shapes folder', () => {
    expect(
      readStaticEntries(placed('Rubble/ChunkOBars/chunkobars.dts'), 'm')
    ).toHaveLength(1);
    expect(readStaticEntries(placed('../x.dts'), 'm')).toBeInstanceOf(Error);
  });
});
