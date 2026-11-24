// The `lens` feature scene (T-457): what the output and lens settings act on, under the map's sun. A checkered ground and
// boards at three depths (one at 2 m, inside the near blur; one at 10 m, on the playfield; a row 60 to 120 m away, past a
// far limit the smoke sets short with `lens.dofFarShare`), three glowing spheres for bloom and the tone curve's
// highlights, and a block circling at 40 m/s against the sky for motion blur. The checker's hard edges are what the frame measures
// read (`e2e/modern-lens-frames.ts`): sharpness against depth for depth of field, edge width for motion blur, the
// red-blue split at the corners for aberration, displacement for distortion. Torque axes in the poses (z up).
// spec: docs/modern-rendering/lens-effects.md#oracle
import { color, texture } from 'three/tsl';
import {
  BoxGeometry,
  DataTexture,
  Mesh,
  MeshStandardNodeMaterial,
  NearestFilter,
  PlaneGeometry,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

/** The checker's cells per side of its texture. */
const CELLS = 8;

/** The block's circle: radius (m), centre (Torque x, y, z) and speed (m/s). */
const ORBIT = { centre: [0, 4, 6] as const, radius: 4, speed: 40 };

/** A black-and-white checker, nearest-filtered so its edges stay hard at every distance. */
const checker = () => {
  const data = new Uint8Array(CELLS * CELLS * 4);

  for (let y = 0; y < CELLS; y += 1) {
    for (let x = 0; x < CELLS; x += 1) {
      const value = (x + y) % 2 === 0 ? 235 : 25;
      const at = (y * CELLS + x) * 4;

      data[at] = value;
      data[at + 1] = value;
      data[at + 2] = value;
      data[at + 3] = 255;
    }
  }

  const map = new DataTexture(data, CELLS, CELLS);

  map.magFilter = NearestFilter;
  map.minFilter = NearestFilter;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  map.needsUpdate = true;

  return map;
};

/** The lens scene. */
// spec: docs/modern-rendering/lens-effects.md#oracle
export const feature: FeatureDefinition = {
  /** Adds the ground, the boards, the spheres and the block; all released with the scene. */
  build: ({ disposer, scene, stack }) => {
    const map = checker();
    const groundMap = map.clone();

    groundMap.repeat.set(20, 20);
    groundMap.needsUpdate = true;

    const board = new MeshStandardNodeMaterial({ roughness: 1 });
    const ground = new MeshStandardNodeMaterial({ roughness: 1 });
    const glow = new MeshStandardNodeMaterial({ color: 0x000000 });
    const block = new MeshStandardNodeMaterial({
      color: 0xd04020,
      roughness: 0.7
    });

    board.colorNode = texture(map);
    ground.colorNode = texture(groundMap);
    // HDR emission: the bloom's input and the tone curve's highlight (several times the sun-lit white).
    glow.emissiveNode = color(1, 0.55, 0.2).mul(6);

    const plane = new PlaneGeometry(1, 1);
    const sphere = new SphereGeometry(0.5, 32, 16);
    const cube = new BoxGeometry(1, 1, 1);
    const meshes: Mesh[] = [];
    /** Adds a mesh at a Torque position (scene axes: Torque (x, y, z) is (x, z, -y)). */
    const place = (
      mesh: Mesh,
      [x, y, z]: readonly [number, number, number],
      name: string
    ) => {
      mesh.position.set(x, z, -y);
      mesh.name = `lens: ${name}`;
      scene.add(mesh);
      meshes.push(mesh);
      stack.lighting.register(mesh, { cast: true, receive: true });

      return mesh;
    };
    const floor = place(new Mesh(plane, ground), [0, 60, 0], 'ground');

    floor.rotation.x = -Math.PI / 2;
    floor.scale.set(300, 300, 1);

    // Boards face the camera (scene +z is Torque -y).
    place(new Mesh(plane, board), [-1.2, -8.5, 1.4], 'near board').scale.set(
      0.8,
      0.8,
      1
    );
    place(new Mesh(plane, board), [0, 0, 1.5], 'focus board').scale.set(
      3,
      3,
      1
    );
    for (const [index, distance] of [60, 90, 120].entries()) {
      place(
        new Mesh(plane, board),
        [-30 + index * 30, distance, 5],
        `far board ${String(distance)}`
      ).scale.set(10, 10, 1);
    }

    for (const [index, x] of [-3, 0, 3].entries()) {
      place(
        new Mesh(sphere, glow),
        [x, 1.5, 3.4 + index * 0.3],
        `glow ${String(index)}`
      );
    }

    const mover = place(
      new Mesh(cube, block),
      [...ORBIT.centre],
      'moving block'
    );

    disposer.add(() => {
      for (const mesh of meshes) {
        stack.lighting.unregister(mesh);
        mesh.removeFromParent();
      }

      plane.dispose();
      sphere.dispose();
      cube.dispose();
      board.dispose();
      ground.dispose();
      glow.dispose();
      block.dispose();
      map.dispose();
      groundMap.dispose();
    });

    return {
      /** The feature read-outs. */
      describe: () => ({ meshes: meshes.length, orbit: ORBIT }),
      poses: {
        front: { eye: [0, -10, 2], target: [0, 0, 1.5] }
      },
      /** Moves the block on its circle at a constant speed (Torque x-y plane). */
      update: (seconds) => {
        const angle = (seconds * ORBIT.speed) / ORBIT.radius;

        mover.position.set(
          ORBIT.centre[0] + Math.cos(angle) * ORBIT.radius,
          ORBIT.centre[2],
          -(ORBIT.centre[1] + Math.sin(angle) * ORBIT.radius)
        );
        mover.rotation.y = angle;
      }
    };
  },
  description:
    'checker boards near, on the playfield and far, glowing spheres and a block circling at 40 m/s: the output and lens phase (T-457)'
};
