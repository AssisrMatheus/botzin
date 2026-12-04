import { expect, test } from 'bun:test';
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { GroundHit } from './interior-ambient.ts';

import {
  createSceneLighting,
  MATCH_LIGHTING,
  terrainBaseChannel,
  terrainFramebufferChannel
} from './scene-lighting.ts';

test('terrain detail saturates after multiplication in the encoded framebuffer', () => {
  expect(terrainFramebufferChannel(0.8, 1.5)).toBe(1);
  expect(terrainFramebufferChannel(0.4, 1.5)).toBeCloseTo(0.6);
});

test('terrain base: lumel 16 is unity, 5-bit RGBA5551 texel, saturates at 31', () => {
  // texel byte 128, lumel 16: byte 4 * floor(128 * 16 * 1024 / 65536) = 128, c5 = 16; the mean of the floor is c5 - 1/2.
  expect(terrainBaseChannel(128 / 255, 16 / 255)).toBeCloseTo(15.5 / 31, 6);
  // texel 255 at lumel 16 is 255 and lumel 31 doubles it: both saturate to c5 = 31.
  expect(terrainBaseChannel(1, 16 / 255)).toBe(1);
  expect(terrainBaseChannel(1, 31 / 255)).toBe(1);
  expect(terrainBaseChannel(0, 31 / 255)).toBe(0);
});

test('an ambient actor keeps 0.5 with no ground, takes the ray hit, and casts again only when marked dirty (bin:0x5fef40)', () => {
  const lighting = createSceneLighting(
    { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
    MATCH_LIGHTING
  );
  const holder = new Group();
  let casts = 0;
  let found: GroundHit | undefined;

  holder.position.set(0, 50, 0);
  holder.updateMatrixWorld(true);
  lighting.setInteriorProbe(() => {
    casts += 1;

    return found;
  });
  lighting.registerAmbientActor(holder, new Vector3(0, 0, 0));

  // No interior and no terrain: the constructor's 0.5 (`bin:0x5fd9c0`, `[bin:0x71c89c]`).
  expect(lighting.ambientColour(holder)?.toArray()).toEqual([0.5, 0.5, 0.5]);
  expect(casts).toBe(1);

  // Not dirty: the last result is reused, nothing is cast (`bin:0x5fefc1`).
  found = { b: 0.3, g: 0.2, height: 0, r: 0.1 };
  lighting.ambientColour(holder);
  expect(casts).toBe(1);
  expect(lighting.ambientColour(holder)?.toArray()).toEqual([0.5, 0.5, 0.5]);

  lighting.markAmbientDirty(holder);
  expect(lighting.ambientColour(holder)?.toArray()).toEqual([0.1, 0.2, 0.3]);
  expect(casts).toBe(2);

  // A later miss keeps the last colour (`this+0x80..0x88`).
  found = undefined;
  lighting.markAmbientDirty(holder);
  expect(lighting.ambientColour(holder)?.toArray()).toEqual([0.1, 0.2, 0.3]);
  expect(lighting.ambientColour(new Group())).toBeUndefined();
  lighting.dispose();
});

// T-552: registering a root again (a pooled view) leaves its compiled materials alone; a flag that flips still rebuilds them.
test('register bumps a material only when its mesh flags change', () => {
  const lighting = createSceneLighting(
    { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
    MATCH_LIGHTING
  );
  const material = new MeshBasicMaterial();
  const mesh = new Mesh(new BoxGeometry(), material);
  const holder = new Group();

  holder.add(mesh);
  lighting.setShadows(true);
  lighting.register(holder, { cast: true, receive: true });
  const compiled = material.version;

  expect(mesh.castShadow).toBe(true);
  expect(mesh.receiveShadow).toBe(true);
  lighting.unregister(holder);
  lighting.register(holder, { cast: true, receive: true });
  expect(material.version).toBe(compiled);
  lighting.setShadows(false);
  expect(mesh.castShadow).toBe(false);
  expect(material.version).toBeGreaterThan(compiled);
});
