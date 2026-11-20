// The `sky` feature scene (T-460): open sky over a wide flat ground and one tall column, for the Modern sky and clouds
// phase. The ground and the column use the real-time Lambert model the game's materials use (`realtime-lambert.ts`), so
// the cloud shadow reaches them through the `lighting` seam's sun term as it reaches the terrain. The poses look straight
// up (the cover check), down onto the ground from above (the cloud-shadow check), and along the horizon away from the
// sun (the horizon colour check); the `sky` levers sweep the sun from noon to dusk. Torque axes in the poses: the ground
// is z = 0 around the origin.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import {
  CylinderGeometry,
  Mesh,
  MeshLambertNodeMaterial,
  PlaneGeometry
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import { RealtimeLambertModel } from '../../../../render-kit/stack/realtime-lambert.ts';

/** The ground's side, metres: wide enough that a cloud's shadow (hundreds of metres) lands on it. */
export const SKY_GROUND_SIZE = 3000;

/** The column's height, metres. */
export const SKY_COLUMN_HEIGHT = 60;

/** A Lambert material lit by the real-time Lambert model (the game materials' model under real-time lighting). */
class LambertMaterial extends MeshLambertNodeMaterial {
  /** The port's real-time model instead of three's physical one. */
  override setupLightingModel() {
    return new RealtimeLambertModel();
  }
}

/** The sky scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the ground and the column; released with the scene. */
  build: ({ disposer, scene, stack }) => {
    const groundMaterial = new LambertMaterial({ color: 0x9a9a8a });
    const columnMaterial = new LambertMaterial({ color: 0xc06040 });
    const groundGeometry = new PlaneGeometry(SKY_GROUND_SIZE, SKY_GROUND_SIZE);
    const columnGeometry = new CylinderGeometry(4, 4, SKY_COLUMN_HEIGHT, 24);
    const ground = new Mesh(groundGeometry, groundMaterial);
    const column = new Mesh(columnGeometry, columnMaterial);

    ground.name = 'sky: ground';
    column.name = 'sky: column';
    // Scene axes are y up: the plane lies flat.
    ground.rotation.x = -Math.PI / 2;
    column.position.set(0, SKY_COLUMN_HEIGHT / 2, -40);
    scene.add(ground, column);
    stack.lighting.register(ground, { cast: false, receive: true });
    stack.lighting.register(column, { cast: true, receive: true });
    stack.lighting.trackModelMaterial(groundMaterial);
    stack.lighting.trackModelMaterial(columnMaterial);
    disposer.add(() => {
      for (const mesh of [ground, column]) {
        stack.lighting.unregister(mesh);
        mesh.removeFromParent();
      }

      groundGeometry.dispose();
      columnGeometry.dispose();
      groundMaterial.dispose();
      columnMaterial.dispose();
    });

    return {
      /** The feature read-outs. */
      describe: () => ({
        columnHeight: SKY_COLUMN_HEIGHT,
        groundSize: SKY_GROUND_SIZE
      }),
      poses: {
        // Straight down from 250 m (inside the maps' 300 m fog start): the cloud-shadow check.
        ground: { eye: [0, -1, 250], target: [0, 0, 0] },
        // Along the horizon to the east, the column out of view: the horizon colour check.
        horizon: { eye: [0, 0, 2], target: [1000, 0, 20] },
        // Looking up and along: the sky, the clouds and the column against them.
        overview: { eye: [0, -120, 8], target: [0, 40, 60] },
        // Straight up (a hair off the pole so `lookAt` keeps an up axis): the cover check.
        zenith: { eye: [0, 0, 2], target: [0.01, 0.01, 1000] }
      }
    };
  },
  description:
    'open sky over a flat ground and a tall column: the Modern sky, clouds and cloud shadows (T-460)'
};
