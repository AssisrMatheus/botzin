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
  MeshStandardMaterial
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
