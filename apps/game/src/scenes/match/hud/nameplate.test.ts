// T-109: the nameplate rules of `GuiShapeNameHud::onRender` (`bin:0x4e61f0`, `bin:0x4e5ae0`, `bin:0x4e5410`), checked
// against the values the original recorded in `work/t-028/run/stop-6.png` (docs/research/nameplate-hud.md).
import { describe, expect, spyOn, test } from 'bun:test';
import { PerspectiveCamera, Vector3 } from 'three';

import {
  coneThreshold,
  DAMAGE_RECT,
  healthBar,
  plateAnchorF32,
  plateAnchorPixel,
  plateAnchorScaled,
  plateBox,
  plateFields,
  plateOpacity,
  plateScale,
  plateVisibility,
  teamTextRgb,
  terrainBlocks,
  terrainHeight,
  textOrigin,
  WORLD_1_VISIBLE_DISTANCE
} from './nameplate-rules.ts';

/** A camera with the horizontal field of view the original reported (`work/t-028/original.json`: 90 degrees). */
const originalCamera = () => {
  const aspect = 1024 / 768;
  const camera = new PerspectiveCamera(
    (2 * Math.atan(Math.tan(Math.PI / 4) / aspect) * 180) / Math.PI,
    aspect,
    0.1,
    500
  );

  // Torque (14.595, -328.421, 62.961) looking along +Y is scene (14.595, 62.961, 328.421) looking along -Z.
  camera.position.set(14.595293, 62.960739, 328.420621);
  camera.updateMatrixWorld();

  return camera;
};

test('placement: the point 4.8 m ahead and 0.6 m above the camera lands on the original bar pixel (512, 320)', () => {
  const camera = originalCamera();
  // Torque (x, y + 4.8, z + 0.6) in scene axes.
  const projected = new Vector3(
    14.595293,
    62.960739 + 0.6,
    328.420621 - 4.8
  ).project(camera);

  expect(plateAnchorPixel(projected.x, projected.y, 1024, 768)).toEqual({
    x: 512,
    y: 320
  });
});

test('placement: the pixel is the truncated projection, not the rounded one', () => {
  expect(plateAnchorPixel(0.0009, -0.0009, 1024, 768)).toEqual({
    x: 512,
    y: 384
  });
  expect(plateAnchorPixel(-0.0009, 0.0009, 1024, 768)).toEqual({
    x: 511,
    y: 383
  });
});

test('bar: damageRect 32 x 4 gives a 32 x 4 outline and a 30 x 2 fill at full health, as the 800x600 frame shows', () => {
  const bar = healthBar(DAMAGE_RECT, 1);

  expect(DAMAGE_RECT).toEqual({ height: 4, width: 32 });
  expect(bar.frame).toEqual({ height: 4, width: 32, x: -16, y: 0 });
  expect(bar.fill).toEqual({ height: 2, width: 30, x: -15, y: 1 });
  // stop-6.png resampled to 800x600: outline x 384..415 and rows 250..253 around the point (400, 250); fill x 385..414.
  expect(400 + bar.frame.x).toBe(384);
  expect(400 + bar.frame.x + bar.frame.width - 1).toBe(415);
  expect(400 + (bar.fill?.x ?? Number.NaN)).toBe(385);
  expect(400 + (bar.fill?.x ?? 0) + (bar.fill?.width ?? 0) - 1).toBe(414);
});

test('bar: the fill is trunc((width - 2) * health), at least one pixel while health is left, none at zero', () => {
  expect(healthBar(DAMAGE_RECT, 0.5).fill?.width).toBe(15);
  expect(healthBar(DAMAGE_RECT, 0.999).fill?.width).toBe(29);
  expect(healthBar(DAMAGE_RECT, 0.001).fill?.width).toBe(1);
  expect(healthBar(DAMAGE_RECT, 0).fill).toBeNull();
  expect(healthBar(DAMAGE_RECT, 7).fill?.width).toBe(30);
});

test('colour: team 1 reads fontColors[6] (red), team 2 fontColors[7] (white); an unset entry falls back to white', () => {
  expect(teamTextRgb(1)).toEqual([255, 0, 0]);
  expect(teamTextRgb(2)).toEqual([255, 255, 255]);
  expect(teamTextRgb(null)).toEqual([255, 255, 255]);
  expect(teamTextRgb(0)).toEqual([255, 255, 255]);
});

