// T-207: the mission area's wall against the original's renderer, bin:0x497cc0 (called from bin:0x48320b).
// Constants: 32.0 at bin:0x725680 (texture extent), 40.0 as float at 0x725694 and double at 0x725688 (fade distance).
// Field offsets: area +0x4c, hardCeiling +0x64, bottom +0x68, texture +0x6c (registrations 0x497745..0x4977b7).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BoxGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  NoBlending,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import { EMITTED_COLOUR } from '../stack/features/emissive/emissive-output.ts';
import {
  createSceneLighting,
  MATCH_LIGHTING,
  SHADOWLESS
} from '../stack/scene-lighting.ts';
import {
  missionWallLevers,
  missionWallParams
} from './mission-area-wall-params.ts';
import {
  createMissionWall,
  MISSION_WALL_RENDER_ORDER,
  readMissionWall,
  wallAlpha,
  wallBlend,
  wallDistances,
  wallSides
} from './mission-area-wall.ts';

const ROOT = join(import.meta.dir, '../../../../..');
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

  test('composes the blend itself on the encoded values, draws after water without writing depth, is shadowless and emits in Modern', () => {
    const wall = createMissionWall(ICELAND, new Texture());
    const material = wall.group.material;

    // GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA (bin:0x497dbe..0x497dc8) is done in the shader, on sRGB-encoded values like
    // the original's 8-bit framebuffer. Depth test stays on against opaque world geometry, while depth write stays off
    // and renderOrder sits after water and precipitation (`draws.tsv` line 1539) so the wall never stops water behind it.
    expect(material.blending).toBe(NoBlending);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.side).toBe(DoubleSide);
    // bin:0x497cc0 sets no GL_FOG.
    expect(material.fog).toBe(false);
    expect(wall.group.renderOrder).toBe(MISSION_WALL_RENDER_ORDER);
    expect(wall.group.renderOrder).toBeGreaterThan(999);
    expect(wall.group.castShadow).toBe(false);
    expect(wall.group.receiveShadow).toBe(false);
    expect(wall.group.userData[SHADOWLESS]).toBe(true);
    const emitted = (material.userData as Record<string, unknown>)[
      EMITTED_COLOUR
    ] as undefined | { isNode?: boolean };

    expect(emitted?.isNode).toBe(true);
    expect(missionWallLevers.defaults.emissiveGain).toBeGreaterThan(0);
    expect(missionWallParams.emissiveGain).toBe(
      missionWallLevers.defaults.emissiveGain
    );
    wall.dispose();
  });

  test('stays shadowless when its parent group is registered as a shadow caster and shadows turn on', () => {
    const lighting = createSceneLighting(
      { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
      MATCH_LIGHTING
    );
    const parent = new Group();
    const wall = createMissionWall(ICELAND, new Texture());
    const sibling = new Mesh(new BoxGeometry(), new MeshStandardNodeMaterial());

    parent.add(wall.group, sibling);
    lighting.register(parent, { cast: true, receive: true });
    lighting.setShadows(true);

    expect(sibling.castShadow).toBe(true);
    expect(sibling.receiveShadow).toBe(true);
    expect(wall.group.castShadow).toBe(false);
    expect(wall.group.receiveShadow).toBe(false);

    wall.dispose();
    sibling.geometry.dispose();
    sibling.material.dispose();
    lighting.dispose();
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

/**
 * Attempt 2: the six `wall-*` shots of T-211 (`calls.txt` of each `work/t-211/original/wall-<shot>` folder, the `glColor4f` before the
 * `GL_QUADS` whose first vertex is `(144, -408, 53)`) and the eye each frame was drawn from (`record.json`
 * `view_matrix` elements 3 and 7, the camera transform `bin:0x4085f3` reads). Area `-176 -408 320 320`: the x-max edge at
 * 144 is the only side within 40 units.
 */
const CAPTURED: readonly (readonly [string, number, number, number])[] = [
  ['wall-face-10', 134.17804, -272.04233, 0.754451],
  ['wall-face-20', 124.18484, -272.16034, 0.5046211],
  ['wall-face-35', 109.1959, -272.09503, 0.1298975],
  ['wall-angle-10', 134.07385, -271.86411, 0.7518463],
  ['wall-angle-20', 124.19578, -271.92944, 0.5048944],
  ['wall-angle-35', 109.2495, -271.9812, 0.1312376]
];

describe('the captured wall alphas (T-207 attempt 2)', () => {
  test.each(CAPTURED)(
    '%s: alpha 1 - |eye - edge| / 40 equals the captured glColor4f alpha',
    (_name, x, y, captured) => {
      const distances = wallDistances(ICELAND.area, x, y);

      // Only the x-max side (index 3) is inside the 40 units; the others are not drawn (captured: one wire quad).
      expect(distances.map((d) => wallAlpha(d))).toEqual([
        0,
        0,
        0,
        wallAlpha(144 - x)
      ]);
      expect(wallAlpha(144 - x)).toBeCloseTo(captured, 6);
    }
  );

  test('the curve is a straight line: no clamp or ease between 0 and 40 (three of the six points are on it exactly)', () => {
    // Value at the edge, a quarter, a half, three quarters and the fade distance: 1 - d / 40.
    expect([0, 10, 20, 30, 40].map((d) => wallAlpha(d))).toEqual([
      1, 0.75, 0.5, 0.25, 0
    ]);
  });

  test('the blend is dst * (1 - a) + src * a on the stored bytes', () => {
    expect(wallBlend(250, 55, 0)).toBe(250);
    expect(wallBlend(250, 55, 1)).toBe(55);
    expect(wallBlend(200, 100, 0.25)).toBe(175);
  });

  /**
   * Pixels of `wall-face-10` read from the original's replay (`work/t-207/replay/face-10`: `snap-0018679790.png` before
   * the wall quad, `snap-0018679801.png` after its `glEnd`): the frame's bytes before, the texel `wire.png` gives there
   * (bilinear, `work/t-207/blend_check.py`), the effective alpha (`glColor4f` alpha 0.754451 times the texel's 104 / 255)
   * and the bytes after. The script finds all 45,289 changed pixels within 2 of the encoded blend (linear: 21.5%).
   */
  const PIXELS: readonly (readonly [
    string,
    readonly [number, number, number],
    readonly [number, number, number],
    number,
    readonly [number, number, number]
  ])[] = [
    [
      '(138, 159)',
      [142, 137, 136],
      [51.15, 200.97, 36.2],
      0.3077,
      [115, 156, 105]
    ],
    [
      '(439, 131)',
      [219, 198, 228],
      [50.39, 198.03, 35.77],
      0.3077,
      [167, 198, 169]
    ],
    [
      '(591, 166)',
      [86, 106, 130],
      [37.26, 146.1, 26.63],
      0.3077,
      [71, 119, 98]
    ],
    [
      '(27, 42)',
      [246, 227, 240],
      [46.66, 183.48, 33.16],
      0.3077,
      [185, 214, 177]
    ]
  ];

  /** A byte as linear light, with a gamma 2.2 curve (close to sRGB). */
  const toLinear = (v: number) => (v / 255) ** 2.2;

  test.each(PIXELS)(
    'wall-face-10 pixel %s: the original wrote the encoded blend, not a linear-light one',
    (_at, before, texel, alpha, after) => {
      const encoded = before.map((b, i) => wallBlend(b, texel[i] ?? 0, alpha));
      const linear = before.map(
        (b, i) =>
          255 *
          (toLinear(b) * (1 - alpha) + toLinear(texel[i] ?? 0) * alpha) **
            (1 / 2.2)
      );

      for (const [i, value] of after.entries()) {
        expect(Math.abs((encoded[i] ?? 0) - value)).toBeLessThan(1);
      }
      // The linear composite is up to 25 bytes off on the red and blue of a bright frame (the muted, grey wire).
      expect(
        Math.max(...after.map((v, i) => Math.abs((linear[i] ?? 0) - v)))
      ).toBeGreaterThan(3);
    }
  );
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
