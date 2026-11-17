// T-231: the sky box's sixth face (`renderBottomTexture`, `Sky::renderSkyBox` `bin:0x60c6a0`: `side == 5` takes `index = 5`,
// `val = 1`, so the corners `P[5], P[6], P[7], P[8]` get texture coordinates `(0, 0), (1, 0), (1, 1), (0, 1)`), and the
// fog bans a map with `noRenderBans` leaves out. The shader recomputes a face's texture coordinate from the view ray
// (`sky.ts` `skyTexel`: `u = x / |y|`, `v = -z / |y|` for the bottom); this pins that formula to the geometry
// `skyFaces` builds from the binary's corner order, with a ray cast against the box.
import { describe, expect, test } from 'bun:test';
import {
  type Mesh,
  PerspectiveCamera,
  Raycaster,
  Texture,
  Vector2
} from 'three/webgpu';

import { WORLD_1_SKY } from '../../renderer/world-environment.ts';
import { skyFaces } from './sky-state.ts';
import { createSky } from './sky.ts';

const SIZE = 256;

/** A sky over blank textures with world_1's parameters. */
const skyOf = (options: { bottom?: boolean; noRenderBans?: boolean }) =>
  createSky({
    ...(options.bottom === true ? { bottom: new Texture() } : {}),
    faces: [
      new Texture(),
      new Texture(),
      new Texture(),
      new Texture(),
      new Texture()
    ],
    fog: [0.82, 0.82, 0.82],
    ...(options.noRenderBans === true ? { noRenderBans: true } : {}),
    params: {
      fogVolumes: WORLD_1_SKY.fogVolumes,
      visibleDistance: WORLD_1_SKY.visibleDistance
    },
    textureSize: SIZE
  });

describe('the sixth face (renderBottomTexture)', () => {
  test('the box has a bottom quad only when asked for, in the top ring order', () => {
    const half = 100;
    const five = skyFaces(half, SIZE);
    const six = skyFaces(half, SIZE, true);

    expect(five.faces.length).toBe(30);
    expect(six.faces.length).toBe(36);
    // The bottom quad is the last: two triangles, face 5, z = -half, P5 (-h, -h) has texture (lo, lo).
    expect([...six.faces.slice(30)]).toEqual([5, 5, 5, 5, 5, 5]);
    expect([...six.positions.slice(90, 93)]).toEqual([-half, -half, -half]);
    expect([...six.uvs.slice(60, 62)]).toEqual([0.5 / SIZE, 0.5 / SIZE]);
    // P7 (+h, +h) has texture (hi, hi): the third corner, the third vertex of the quad's triangles (0, 1, 2, 0, 2, 3).
    expect([...six.positions.slice(96, 99)]).toEqual([half, half, -half]);
    expect(six.uvs[64]).toBeCloseTo((SIZE - 0.5) / SIZE, 9);
    expect(six.uvs[65]).toBeCloseTo((SIZE - 0.5) / SIZE, 9);
  });

  test('the shader formula u = x / |y|, v = -z / |y| matches the quad for a ray down', () => {
    const sky = skyOf({ bottom: true });

    sky.group.updateMatrixWorld(true);
    const box = sky.group.getObjectByName('sky:box') as Mesh;
    const camera = new PerspectiveCamera(60, 1, 0.1, 5000);
    const lo = 0.5 / SIZE;
    const hi = 1 - lo;

    // A scene direction (x, y, z) with y < 0: Torque (x, -z, y) points down and forward-right.
    for (const [x, y, z] of [
      [0.3, -1, 0.2],
      [-0.4, -0.9, -0.3],
      [0.1, -0.5, 0.45]
    ] as const) {
      camera.position.set(0, 0, 0);
      camera.lookAt(x, y, z);
      camera.updateMatrixWorld();
      const ray = new Raycaster();

      ray.setFromCamera(new Vector2(0, 0), camera);
      const hit = ray.intersectObject(box)[0];
      const axis = Math.abs(y);

      expect(hit?.uv?.x).toBeCloseTo(
        ((x / axis) * 0.5 + 0.5) * (hi - lo) + lo,
        5
      );
      expect(hit?.uv?.y).toBeCloseTo(
        ((-z / axis) * 0.5 + 0.5) * (hi - lo) + lo,
        5
      );
    }

    sky.dispose();
  });
});

describe('noRenderBans', () => {
  test('hides the fog bans whatever the camera height', () => {
    const plain = skyOf({});
    const unbanned = skyOf({ noRenderBans: true });

    plain.follow({ x: 0, y: 0, z: 0 });
    unbanned.follow({ x: 0, y: 0, z: 0 });
    expect(plain.group.getObjectByName('sky:bans')?.visible).toBe(true);
    expect(unbanned.group.getObjectByName('sky:bans')?.visible).toBe(false);
    plain.dispose();
    unbanned.dispose();
  });
});