test('fade: opaque inside 1% of the visible distance, then a linear ramp to nothing at 500', () => {
  expect(plateOpacity(4.8)).toBe(1);
  expect(plateOpacity(4.99)).toBe(1);
  expect(plateOpacity(5)).toBe(1);
  expect(plateOpacity(WORLD_1_VISIBLE_DISTANCE)).toBeCloseTo(0, 12);
  expect(plateOpacity(252.5)).toBeCloseTo(0.5, 12);
});

test('visibility: in range, inside the view cone, in the open', () => {
  const open = {
    distance: 4.8,
    dot: 1,
    horizontalFovDegrees: 90,
    occluded: false
  };

  expect(plateVisibility(open)).toBe(1);
  // Past the visible distance, or exactly on the camera: no plate.
  expect(plateVisibility({ ...open, distance: 500.1 })).toBe(0);
  expect(plateVisibility({ ...open, distance: 0 })).toBe(0);
  // Behind terrain: no plate.
  expect(plateVisibility({ ...open, occluded: true })).toBe(0);
  // The cone is `radians(fov) / 2 - 0.2`, which for 90 degrees is 0.5854.
  expect(coneThreshold(90)).toBeCloseTo(0.585398, 5);
  expect(plateVisibility({ ...open, dot: 0.59 })).toBe(1);
  expect(plateVisibility({ ...open, dot: 0.58 })).toBe(0);
  expect(plateVisibility({ ...open, dot: -1 })).toBe(0);
});

test('visibility: a far plate is faint and fades out as the distance reaches the limit', () => {
  const far = {
    dot: 1,
    horizontalFovDegrees: 90,
    occluded: false
  };

  expect(plateVisibility({ ...far, distance: 100 })).toBeCloseTo(
    1 - 95 / 495,
    12
  );
  expect(plateVisibility({ ...far, distance: 499 })).toBeLessThan(0.01);
});

/** A 256 x 256 flat field at `height` world units with a wall of `wall` units across x grid 10. */
const field = (height: number, wall = height) => {
  const heights = new Uint16Array(256 * 256);

  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      heights[y * 256 + x] =
        ((x >= 9 && x <= 11 ? wall : height) / 0.03125) | 0;
    }
  }

  return { heights, origin: [0, 0] as const, squareSize: 8 };
};

test('terrain: heights are bilinear over the 11.5 fixed-point grid', () => {
  const flat = field(10);

  expect(terrainHeight(flat, 100, 100)).toBeCloseTo(10, 6);
  expect(terrainHeight(flat, 4, 4)).toBeCloseTo(10, 6);
});

test('occlusion: a ridge between the camera and the plate hides it; the ground under the plate does not', () => {
  const ridge = field(10, 40);

  // Camera at x = 0 and the eye at x = 160, both 12 m up: the 40 m wall across x = 72..88 is in the way.
  expect(terrainBlocks(ridge, [0, 100, 22], [160, 100, 22])).toBe(true);
  // Both above the wall: clear.
  expect(terrainBlocks(ridge, [0, 100, 60], [160, 100, 60])).toBe(false);
  // Flat ground with the eye 1 m above it: the line to it is clear.
  expect(terrainBlocks(field(10), [0, 100, 12], [60, 100, 11])).toBe(false);
});

test('text: the black copy sits at (x - width / 2, y - 14), the colour copy one pixel up and left', () => {
  const origin = textOrigin(47, 14);

  expect(origin.shadow).toEqual({ x: -23, y: -14 });
  expect(origin.colour).toEqual({ x: -24, y: -15 });
});

test('T-114: two bots of one snapshot show different names, and the text is the snapshot name', () => {
  /** A snapshot bot with the fields a plate reads. */
  const bot = (name: string, team: number) => ({
    health: 60,
    maxHealth: 100,
    name,
    opacity: 1,
    team
  });
  const first = plateFields(bot('Player (1)', 1));
  const second = plateFields(bot('Player.1 (1)', 2));

  expect(first.text).toBe('Player (1)');
  expect(second.text).toBe('Player.1 (1)');
  expect(first.text).not.toBe(second.text);
  expect(first.health).toBeCloseTo(0.6);
  expect(plateFields({ ...bot('x', 1), maxHealth: 0 }).health).toBe(1);
  // The text drives the layout (`gui-font.test.ts` measures it), so the names differ in length.
  expect(second.text.length).toBeGreaterThan(first.text.length);
});

