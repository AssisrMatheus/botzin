// spec: docs/specs/game/engine/render-kit.md#materials
import { expect, test } from 'bun:test';
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import { disposeShapeResources } from '../shapes/shape-template.ts';
import {
  createSceneLighting,
  MATCH_LIGHTING
} from '../stack/scene-lighting.ts';
import { prepareStaticMaterialSlots } from './static-material-slots.ts';
import { createMatchStatics } from './static-view.ts';

/** Two indexed triangles with different source textures, like one converted bridge detail. */
const detail = () => {
  const node = new Group();
  node.userData = { dtsDetailSize: 1, role: 'visual' };
  for (let x = 0; x < 2; x++) {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute([x, 0, 0, x + 1, 0, 0, x, 1, 0], 3)
    );
    geometry.setIndex([0, 1, 2]);
    const material = new MeshStandardMaterial({ map: new Texture() });
    node.add(new Mesh(geometry, material));
  }
  return node;
};

/** Count draws through the scene's real visibility hierarchy. */
const draws = (root: Group) => {
  const meshes: Mesh[] = [];
  root.traverseVisible((node) => {
    if (node instanceof Mesh) meshes.push(node as Mesh);
  });
  return meshes;
};

test('a merged static preserves triangle slots and switches between one Modern draw and two Classic draws', () => {
  const lighting = createSceneLighting(
    { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
    MATCH_LIGHTING
  );
  const model = detail();
  prepareStaticMaterialSlots(model, lighting);
  const instances = createMatchStatics(
    [
      {
        name: 'bridge',
        position: [0, 0, 0],
        rotation: [0, 0, 0, 0],
        scale: [1, 1, 1],
        shape: 'bridge'
      }
    ],
    new Map([
      [
        'bridge',
        { header: { radius: 1, smallestVisibleSize: 1 }, model, sizes: [1] }
      ]
    ]),
    undefined,
    lighting
  );
  if (instances instanceof Error) throw instances;
  const camera = new PerspectiveCamera();
  const view = new Float64Array(8).fill(1024);
  instances.update(camera, 1024, view);
  expect(draws(instances.group)).toHaveLength(2);
  lighting.setModel('realtime');
  instances.update(camera, 1024, view);
  const modern = draws(instances.group);
  expect(modern).toHaveLength(1);
  const mesh = modern[0];
  expect(Array.from(mesh?.geometry.index?.array ?? [])).toEqual([
    0, 1, 2, 3, 4, 5
  ]);
  expect(
    Array.from(mesh?.geometry.getAttribute('staticSlot').array ?? [])
  ).toEqual([0, 0, 0, 1, 1, 1]);
  lighting.setModel('baked');
  instances.update(camera, 1024, view);
  expect(draws(instances.group)).toHaveLength(2);
  disposeShapeResources(instances.group);
  lighting.dispose();
});

test.each([
  'blending',
  'reflection class',
  'vertex layout',
  'DTS emission',
  'object visibility'
])('%s differences keep separate draws', (difference) => {
  const lighting = createSceneLighting(
    { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
    MATCH_LIGHTING
  );
  const model = detail();
  const source = model.children[0] as Mesh<
    BufferGeometry,
    MeshStandardMaterial
  >;
  switch (difference) {
    case 'blending':
      source.material.transparent = true;
      break;
    case 'DTS emission':
      source.material.userData.dts = { dtsFlagNames: ['selfIlluminating'] };
      break;
    case 'object visibility':
      source.userData.dtsVisibility = 0.4;
      break;
    case 'reflection class':
      source.material.name = 'ironbridge';
      break;
    case 'vertex layout':
      source.geometry.setAttribute(
        'uv',
        new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2)
      );
      break;
  }
  prepareStaticMaterialSlots(model, lighting);
  expect(draws(model)).toHaveLength(2);
  expect(model.children[0]).toBe(source);
  disposeShapeResources(model);
  lighting.dispose();
});
