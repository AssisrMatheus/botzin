// The `caster` feature scene (T-452, the scaffold's example): a box and a sphere standing on a plane under the map's sun,
// registered with the scene lighting as shadow casters and the plane as a receiver, so the Modern shadow phase sees its
// first shadow here. Classic draws no shadows (`lighting.setShadows(false)` is where the stack starts). Torque axes in
// the poses: the plane is the ground at z = 0 around the origin.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import {
  BoxGeometry,
  Mesh,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  SphereGeometry
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

/** The plane's side, in metres. */
const PLANE_SIZE = 40;

/** The caster scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the plane, the box and the sphere; their geometry and materials are released with the scene. */
  build: ({ disposer, scene, stack }) => {
    const ground = new MeshStandardNodeMaterial({
      color: 0x8a8a7a,
      roughness: 1
    });
    const solid = new MeshStandardNodeMaterial({
      color: 0xc06040,
      roughness: 0.6
    });
    const planeGeometry = new PlaneGeometry(PLANE_SIZE, PLANE_SIZE);
    const boxGeometry = new BoxGeometry(2, 2, 2);
    const sphereGeometry = new SphereGeometry(1.2, 32, 16);
    const plane = new Mesh(planeGeometry, ground);
    const box = new Mesh(boxGeometry, solid);
    const sphere = new Mesh(sphereGeometry, solid);

    plane.name = 'caster: plane';
    box.name = 'caster: box';
    sphere.name = 'caster: sphere';
    // Scene axes are y up: the plane lies flat; Torque (x, y, z) is scene (x, z, -y).
    plane.rotation.x = -Math.PI / 2;
    box.position.set(-2, 1, 0);
    sphere.position.set(3, 1.2, -2);
    scene.add(plane, box, sphere);
    stack.lighting.register(plane, { cast: false, receive: true });
    stack.lighting.register(box, { cast: true, receive: true });
    stack.lighting.register(sphere, { cast: true, receive: true });
    disposer.add(() => {
      for (const mesh of [plane, box, sphere]) {
        stack.lighting.unregister(mesh);
        mesh.removeFromParent();
      }

      planeGeometry.dispose();
      boxGeometry.dispose();
      sphereGeometry.dispose();
      ground.dispose();
      solid.dispose();
    });

    return {
      /** The feature read-outs. */
      describe: () => ({ meshes: 3, planeSize: PLANE_SIZE }),
      poses: {
        front: { eye: [0, -14, 6], target: [0, 0, 1] },
        side: { eye: [14, 2, 4], target: [0, 0, 1] },
        top: { eye: [0.5, -0.5, 30], target: [0, 0, 0] }
      }
    };
  },
  description:
    'a box and a sphere on a plane under the map sun: shadow casters and a receiver (the Modern shadow phase)'
};