test('T-176 scale: a plate is the authored 800x600 plate times box / 800, as the original window shows it', () => {
  // `work/t-175/a1366-turn-stretched.png`: the 800x600 frame is stretched by 1.28 into x 171-1194 of a 1366x768 screen.
  expect(plateScale(800, 600)).toBe(1);
  expect(plateScale(1366, 768)).toBeCloseTo(1.28, 10);
  expect(plateScale(1024, 768)).toBeCloseTo(1.28, 10);
  // The bar is 32 x 4 authored pixels (`damageRect`), which `work/t-028/run/stop-6.png` shows as 41 x 5 at 1024x768.
  expect(DAMAGE_RECT.width * plateScale(1024, 768)).toBeCloseTo(40.96, 2);
  expect(DAMAGE_RECT.height * plateScale(1024, 768)).toBeCloseTo(5.12, 2);
  // At DPR 2 the device target is twice as large and the plate covers the same share of the screen.
  expect(plateScale(2732, 1536) / plateScale(1366, 768)).toBeCloseTo(2, 10);
  expect((DAMAGE_RECT.width * plateScale(2732, 1536)) / 2732).toBeCloseTo(
    (DAMAGE_RECT.width * plateScale(1366, 768)) / 1366,
    12
  );
});

test('T-176 anchor: the projected point is cut to the 800x600 grid of the box, then scaled', () => {
  // Screen centre of a 1366x768 window: the box is x 171-1195, scale 1.28; the centre is GUI pixel (400, 300).
  const centre = plateAnchorScaled(0, -0.0001, 1366, 768);

  expect(centre.scale).toBeCloseTo(1.28, 10);
  expect(centre.x).toBeCloseTo(171 + 400 * 1.28, 6);
  expect(centre.y).toBeCloseTo(300 * 1.28, 6);
  // At 800x600 the grid is the device pixels: the same truncation as `plateAnchorPixel`.
  expect(plateAnchorScaled(0.3, -0.2, 800, 600)).toEqual({
    ...plateAnchorPixel(0.3, -0.2, 800, 600),
    scale: 1
  });
  // Points between two grid pixels snap to the lower one (`(S32)` truncation).
  const near = plateAnchorScaled(0.0001, -0.0001, 1366, 768);

  expect(near.x).toBeCloseTo(171 + 400 * 1.28, 6);
});

