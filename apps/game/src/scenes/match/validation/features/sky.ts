// The `sky` feature scene (T-460): open sky over a wide flat ground and one tall column, for the Modern sky and clouds
// phase. The ground and the column use the real-time Lambert model the game's materials use (`realtime-lambert.ts`), so
// the cloud shadow reaches them through the `lighting` seam's sun term as it reaches the terrain. The poses look straight
// up (the cover check), down onto the ground from above (the cloud-shadow check), and along the horizon away from the
// sun (the horizon colour check); the `sky` levers sweep the sun from noon to dusk. Torque axes in the poses: the ground
// is z = 0 around the origin.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import {
  CylinderGeometry,
  DataTexture,
  Mesh,
  MeshLambertNodeMaterial,
  NearestFilter,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import { RealtimeLambertModel } from '../../../../render-kit/stack/realtime-lambert.ts';

/** The ground's side, metres: wide enough for the 3 x 3 grid of shadow patches 1 km apart (each 500 m across). */
export const SKY_GROUND_SIZE = 4000;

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
    // A faint 20 m checker (8 % contrast): the shadow patches away from the column are otherwise one flat colour, which
    // the harness's drawn check reads as not drawn. The shadow check divides on by off, so the checker cancels.
    const checker = new DataTexture(
      new Uint8Array([
        255, 255, 255, 255, 235, 235, 235, 255, 235, 235, 235, 255, 255, 255,
        255, 255
      ]),
      2,
      2
    );

    checker.magFilter = NearestFilter;
    checker.minFilter = NearestFilter;
    checker.wrapS = RepeatWrapping;
    checker.wrapT = RepeatWrapping;
    checker.repeat.set(SKY_GROUND_SIZE / 40, SKY_GROUND_SIZE / 40);
    checker.colorSpace = SRGBColorSpace;
    checker.needsUpdate = true;

    const groundMaterial = new LambertMaterial({
      color: 0x9a9a8a,
      map: checker
    });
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
      checker.dispose();
      columnMaterial.dispose();
    });

    return {
      /** The feature read-outs. */
      describe: () => ({
        // The clouds' drift and scroll offset (T-450 final validator: the drift check reads them beside its frames).
        clouds:
          (stack.pipeline.describe() as { clouds?: unknown }).clouds ?? null,
        columnHeight: SKY_COLUMN_HEIGHT,
        groundSize: SKY_GROUND_SIZE
      }),
      poses: {
        // Straight down from 250 m (inside the maps' 300 m fog start): the cloud-shadow check.
        ground: { eye: [0, -1, 250], target: [0, 0, 0] },
        groundE: { eye: [1000, -1, 250], target: [1000, 0, 0] },
        groundN: { eye: [0, 999, 250], target: [0, 1000, 0] },
        groundNE: { eye: [1000, 999, 250], target: [1000, 1000, 0] },
        groundNW: { eye: [-1000, 999, 250], target: [-1000, 1000, 0] },
        groundS: { eye: [0, -1001, 250], target: [0, -1000, 0] },
        groundSE: { eye: [1000, -1001, 250], target: [1000, -1000, 0] },
        // T-460 fix: eight more straight-down patches 1 km apart; the shadow check pools all nine. One 500 m patch
        // under km-sized clouds was all clear or all shadow by luck (shadowed share 0.013 at the map's coverage, 1.000
        // at 0.75); the 2.5 km grid reads the field's share (0.145 and 0.945 measured).
        groundSW: { eye: [-1000, -1001, 250], target: [-1000, -1000, 0] },
        groundW: { eye: [-1000, -1, 250], target: [-1000, 0, 0] },
        // Straight down from 400 m, 800 m across at the 90 degree FOV, inside the far plane (500 m on the feature): whole
        // cloud-shadow patch edges and their drift (`modern-match.ts --mode drift`, T-450 final validator).
        groundWide: { eye: [0, -1, 400], target: [0, 0, 0] },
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
