import { describe, expect, test } from 'bun:test';
import { materialColor } from 'three/tsl';
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  Texture
} from 'three/webgpu';

import { convertNodeMaterials } from './node-materials.ts';

describe('glTF node materials', () => {
  test('preserves shared maps and alpha while using the standard TSL colour graph', () => {
    const map = new Texture();
    const source = new MeshStandardMaterial({
      map,
      opacity: 0.5,
      transparent: true
    });
    const root = new Group();
    const first = new Mesh(new BoxGeometry(), source);
    const second = new Mesh(new BoxGeometry(), [source, source]);
    root.add(first, second);

    convertNodeMaterials(root);

    expect(first.material).toBeInstanceOf(MeshStandardNodeMaterial);
    expect(first.material.colorNode).toBe(materialColor);
    expect(first.material.map).toBe(map);
    expect(first.material.opacity).toBe(0.5);
    expect(first.material.transparent).toBe(true);
    expect(second.material).toEqual([first.material, first.material]);
  });
});
