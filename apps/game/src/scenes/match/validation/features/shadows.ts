// The `shadows` feature scene (T-454): the sun shadow phase's casters on one ground. The match's bot (`bot01`, its own
// lit materials), a tall column, an alpha-tested screen (a checker of holes, `alphaTest` 0.5) and a mound that shades
// the ground behind it stand on a 120 m ground, all registered with the scene lighting as casters and receivers. The
// map's sun lights it, moved by the `sky` levers (a low sun: `sky.elevationOffset` -10 on world_1). `describe()` gives
// two probes for the frame check: a ground point inside the column's predicted shadow (traced from the column's top
// along the sun's direction, computed here from the live sun) and one beside it, as screen fractions of the current
// camera, so a check compares their luma. Torque axes in the poses; the scene is (x, z, -y) of Torque.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import {
  BoxGeometry,
  DataTexture,
  DoubleSide,
  Mesh,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import { loadBotModel } from '../../../../render-kit/shapes/shape-template.ts';
import { BOT_SHAPE_URL } from '../../world.ts';
import {
  COLUMN_HEIGHT,
  COLUMN_SIDE,
  GROUND_GRID,
  GROUND_SIZE,
  groundHeight,
  probePoints
} from './shadows-layout.ts';

/** A 64x64 checker of opaque and clear 8x8 cells: the alpha-tested caster's texture (its holes must cast no shadow). */
const checkerTexture = () => {
  const size = 64;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const at = (y * size + x) * 4;
      const solid = ((x >> 3) + (y >> 3)) % 2 === 0;

      data[at] = 70;
      data[at + 1] = 150;
      data[at + 2] = 90;
      data[at + 3] = solid ? 255 : 0;
    }
  }

  const map = new DataTexture(data, size, size);

  map.colorSpace = SRGBColorSpace;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.needsUpdate = true;

  return map;
};

/** The `shadows` scene. */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const feature: FeatureDefinition = {
  /** Adds the ground, the column, the screen and the bot; everything is released with the scene. */
  build: async ({ camera, disposer, gpu, ktx, scene, stack }) => {
    const botModel = await loadBotModel(
      BOT_SHAPE_URL,
      ktx,
      stack.lighting,
      gpu
    ).catch((error: unknown) =>
      error instanceof Error ? error : new Error(String(error))
    );

    if (botModel instanceof Error) return botModel;

    const groundGeometry = new PlaneGeometry(
      GROUND_SIZE,
      GROUND_SIZE,
      GROUND_GRID,
      GROUND_GRID
    );
    const positions = groundGeometry.getAttribute('position');

    // The plane lies in its own (x, y); turned flat below, its y is Torque y and its z is height.
    for (let index = 0; index < positions.count; index += 1) {
      positions.setZ(
        index,
        groundHeight(positions.getX(index), positions.getY(index))
      );
    }

    groundGeometry.computeVertexNormals();

    const groundMaterial = new MeshStandardNodeMaterial({
      color: 0x8a8a7a,
      roughness: 1
    });
    const solidMaterial = new MeshStandardNodeMaterial({
      color: 0xc06040,
      roughness: 0.8
    });
    const checker = checkerTexture();
    const screenMaterial = new MeshStandardNodeMaterial({
      alphaTest: 0.5,
      map: checker,
      roughness: 1,
      side: DoubleSide
    });
    const columnGeometry = new BoxGeometry(
      COLUMN_SIDE,
      COLUMN_HEIGHT,
      COLUMN_SIDE
    );
    const screenGeometry = new PlaneGeometry(6, 4);
    const ground = new Mesh(groundGeometry, groundMaterial);
    const column = new Mesh(columnGeometry, solidMaterial);
    const screen = new Mesh(screenGeometry, screenMaterial);
    const bot = botModel.create();

    ground.name = 'shadows: ground';
    column.name = 'shadows: column';
    screen.name = 'shadows: alpha-tested screen';
    ground.rotation.x = -Math.PI / 2;
    column.position.set(0, COLUMN_HEIGHT / 2, 0);
    // Torque (8, -6), 2.5 m up, turned to face the map's sun (its horizontal direction), so its holes cast a full
    // checker rather than an edge-on sliver.
    screen.position.set(8, 2.5, 6);
    screen.rotation.y = Math.atan2(
      stack.lighting.sun.position.x,
      stack.lighting.sun.position.z
    );
    // Torque (-6, -5) on the flat ground.
    bot.holder.position.set(-6, 0, 5);
    scene.add(ground, column, screen, bot.holder);

    const roots = [ground, column, screen, bot.holder];

    for (const root of roots)
      stack.lighting.register(root, { cast: true, receive: true });

    disposer.add(() => {
      for (const root of roots) {
        stack.lighting.unregister(root);
        root.removeFromParent();
      }

      botModel.dispose();
      groundGeometry.dispose();
      columnGeometry.dispose();
      screenGeometry.dispose();
      groundMaterial.dispose();
      solidMaterial.dispose();
      screenMaterial.dispose();
      checker.dispose();
    });

    const toSun = new Vector3();
    const point = new Vector3();
    /** A Torque point as screen fractions of the current camera (0..1 from the top left), or null behind it. */
    const onScreen = (torque: readonly [number, number, number]) => {
      point.set(torque[0], torque[2], -torque[1]).project(camera);

      const u = (point.x + 1) / 2;
      const v = (1 - point.y) / 2;

      // Behind the camera or outside the frame: no probe.
      return point.z > 1 || u < 0 || u > 1 || v < 0 || v > 1 ? null : [u, v];
    };

    return {
      /** The probes for the current sun and camera, with the sun's elevation; plain data. */
      describe: () => {
        const sun = stack.lighting.sun.position;

        toSun.copy(sun).normalize();

        // Scene (x, y, z) is Torque (x, -z, y).
        const torqueToSun = [toSun.x, -toSun.z, toSun.y] as const;
        const probes = probePoints(torqueToSun);

        return {
          columnHeight: COLUMN_HEIGHT,
          probes:
            probes === undefined
              ? null
              : {
                  inside: onScreen(probes.inside),
                  outside: onScreen(probes.outside)
                },
          shadowTip: probes?.tip ?? null,
          sunElevationDeg:
            (Math.asin(Math.min(1, torqueToSun[2])) * 180) / Math.PI
        };
      },
      poses: {
        // Low beside the bot: the contact shadow at its feet and the screen's holes.
        contact: { eye: [-1, -12, 2.5], target: [-6, -4, 1] },
        // Within 25 m of the column's shadow, so every level's cascades reach it (`low` ends at 40 m).
        near: { eye: [2, -14, 12], target: [10, 8, 0] },
        // High and oblique over the column: its whole shadow, the screen's and the bot's in one frame.
        overview: { eye: [4, -34, 30], target: [-4, 8, 0] }
      }
    };
  },
  description:
    'a bot, an 8 m column, an alpha-tested screen and a mound on a 120 m ground under the map sun (the sun shadow phase, T-454)'
};
