import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, Mesh, Object3D, PerspectiveCamera } from 'three/webgpu';

import type { ShapeHeader } from './static-detail.ts';

import { detailFadeParams } from './detail-fade.ts';
import {
  createShapeDetail,
  revealDetailLevels,
  selectShapeLevel,
  SHAPE_FACTS,
  SHAPE_OWNER_KEY,
  shapeFactsOf
} from './shape-detail.ts';
import { readShapeHeader, staticPixelSize } from './static-detail.ts';

// These tests pin which level is chosen; the timed fade between levels is pinned in `detail-fade.test.ts`, so here the
// fade is off and a change shows at once.
const fadeEnabled = detailFadeParams.enabled;

beforeAll(() => {
  detailFadeParams.enabled = false;
});

afterAll(() => {
  detailFadeParams.enabled = fadeEnabled;
});

/** `Bot01Shape`'s renderable detail sizes, largest first (`player.dts` details, `work/t-108/dump-details.ts`). */
const BOT_SIZES = [145, 80, 60, 30, 18, 12, 6, 3];
/** `SingleCannon`'s renderable detail sizes (`weapon.dts`; the collision detail, size -1, is not renderable). */
const CANNON_SIZES = [64, 32, 16, 2];
/** The original's logical viewport: 800 x 600, horizontal field of view 90 degrees (`work/t-028/run3/capture-a3b.json`). */
const VIEW = {
  aspect: 4 / 3,
  fov: (2 * Math.atan(Math.tan(Math.PI / 4) / (4 / 3)) * 180) / Math.PI
};

/**
 * What the original did, read from the running game (`work/t-108/run/capture.json`, T-108 launch; frame 2 unmodified,
 * frame 3 with the distance argument of `bin:0x5cc0d0` overwritten with 0.68): the distance it was given, the pixel
 * size `bin:0x647360` printed and the level `setCurrentDetail` set for the draw (`bin:0x645250` called from `0x5cb943`).
 */
const ORIGINAL_DRAWS = [
  {
    distance: 4.694_849_491_119_385,
    level: 0,
    shape: 'bot01',
    size: 184.462_875_366_210_94
  },
  {
    distance: 4.694_849_491_119_385,
    level: 0,
    shape: 'singlecannon',
    size: 100.519_302_368_164_06
  },
  { distance: 0.68, level: 0, shape: 'bot01', size: 1273.566_772_460_937_5 },
  { distance: 0.68, level: 0, shape: 'singlecannon', size: 694.004_394_531_25 }
] as const;

/** A model with one mesh per detail size, as the converter writes visual nodes. */
const modelOf = (sizes: readonly number[]) => {
  const model = new Group();
  const meshes = sizes.map((size) => {
    const mesh = new Mesh();

    mesh.userData = { dtsDetailSize: size, dtsObject: 0, role: 'visual' };
    model.add(mesh);

    return mesh;
  });

  return { meshes, model };
};

/** The camera of the original's view, `distance` units behind the origin along the scene's +Z. */
const cameraAt = (distance: number) => {
  const camera = new PerspectiveCamera(VIEW.fov, VIEW.aspect, 0.1, 500);

  camera.position.set(0, 0, distance);
  camera.updateMatrixWorld();

  return camera;
};

/** The index of the one visible mesh, or -1 when none or several are. */
const shown = (meshes: readonly Mesh[]) => {
  const on = meshes.flatMap((mesh, index) => (mesh.visible ? [index] : []));

  return on.length === 1 ? (on[0] ?? -1) : -1;
};

