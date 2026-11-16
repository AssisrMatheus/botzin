import { expect, test } from 'bun:test';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { type BufferGeometry, Mesh } from 'three/webgpu';

import { DTS_DIFFUSE_ATTRIBUTE } from './dts-diffuse.ts';

/** A one-triangle GLB with the exporter's `_DTS_DIFFUSE` attribute: positions, then one float per vertex (0, 1, 0). */
const triangle = () => {
  const bin = new Uint8Array(48);
  const view = new DataView(bin.buffer);

  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0].forEach((value, index) => {
    view.setFloat32(index * 4, value, true);
  });

  const json = new TextEncoder().encode(
    JSON.stringify({
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          max: [1, 1, 0],
          min: [0, 0, 0],
          type: 'VEC3'
        },
        { bufferView: 1, componentType: 5126, count: 3, type: 'SCALAR' }
      ],
      asset: { version: '2.0' },
      buffers: [{ byteLength: 48 }],
      bufferViews: [
        { buffer: 0, byteLength: 36, byteOffset: 0 },
        { buffer: 0, byteLength: 12, byteOffset: 36 }
      ],
      meshes: [
        { primitives: [{ attributes: { _DTS_DIFFUSE: 1, POSITION: 0 } }] }
      ],
      nodes: [{ mesh: 0 }],
      scene: 0,
      scenes: [{ nodes: [0] }]
    })
  );
  const padded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(0x20);

  padded.set(json);

  const glb = new Uint8Array(12 + 8 + padded.length + 8 + bin.length);
  const out = new DataView(glb.buffer);

  out.setUint32(0, 0x46_54_6c_67, true);
  out.setUint32(4, 2, true);
  out.setUint32(8, glb.length, true);
  out.setUint32(12, padded.length, true);
  out.setUint32(16, 0x4e_4f_53_4a, true);
  glb.set(padded, 20);
  out.setUint32(20 + padded.length, bin.length, true);
  out.setUint32(24 + padded.length, 0x00_4e_49_42, true);
  glb.set(bin, 28 + padded.length);

  return glb.buffer;
};

test('the exporter attribute arrives as the lower-cased geometry attribute the renderer reads', async () => {
  const gltf = await new GLTFLoader().parseAsync(triangle(), '');
  const geometries: BufferGeometry[] = [];

  gltf.scene.traverse((node) => {
    if (node instanceof Mesh) geometries.push(node.geometry as BufferGeometry);
  });

  const mask = geometries[0]?.getAttribute(DTS_DIFFUSE_ATTRIBUTE);

  expect(DTS_DIFFUSE_ATTRIBUTE).toBe('_dts_diffuse');
  expect(mask?.itemSize).toBe(1);
  expect(Array.from({ length: 3 }, (_, i) => mask?.getX(i))).toEqual([0, 1, 0]);
});
