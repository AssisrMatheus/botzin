import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Group, Mesh, Object3D, PerspectiveCamera } from 'three/webgpu';

import { detailFadeParams } from './detail-fade.ts';
import {
  createShapeDetail,
  SHAPE_FACTS,
  SHAPE_OWNER_KEY
} from './shape-detail.ts';
import {
  createShapeView,
  DETAIL_AUTOMATIC,
  TRANSFORM_STRIDE,
  TRANSFORM_X,
  TRANSFORM_Y,
  TRANSFORM_YAW,
  TRANSFORM_Z
} from './shape-view.ts';

// These tests pin which level is chosen; the timed fade between levels is pinned in `detail-fade.test.ts`, so here the
// fade is off and a change shows at once.
const fadeEnabled = detailFadeParams.enabled;

beforeAll(() => {
  detailFadeParams.enabled = false;
});

afterAll(() => {
  detailFadeParams.enabled = fadeEnabled;
});

/** `Bot01Shape`'s renderable detail sizes, largest first (as `shape-detail.test.ts`). */
const BOT_SIZES = [145, 80, 60, 30, 18, 12, 6, 3];

/** A model with one visual mesh per detail size, as the converter writes them. */
const modelOf = (sizes: readonly number[]) => {
  const model = new Group();
  const meshes = sizes.map((size) => {
    const mesh = new Mesh();

    mesh.userData = { dtsDetailSize: size, role: 'visual' };
    model.add(mesh);

    return mesh;
  });

  return { meshes, model };
};

/** The index of the one visible mesh. */
const shown = (meshes: readonly Mesh[]) =>
  meshes.findIndex((mesh) => mesh.visible);

/** A camera `distance` units from the origin, its matrices current. */
const cameraAt = (distance: number) => {
  const camera = new PerspectiveCamera(74, 4 / 3, 0.1, 1000);

  camera.position.set(0, 0, distance);
  camera.updateMatrixWorld(true);

  return camera;
};

// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
describe('shape view', () => {
  test('setTransform places the holder from its column slot, Torque (x, y, z) as the scene (x, z, -y)', () => {
    const holder = new Group();
    const view = createShapeView(holder);
    const column = new Float64Array(TRANSFORM_STRIDE * 2);
    const at = TRANSFORM_STRIDE;

    column[at + TRANSFORM_X] = 3;
    column[at + TRANSFORM_Y] = 5;
    column[at + TRANSFORM_Z] = 7;
    column[at + TRANSFORM_YAW] = 0.25;
    view.setTransform(column, at);

    expect(holder.position.toArray()).toEqual([3, 7, -5]);
    expect(holder.rotation.y).toBe(0.25);
  });

  test('setVisible shows and hides the holder', () => {
    const holder = new Group();
    const view = createShapeView(holder);

    view.setVisible(false);
    expect(holder.visible).toBe(false);
    view.setVisible(true);
    expect(holder.visible).toBe(true);
  });

  test('mount adds the child under the named node, and refuses a node the model lacks', () => {
    const model = new Group();
    const mountNode = new Object3D();

    mountNode.name = 'Mount0';
    model.add(mountNode);

    const view = createShapeView(new Group(), model);
    const weapon = new Group();

    expect(view.mount(weapon, 'Mount0')).toBe(true);
    expect(weapon.parent).toBe(mountNode);
    expect(view.mount(new Group(), 'Mount9')).toBe(false);
  });

  test('setDetail pins a level against the camera, and DETAIL_AUTOMATIC gives the choice back', () => {
    const holder = new Group();
    const bot = modelOf(BOT_SIZES);
    const detail = createShapeDetail(bot.model, SHAPE_FACTS.bot01);
    const view = createShapeView(holder, bot.model, detail);

    holder.userData[SHAPE_OWNER_KEY] = true;
    holder.add(bot.model, detail.lod);

    view.setDetail(5);
    expect(shown(bot.meshes)).toBe(5);
    expect(detail.lod.autoUpdate).toBe(false);

    view.setDetail(DETAIL_AUTOMATIC);
    expect(detail.lod.autoUpdate).toBe(true);
    detail.lod.update(cameraAt(400));
    expect(shown(bot.meshes)).toBe(7);
  });

  test('setDetail on a view without levels does nothing', () => {
    const holder = new Group();

    expect(() => {
      createShapeView(holder).setDetail(2);
    }).not.toThrow();
  });
});