describe('detail level of a shape (T-108)', () => {
  test('the pixel size at the original distances is what the original printed, and the level is the one it drew', () => {
    for (const { distance, level, shape, size } of ORIGINAL_DRAWS) {
      const header = SHAPE_FACTS[shape];
      const sizes = shape === 'bot01' ? BOT_SIZES : CANNON_SIZES;

      expect(staticPixelSize(header, distance, 1, 500)).toBeCloseTo(size, 2);
      expect(selectShapeLevel(header, sizes, distance, 1, VIEW)).toBe(level);
    }
  });

  test('a shape gets coarser with distance, level by level, and keeps the last level when far', () => {
    const levels = [4.7, 8.66, 12.4, 21.6, 34.6, 57.7, 96, 192, 4000].map(
      (distance) =>
        selectShapeLevel(SHAPE_FACTS.bot01, BOT_SIZES, distance, 1, VIEW)
    );

    expect(levels).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 7]);
  });

  test('a larger object scale divides the distance', () => {
    expect(
      selectShapeLevel(SHAPE_FACTS.bot01, BOT_SIZES, 30, 2, VIEW)
    ).toBeLessThan(selectShapeLevel(SHAPE_FACTS.bot01, BOT_SIZES, 30, 1, VIEW));
  });

  test('the projection scale follows the field of view and the aspect of a logical 800-pixel-wide viewport', () => {
    // 4:3 at the original's 73.7 degrees is 500 pixels per unit at distance one; 16:9 at 60 degrees is 487.2, which
    // moves the 145-pixel boundary of `Bot01Shape` from 5.97 to 5.82 units.
    const wide = { aspect: 16 / 9, fov: 60 };

    expect(selectShapeLevel(SHAPE_FACTS.bot01, BOT_SIZES, 5.9, 1, VIEW)).toBe(
      0
    );
    expect(selectShapeLevel(SHAPE_FACTS.bot01, BOT_SIZES, 5.9, 1, wide)).toBe(
      1
    );
  });

  test('the node shows exactly the level the rule selects, at the distances of the original frames', () => {
    for (const [distance, level] of [
      [4.694_849, 0],
      [0.68, 0],
      [30, 4],
      [400, 7]
    ] as const) {
      const bot = modelOf(BOT_SIZES);
      const holder = new Group();
      const detail = createShapeDetail(bot.model, SHAPE_FACTS.bot01);

      holder.userData[SHAPE_OWNER_KEY] = true;
      holder.add(bot.model, detail.lod);
      detail.lod.update(cameraAt(distance));

      expect(detail.level()).toBe(level);
      expect(shown(bot.meshes)).toBe(level);
    }
  });

  // spec: docs/modern-rendering/quality-tiers.md#geometry-detail
  test('a live detail scale holds the finer shape level farther from the camera', () => {
    const bot = modelOf(BOT_SIZES);
    const geometryDetail = { scale: 1 };
    const detail = createShapeDetail(
      bot.model,
      SHAPE_FACTS.bot01,
      geometryDetail
    );
    const camera = cameraAt(8);

    detail.lod.update(camera);
    expect(shown(bot.meshes)).toBeGreaterThan(0);

    geometryDetail.scale = 1.5;
    detail.lod.update(camera);
    expect(shown(bot.meshes)).toBe(0);

    geometryDetail.scale = 1;
    detail.lod.update(camera);
    expect(shown(bot.meshes)).toBeGreaterThan(0);
  });

  test('a mounted image is sized at its owner, not at its own position', () => {
    const holder = new Group();
    const mount = new Object3D();
    const bot = modelOf(BOT_SIZES);
    const cannon = modelOf(CANNON_SIZES);
    const botDetail = createShapeDetail(bot.model, SHAPE_FACTS.bot01);
    const cannonDetail = createShapeDetail(
      cannon.model,
      SHAPE_FACTS.singlecannon
    );

    holder.userData[SHAPE_OWNER_KEY] = true;
    holder.add(bot.model, botDetail.lod, mount);
    mount.position.set(0, 0, 10);
    mount.add(cannon.model, cannonDetail.lod);
    holder.updateMatrixWorld(true);

    // At the owner's 30 units the cannon is 15.7 pixels: its last level; the cannon itself is 20 units away.
    cannonDetail.lod.update(cameraAt(30));
    expect(cannonDetail.level()).toBe(3);
    expect(shown(cannon.meshes)).toBe(3);
    expect(
      selectShapeLevel(SHAPE_FACTS.singlecannon, CANNON_SIZES, 20, 1, VIEW)
    ).toBe(2);
  });

  test('an unmounted shape is its own owner', () => {
    const cannon = modelOf(CANNON_SIZES);
    const detail = createShapeDetail(cannon.model, SHAPE_FACTS.singlecannon);

    detail.lod.add(cannon.model);
    detail.lod.position.set(0, 0, 0);
    detail.lod.updateMatrixWorld(true);
    detail.lod.update(cameraAt(4.7));

    expect(detail.level()).toBe(0);
  });

  test('a shape with no facts has none, and the converted URLs map to the shapes that have', () => {
    expect(shapeFactsOf('/__dev/bot01.ktx2.glb')).toBe(SHAPE_FACTS.bot01);
    expect(shapeFactsOf('/__dev/singlecannon/weapon.ktx2.glb')).toBe(
      SHAPE_FACTS.singlecannon
    );
    expect(shapeFactsOf('/__dev/weapons/singlecannon/weapon.ktx2.glb')).toBe(
      SHAPE_FACTS.singlecannon
    );
    expect(shapeFactsOf('/__dev/weapons/dualcannon/weapon.ktx2.glb')).toBe(
      SHAPE_FACTS.dualcannon
    );
    expect(shapeFactsOf('/__dev/weapons/dualcannon_g2/weapon.ktx2.glb')).toBe(
      SHAPE_FACTS.dualcannon_g2
    );
    expect(shapeFactsOf('/__dev/weapons/flakcannon_g2/weapon.ktx2.glb')).toBe(
      SHAPE_FACTS.flakcannon_g2
    );
    expect(shapeFactsOf('/__dev/vulcan/weapon.ktx2.glb')).toBe(
      SHAPE_FACTS.vulcan
    );
    expect(shapeFactsOf('/__dev/unknown/weapon.ktx2.glb')).toBeUndefined();
    expect(shapeFactsOf('/__dev/toString/weapon.ktx2.glb')).toBeUndefined();
  });
});