test('T-341 vertex-stage pixel: the f32 formula lands on the f64 rule except within a few thousandths of a grid cut, by one grid step', () => {
  // A deterministic spread of cameras, eyes and window sizes; the f64 rule is `Vector3.project` then `plateAnchorScaled`.
  let seed = 12_345;
  /** The next number of a fixed linear congruential sequence in [0, 1). */
  const random = () => {
    seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;

    return seed / 4_294_967_296;
  };
  const sizes = [
    [800, 600],
    [1024, 768],
    [1366, 768],
    [1920, 1080],
    [2732, 1536]
  ] as const;
  let total = 0;
  let different = 0;

  for (const [width, height] of sizes) {
    for (let cameraIndex = 0; cameraIndex < 12; cameraIndex += 1) {
      const aspect = width / height;
      const camera = new PerspectiveCamera(
        45 + random() * 50,
        aspect,
        0.1,
        1000
      );

      camera.position.set(
        (random() - 0.5) * 600,
        10 + random() * 90,
        (random() - 0.5) * 600
      );
      camera.lookAt(
        camera.position.x + (random() - 0.5) * 50,
        camera.position.y - random() * 20,
        camera.position.z - 20 - random() * 50
      );
      camera.updateMatrixWorld();

      for (let index = 0; index < 60; index += 1) {
        const eye = new Vector3(
          camera.position.x + (random() - 0.5) * 80,
          camera.position.y + (random() - 0.5) * 20,
          camera.position.z - 5 - random() * 200
        );
        const raised = eye.clone().add(new Vector3(0, 0.6, 0));
        const ndc = raised.clone().project(camera);

        if (ndc.z < -1 || ndc.z > 1 || Math.abs(ndc.x) > 1.2) {
          continue;
        }

        const reference = plateAnchorScaled(ndc.x, ndc.y, width, height);
        const gpu = plateAnchorF32(
          camera.matrixWorldInverse.elements,
          camera.projectionMatrix.elements,
          [eye.x, eye.y, eye.z],
          { height, width },
          { scale: 1, x: 0, y: 0, z: 0 }
        );

        total += 1;

        // The same cell unless the cut falls the other way: values equal to f32 rounding are not a difference.
        if (
          Math.abs(gpu.x - reference.x) > reference.scale / 2 ||
          Math.abs(gpu.y - reference.y) > reference.scale / 2
        ) {
          different += 1;
          // One grid step at most, and only beside a cut: the f64 position, in grid pixels, within 0.02 of a whole number.
          expect(Math.abs(gpu.x - reference.x)).toBeLessThanOrEqual(
            reference.scale + 1e-3
          );
          expect(Math.abs(gpu.y - reference.y)).toBeLessThanOrEqual(
            reference.scale + 1e-3
          );

          const box = plateBox(width, height);
          const gridX = (((ndc.x + 1) / 2) * width - box.left) / box.scale;
          const gridY = (((1 - ndc.y) / 2) * height - box.top) / box.scale;
          /** Whether `value` lies within 0.02 of a whole number. */
          const nearCut = (value: number) =>
            Math.abs(value - Math.round(value)) < 0.02;

          expect(nearCut(gridX) || nearCut(gridY)).toBe(true);
        }
      }
    }
  }

  expect(total).toBeGreaterThan(1500);
  // `different / total` is the share of positions a boundary decides: well under 1 percent of them.
  expect(different / total).toBeLessThan(0.01);
});

