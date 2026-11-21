// The static BVH's bake copy (ADR 0027 Decision 2 and 4 as reviewed): every triangle of a one-material mesh (its
// geometry groups ignored, as three.js draws it), cut-outs left out by default, instances once each, world space, and
// the drawn geometry's index untouched.
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
import { expect, test } from 'bun:test';
import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Texture
} from 'three';

import { collectBakeGeometry } from './bake-geometry.ts';

test('a one-material box keeps all 12 triangles; a cut-out is left out unless solid', () => {
  const root = new Group();
  const box = new BoxGeometry(2, 2, 2);
  const indexBefore = Uint16Array.from(box.index?.array ?? []);
  const solid = new Mesh(box, new MeshStandardMaterial());
  const cutout = new Mesh(box, new MeshStandardMaterial({ alphaTest: 0.5 }));

  solid.position.set(10, 0, 0);
  root.add(solid, cutout);

  const excluded = collectBakeGeometry({ roots: [root] });

  expect(excluded.contents.triangles).toBe(12);
  expect(excluded.geometry.getAttribute('position').getX(0)).toBeGreaterThan(8);
  expect(
    collectBakeGeometry({ cutouts: 'solid', roots: [root] }).contents.triangles
  ).toBe(24);
  // The drawn index buffer is read, never reordered.
  expect([...(box.index?.array ?? [])]).toEqual([...indexBefore]);
});

test('an instanced mesh enters once per instance', () => {
  const mesh = new InstancedMesh(
    new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial(),
    3
  );

  for (let at = 0; at < 3; at += 1)
    mesh.setMatrixAt(at, new Matrix4().makeTranslation(at * 5, 0, 0));

  const { contents } = collectBakeGeometry({ roots: [mesh] });

  expect(contents.instances).toBe(3);
  expect(contents.triangles).toBe(36);
});

test('a shading copy carries each material colour as albedo, the texture mean on textured ones, and the terrain grey (T-464)', () => {
  const root = new Group();
  const red = new MeshStandardMaterial({ color: 0xff0000 });
  const textured = new MeshStandardMaterial({ color: 0xffffff });
  const glowing = new MeshStandardMaterial({
    emissive: 0x00ff00,
    emissiveIntensity: 2
  });

  textured.map = new Texture();
  root.add(
    new Mesh(new BoxGeometry(1, 1, 1), red),
    new Mesh(new BoxGeometry(1, 1, 1), textured),
    new Mesh(new BoxGeometry(1, 1, 1), glowing)
  );

  const { contents, geometry } = collectBakeGeometry({
    roots: [root],
    shading: { groundAlbedo: 0.3, texturedAlbedo: 0.5 }
  });
  const albedo = geometry.getAttribute('albedo');
  const emissive = geometry.getAttribute('emissive');
  const perBox = 24;

  expect(contents.shaded).toBe(true);
  expect(albedo.itemSize).toBe(4);
  expect([albedo.getX(0), albedo.getY(0), albedo.getZ(0)]).toEqual([1, 0, 0]);
  expect(albedo.getX(perBox)).toBeCloseTo(0.5, 6);
  expect(emissive.getY(perBox * 2)).toBeCloseTo(2, 6);
  expect(emissive.getY(0)).toBe(0);
  // Without shading the copy stays position-only.
  expect(
    collectBakeGeometry({ roots: [root] }).geometry.getAttribute('albedo')
  ).toBeUndefined();
});

// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
test('a shape enters with its most detailed level only, whichever level the camera shows; a hidden mesh stays out (T-464 wave-B fix)', () => {
  const root = new Group();
  const shape = new Group();
  /** One detail level: a group of `boxes` one-material boxes, tagged as the converter tags a level. */
  const level = (size: number, boxes: number, visible: boolean) => {
    const group = new Group();

    group.userData = { dtsDetailSize: size, role: 'visual' };
    group.visible = visible;
    for (let at = 0; at < boxes; at += 1) {
      group.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
    }

    return group;
  };
  const hidden = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());

  hidden.visible = false;
  // The camera is far: the coarse level (size 2) is shown, the detailed one (size 128) hidden.
  shape.add(level(128, 3, false), level(32, 2, false), level(2, 1, true));
  root.add(shape, hidden);

  expect(collectBakeGeometry({ roots: [root] }).contents.triangles).toBe(36);

  // Near: the detailed level shown; the bake is the same.
  for (const [index, child] of shape.children.entries())
    child.visible = index === 0;
  expect(collectBakeGeometry({ roots: [root] }).contents.triangles).toBe(36);
});