const SHAPES = existsSync(
  join(
    import.meta.dir,
    '../../../../..',
    'originals/game/base/data/shapes/player/bot01/player.dts'
  )
)
  ? join(import.meta.dir, '../../../../..', 'originals/game/base/data/shapes')
  : join(import.meta.dir, '../../../../..', 'work/assets/data/shapes');
const present = existsSync(join(SHAPES, 'player/bot01/player.dts'));

describe('shape facts (T-108)', () => {
  test.skipIf(!present)('the table is the header of each shape file', () => {
    const files = {
      assaultrifle: 'weapons/assaultrifle/weapon.dts',
      bot01: 'player/bot01/player.dts',
      bot02: 'player/bot02/player.dts',
      bot04: 'player/bot04/player.dts',
      bot05: 'player/bot05/player.dts',
      bot06: 'player/bot06/player.dts',
      bot10: 'player/bot10/player.dts',
      bot11: 'player/bot11/player.dts',
      bot12: 'player/bot12/player.dts',
      botg2_01: 'player/botg2_01/player.dts',
      botg2_02: 'player/botg2_02/player.dts',
      decoyproducer: 'weapons/decoyproducer/weapon.dts',
      dualcannon: 'weapons/dualcannon/weapon.dts',
      dualcannon_g2: 'weapons/dualcannon_g2/weapon.dts',
      flakcannon: 'weapons/flakcannon/weapon.dts',
      flakcannon_g2: 'weapons/flakcannon_g2/weapon.dts',
      gluepistol: 'weapons/gluepistol/weapon.dts',
      grenadelauncher: 'weapons/grenadelauncher/weapon.dts',
      guidedmissile: 'weapons/guidedmissile/weapon.dts',
      lightdualcannon: 'weapons/lightdualcannon/weapon.dts',
      lightdualcannon_g2: 'weapons/lightdualcannon_g2/weapon.dts',
      lightflakcannon: 'weapons/lightflakcannon/weapon.dts',
      lightflakcannon_g2: 'weapons/lightflakcannon_g2/weapon.dts',
      lightrocketlauncher: 'weapons/lightrocketlauncher/weapon.dts',
      lightrollinggrenade: 'weapons/lightrollinggrenade/weapon.dts',
      lightsniperrifle: 'weapons/lightsniperrifle/weapon.dts',
      lightvulcan: 'weapons/lightvulcan/weapon.dts',
      machinegun: 'weapons/machinegun/weapon.dts',
      novagun: 'weapons/novagun/weapon.dts',
      pistol: 'weapons/pistol/weapon.dts',
      rocketlauncher: 'weapons/rocketlauncher/weapon.dts',
      rollinggrenade: 'weapons/rollinggrenade/weapon.dts',
      singlecannon: 'weapons/singlecannon/weapon.dts',
      sniperrifle: 'weapons/sniperrifle/weapon.dts',
      teleport: 'weapons/teleport/weapon.dts',
      teleport_g2: 'weapons/teleport_g2/weapon.dts',
      vulcan: 'weapons/vulcan/weapon.dts',
      wall: 'weapons/wall/weapon.dts'
    } as const;

    const facts: Readonly<Record<string, ShapeHeader>> = SHAPE_FACTS;

    for (const [key, file] of Object.entries(files)) {
      const expected = facts[key];
      const header = readShapeHeader(
        new Uint8Array(readFileSync(join(SHAPES, file)))
      );

      expect(header).not.toBeInstanceOf(Error);

      expect(expected).toBeDefined();

      if (!(header instanceof Error) && expected !== undefined) {
        expect(header.radius).toBeCloseTo(expected.radius, 5);
        expect(header.smallestVisibleSize).toBe(expected.smallestVisibleSize);
      }
    }
  });
});

describe('revealDetailLevels (T-257)', () => {
  /** A holder with one mesh per level of a bot's body, and the `LOD` node `createShapeDetail` returns. */
  const bodyOf = () => {
    const holder = new Group();
    const model = new Group();

    for (const size of [145, 30, 12]) {
      const mesh = new Mesh();

      mesh.userData = { dtsDetailSize: size, role: 'visual' };
      model.add(mesh);
    }

    const collision = new Mesh();

    collision.userData = { dtsDetailSize: -1, role: 'collision' };
    collision.visible = false;
    model.add(collision);
    holder.add(model);

    const detail = createShapeDetail(model, SHAPE_FACTS.bot01);

    holder.add(detail.lod);

    return { collision, detail, holder, model };
  };

  test('shows every visual level, keeps the others hidden, and puts everything back', () => {
    const { collision, detail, holder, model } = bodyOf();
    const levels = model.children.filter((node) => node !== collision);

    expect(levels.map((node) => node.visible)).toEqual([true, false, false]);

    const restore = revealDetailLevels(holder);

    expect(levels.map((node) => node.visible)).toEqual([true, true, true]);
    expect(collision.visible).toBe(false);
    expect(detail.lod.autoUpdate).toBe(false);

    restore();

    expect(levels.map((node) => node.visible)).toEqual([true, false, false]);
    expect(detail.lod.autoUpdate).toBe(true);
  });
});
