import { expect, test } from 'bun:test';
import { Group, Mesh } from 'three/webgpu';

import { captureShapeRest } from './shape-rest.ts';

// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
test('a parked instance goes back to the rest it was made with, mounted shapes taken off (T-552)', () => {
  const root = new Group();
  const bone = new Group();
  const mesh = new Mesh();

  bone.position.set(1, 2, 3);
  root.add(bone);
  bone.add(mesh);
  const rest = captureShapeRest(root);
  const weapon = new Group();
  const twin = new Mesh();

  weapon.userData.mountedShape = true;
  weapon.add(new Mesh());
  bone.add(weapon);
  mesh.add(twin);
  bone.position.set(9, 9, 9);
  bone.rotation.set(0.5, 0, 0);
  bone.scale.set(2, 2, 2);
  mesh.visible = false;
  root.position.set(4, 0, 0);

  const detached: unknown[] = [];

  rest.restore((node) => detached.push(node));
  expect(detached).toEqual([weapon]);
  expect(weapon.parent).toBeNull();
  expect(bone.position.toArray()).toEqual([1, 2, 3]);
  expect(bone.quaternion.toArray()).toEqual([0, 0, 0, 1]);
  expect(bone.scale.toArray()).toEqual([1, 1, 1]);
  expect(mesh.visible).toBe(true);
  expect(root.position.toArray()).toEqual([0, 0, 0]);
  // A child that is not a mounted shape (a fade twin) stays.
  expect(twin.parent).toBe(mesh);
});