describe('the plates at the canvas HUD zoom (T-420)', () => {
  /** A one-glyph font (`A`, advance 6), as `gui-font.test.ts` builds it. */
  const syntheticFont = async () => {
    const { parseGuiFontMetrics } =
      await import('../../../shell/hud/gui-font-metrics.ts');
    const metrics = parseGuiFontMetrics(
      JSON.stringify({
        baseline: 11,
        chars: [
          [0, 0, 0, 0, 0, 0, 0, 3],
          [0, 1, 0, 5, 5, 0, 5, 6]
        ],
        height: 14,
        remap: Array.from({ length: 256 }, (_, code) =>
          code === 32 ? 0 : code === 65 ? 1 : -1
        )
      })
    );

    if (metrics instanceof Error) throw metrics;

    return { metrics };
  };

  /** A node of the TSL graph, as far as the walk reads it. */
  type GraphNode = {
    readonly _attributeName?: string;
    readonly aNode?: GraphNode;
    readonly bNode?: GraphNode;
    readonly components?: string;
    readonly getChildren?: () => GraphNode[];
    readonly node?: GraphNode;
    readonly op?: string;
    readonly value?: Record<string, number>;
  };

  /** Every node reachable from `root`. */
  const walk = (root: GraphNode) => {
    const seen = new Set<GraphNode>();
    const stack = [root];

    while (stack.length > 0) {
      const node = stack.pop();

      if (node === undefined || seen.has(node)) continue;
      seen.add(node);
      stack.push(...(node.getChildren?.() ?? []));
    }

    return [...seen];
  };

  /**
   * The scale the vertex stage draws a plate's corners at: the value of the uniform component each authored `offset`
   * coordinate is multiplied by. One value is expected (x and y use the same).
   */
  const cornerScales = (vertexNode: GraphNode) =>
    walk(vertexNode)
      .filter(
        (node) =>
          node.op === '*' &&
          node.aNode?.node?._attributeName === 'offset' &&
          node.bNode?.components !== undefined
      )
      .map((node) => {
        const split = node.bNode;

        return split?.node?.value?.[split.components ?? ''] ?? Number.NaN;
      });

  /** The scale the projected point is cut to: the uniform component the floor divides by (the authored grid). */
  const gridScales = (vertexNode: GraphNode) =>
    walk(vertexNode)
      .filter(
        (node) =>
          node.op === '/' &&
          node.bNode?.components !== undefined &&
          node.bNode.node?.value?.x !== undefined &&
          node.aNode?.op === '-'
      )
      .map((node) => {
        const split = node.bNode;

        return split?.node?.value?.[split.components ?? ''] ?? Number.NaN;
      });

  /** One `update` of one plate at 1280x720 at `zoom` (unset: the default): the corner and grid scales the bars and glyphs draw at. */
  const drawn = async (zoom: number | undefined) => {
    const { createNameplates } = await import('./nameplate.ts');
    const { Mesh, Object3D, PerspectiveCamera, Scene } =
      await import('three/webgpu');
    const font = await syntheticFont();
    const plates = createNameplates(font, () => false);
    const scene = new Scene();
    const anchor = new Object3D();

    scene.add(anchor);
    plates.set('a', {
      anchor,
      health: 1,
      opacity: 1,
      team: 1,
      text: 'A'
    });

    if (zoom !== undefined) {
      plates.setZoom(zoom);
    }

    const added = spyOn(Scene.prototype, 'add');
    plates.update(new PerspectiveCamera(), 1280, 720);

    const bars = added.mock.calls
      .flat()
      .find(
        (child): child is InstanceType<typeof Mesh> => child instanceof Mesh
      );
    added.mockRestore();
    const material = bars?.material as undefined | { vertexNode?: GraphNode };

    if (material?.vertexNode === undefined) {
      throw new Error('no bar mesh in the scene');
    }

    const result = {
      corners: cornerScales(material.vertexNode),
      grid: gridScales(material.vertexNode)
    };

    plates.dispose();

    return result;
  };

  test("at zoom 1 the text and bar corners and the point's grid are the box's scale, as today", async () => {
    const box = plateBox(1280, 720).scale;
    const one = await drawn(1);

    expect(one.corners.length).toBeGreaterThan(0);
    expect(new Set(one.corners)).toEqual(new Set([box]));
    expect(new Set(one.grid)).toEqual(new Set([box]));
    expect(await drawn(undefined)).toEqual(one);
  });

  test('at zoom 1.25 the text and bar are 1.25 times their size while the point keeps its grid (its site)', async () => {
    const box = plateBox(1280, 720).scale;
    const big = await drawn(1.25);

    expect(big.corners.length).toBeGreaterThan(0);

    for (const scale of big.corners) {
      expect(scale).toBeCloseTo(box * 1.25, 12);
    }

    expect(new Set(big.grid)).toEqual(new Set([box]));
  });

  test('T-504: roster changes reuse the same bar mesh and dispose the replaced geometry instead of leaking render objects', async () => {
    const { createNameplates } = await import('./nameplate.ts');
    const { BufferGeometry, Mesh, Object3D, PerspectiveCamera, Scene } =
      await import('three/webgpu');
    const font = await syntheticFont();
    const plates = createNameplates(font, () => false);
    const scene = new Scene();
    const anchor = new Object3D();
    const camera = new PerspectiveCamera();

    scene.add(anchor);
    const added = spyOn(Scene.prototype, 'add');
    const disposed = spyOn(BufferGeometry.prototype, 'dispose');

    try {
      plates.set('bot-1', {
        anchor,
        health: 1,
        opacity: 1,
        team: 1,
        text: 'A'
      });
      plates.update(camera, 1280, 720);
      plates.remove('bot-1');
      plates.update(camera, 1280, 720);
      plates.set('bot-2', {
        anchor,
        health: 1,
        opacity: 1,
        team: 1,
        text: 'A'
      });
      plates.update(camera, 1280, 720);

      const addedMeshes = added.mock.calls
        .flat()
        .filter(
          (child): child is InstanceType<typeof Mesh> => child instanceof Mesh
        );

      expect(addedMeshes).toHaveLength(1);
      expect(disposed.mock.calls.length).toBeGreaterThanOrEqual(3);
    } finally {
      added.mockRestore();
      disposed.mockRestore();
      plates.dispose();
    }
  });
});
