// T-207: the mission area's wall against the original's renderer, bin:0x497cc0 (called from bin:0x48320b).
// Constants: 32.0 at bin:0x725680 (texture extent), 40.0 as float at 0x725694 and double at 0x725688 (fade distance).
// Field offsets: area +0x4c, hardCeiling +0x64, bottom +0x68, texture +0x6c (registrations 0x497745..0x4977b7).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CustomBlending,
  DoubleSide,
  type Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  SrcAlphaFactor,
  Texture,
  ZeroFactor
} from 'three/webgpu';

import { createMatchSceneObjects } from './match-scene-objects.ts';
import {
  createMissionWall,
  readMissionWall,
  wallAlpha,
  wallDistances,
  wallSides
} from './mission-area-wall.ts';

const ROOT = join(import.meta.dir, '../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const present = existsSync(CONTENT);

/** iceland.mis:10 `Area = "-176 -408 320 320"`, `bottom 53`, `hardCeiling 300`. */
const ICELAND = {
  area: [-176, -408, 320, 320],
  bottom: 53,
  hardCeiling: 300,
  texture: 'base/data/textures/wire.png'
} as const;

describe('mission area wall (T-207)', () => {
  test('a side fades as 1 - d / 40 and is skipped from 40 units (bin:0x497e09..0x497e4a)', () => {
    expect(wallAlpha(0)).toBe(1);
    expect(wallAlpha(10)).toBe(0.75);
    expect(wallAlpha(20)).toBe(0.5);
    expect(wallAlpha(39)).toBeCloseTo(0.025, 12);
    expect(wallAlpha(40)).toBe(0);
    expect(wallAlpha(500)).toBe(0);
  });

  test('the camera distance is measured per side along its own axis, in the original order', () => {
    // Camera at (150, -100): 8 east of the x = 144 edge, 308 north of y = -408.
    expect(wallDistances(ICELAND.area, 150, -100)).toEqual([308, 12, 326, 6]);
    expect(wallDistances(ICELAND.area, 144, -408)).toEqual([0, 320, 320, 0]);
  });

  test('the sides are the rectangle edges: y-min, y-max, x-min, x-max (bin:0x497e50..0x4982e5)', () => {
    expect(wallSides(ICELAND.area)).toEqual([
      [-176, -408, 144, -408],
      [-176, -88, 144, -88],
      [-176, -408, -176, -88],
      [144, -408, 144, -88]
    ]);
  });

  test('a quad has bottom at bottom (v 32) and top at hardCeiling (v 0), in scene axes', () => {
    const wall = createMissionWall(ICELAND, new Texture());
    const position = wall.group.geometry.getAttribute('position');
    const uv = wall.group.geometry.getAttribute('uv');

    // Side 3 (x-max): Torque (144, -408, 53) is the scene's (144, 53, 408); the quad runs bottom-left, bottom-right,
    // top-right, top-left.
    expect(Array.from(position.array.slice(36, 48))).toEqual([
      144, 53, 408, 144, 53, 88, 144, 300, 88, 144, 300, 408
    ]);
    expect(Array.from(uv.array.slice(24, 32))).toEqual([
      0, 32, 32, 32, 32, 0, 0, 0
    ]);
    expect(wall.group.name).toBe('missionAreaWall');
    wall.dispose();
  });

  test('blends GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA on both faces, keeps the frame alpha and takes no fog', () => {
    const wall = createMissionWall(ICELAND, new Texture());
    const material = wall.group.material;

    expect(material.blending).toBe(CustomBlending);
    expect(material.blendSrc).toBe(SrcAlphaFactor);
    expect(material.blendDst).toBe(OneMinusSrcAlphaFactor);
    expect(material.blendSrcAlpha).toBe(ZeroFactor);
    expect(material.blendDstAlpha).toBe(OneFactor);
    expect(material.side).toBe(DoubleSide);
    // bin:0x497cc0 sets no GL_FOG.
    expect(material.fog).toBe(false);
    wall.dispose();
  });

  test('update fades only the sides within 40 units and writes the fade attribute in place', () => {
    const wall = createMissionWall(ICELAND, new Texture());
    const before = wall.fades;

    // Scene (150, z = 100) is Torque (150, -100): 6 from the x-max edge, 12 from y-max.
    wall.update(150, 100);
    expect(wall.fades).toBe(before);
    expect(Array.from(wall.fades.filter((_, i) => i % 4 === 0))).toEqual([
      0,
      Math.fround(0.7),
      0,
      Math.fround(0.85)
    ]);
    expect(wall.group.visible).toBe(true);
    wall.update(-16, 248);
    expect(Array.from(wall.fades).every((fade) => fade === 0)).toBe(true);
    expect(wall.group.visible).toBe(false);
    wall.dispose();
  });
});

describe('wall distance from the control object eye (T-207)', () => {
  /** Scene objects with the wall, a camera near the x = 144 edge and an eye far from it (or the reverse). */
  const sides = (camera: [number, number], eye?: [number, number]) => {
    const objects = createMatchSceneObjects({
      wall: { map: new Texture(), mission: ICELAND }
    });
    const view = new PerspectiveCamera();

    // Torque (x, y) is scene (x, -y) on the ground axes.
    view.position.set(camera[0], 60, -camera[1]);
    objects.update(
      0,
      eye === undefined
        ? { camera: view, drawingWidth: 1024 }
        : {
            camera: view,
            drawingWidth: 1024,
            eye: { x: eye[0], z: -eye[1] }
          }
    );
    const wall = objects.group.getObjectByName('missionAreaWall') as
      Mesh | undefined;
    const fades = wall?.geometry.getAttribute('fade').array;
    const visible = [0, 1, 2, 3].map((side) => (fades?.[side * 4] ?? 0) > 0);

    objects.dispose();
    return visible;
  };

  test('the eye, not the camera, decides which sides show (bin:0x4085f3 reads the eye transform)', () => {
    // Camera 10 from the x-max edge (x = 144) but the eye 100 away: no side. The reverse: the eye near, the camera far.
    expect(sides([134, -250], [44, -250])).toEqual([
      false,
      false,
      false,
      false
    ]);
    expect(sides([44, -250], [134, -250])).toEqual([false, false, false, true]);
  });

  test('without an eye (a projectile or point camera) the camera is used', () => {
    expect(sides([134, -250])).toEqual([false, false, false, true]);
  });
});

describe.skipIf(!present)('the content pack (T-207)', () => {
  const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));

  test('iceland and world_1 carry the area and the Texture field of their missions', () => {
    expect(readMissionWall(content, 'iceland')).toEqual(ICELAND);
    // world_1.mis:10, `W:15 Texture`.
    expect(readMissionWall(content, 'world_1')).toEqual({
      area: [-232, -480, 384, 384],
      bottom: 17,
      hardCeiling: 150,
      texture: 'base/data/textures/wire.png'
    });
  });

  test('a map without a MissionArea has no wall', () => {
    expect(readMissionWall({ maps: { none: {} } }, 'none')).toBeUndefined();
  });
});
