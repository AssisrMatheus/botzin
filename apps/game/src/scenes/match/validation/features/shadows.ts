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
  CONTACT_PATCH,
  edgeGrain,
  GROUND_GRID,
  GROUND_SIZE,
  groundHeight,
  lumaPercentile,
  probePoints
} from './shadows-layout.ts';

/**
 * The largest edge grain the check accepts (`edgeGrain`, a share of the light-to-shadow range), set 2026-11-20 before the
 * first run: a smooth ramp over a textured ground measures under 1 %, the per-pixel rotated disc several percent.
 */
const GRAIN_MAX = 0.02;

/**
 * The largest grain the contact check accepts over the patch around the bot at the `contact` pose (T-503: the contact
 * march's static dither, the hatch on penumbras and bots, measured by `edgeGrain`), set 2026-11-28 before the first run
 * and not changed after it.
 */
const CONTACT_GRAIN_MAX = 0.02;

/** The `contact` pose (also in `poses` below), Torque axes. */
const CONTACT_POSE = {
  eye: [-1, -12, 2.5],
  target: [-6, -4, 1]
} as const satisfies {
  eye: readonly [number, number, number];
  target: readonly [number, number, number];
};

/** The `near` pose: within 25 m of the column's shadow, so every level's cascades reach it (`low` ends at 40 m). */
const NEAR_POSE = {
  eye: [2, -14, 12],
  target: [10, 8, 0]
} as const satisfies {
  eye: readonly [number, number, number];
  target: readonly [number, number, number];
};

/** The console levers of a debug page (`window.botzin.levers`), when present. */
const leverCommands = () =>
  (
    globalThis as {
      botzin?: {
        levers?: {
          get: (path: string) => unknown;
          set: (path: string, value: unknown) => Promise<unknown>;
        };
      };
    }
  ).botzin?.levers;

/** Resolves after `count` animation frames (the engine draws one each). */
const nextFrames = (count: number) =>
  new Promise<void>((resolve) => {
    let left = count;
    /** Counts one frame down. */
    const tick = () => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  });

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
  build: async ({
    camera,
    disposer,
    gpu,
    renderer,
    scene,
    stack,
    textures
  }) => {
    const botModel = await loadBotModel(
      BOT_SHAPE_URL,
      textures,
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

    /** Rec. 709 luma of the 5 x 5 mean around pixel (x, y) of an RGBA frame. */
    const lumaAround = (
      pixels: Uint8Array,
      width: number,
      height: number,
      x: number,
      y: number
    ) => {
      let sum = 0;

      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const px = Math.min(width - 1, Math.max(0, Math.round(x) + dx));
          const py = Math.min(height - 1, Math.max(0, Math.round(y) + dy));
          const at = (py * width + px) * 4;

          sum +=
            0.2126 * (pixels[at] ?? 0) +
            0.7152 * (pixels[at + 1] ?? 0) +
            0.0722 * (pixels[at + 2] ?? 0);
        }
      }

      return sum / 25;
    };

    /**
     * The contact grain (T-503): from the `contact` pose with the ambient off, the `edgeGrain` over the patch of ground
     * around the bot (`CONTACT_PATCH`, its screen bounds), its lit and shadowed lumas read from the patch's own 95th and
     * 5th percentiles. The contact march's per-pixel jitter drew a static hatch there; the denoise removes it.
     */
    // spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
    const contactGrain = async () => {
      const saved = {
        position: camera.position.clone(),
        quaternion: camera.quaternion.clone()
      };
      const { eye, target } = CONTACT_POSE;

      camera.position.set(eye[0], eye[2], -eye[1]);
      camera.lookAt(target[0], target[2], -target[1]);
      camera.updateMatrixWorld();

      const [x0, y0, x1, y1] = CONTACT_PATCH;
      const corners = [
        [x0, y0],
        [x0, y1],
        [x1, y0],
        [x1, y1]
      ] as const;
      const commands = leverCommands();
      const ambient = Number(commands?.get('sky.ambientIntensity') ?? 1);
      const width = renderer.domElement.width;
      const height = renderer.domElement.height;
      let box = { x0: width, x1: 0, y0: height, y1: 0 };

      for (const [x, y] of corners) {
        point.set(x, groundHeight(x, y), -y).project(camera);
        box = {
          x0: Math.min(box.x0, Math.floor(((point.x + 1) / 2) * width)),
          x1: Math.max(box.x1, Math.ceil(((point.x + 1) / 2) * width)),
          y0: Math.min(box.y0, Math.floor(((1 - point.y) / 2) * height)),
          y1: Math.max(box.y1, Math.ceil(((1 - point.y) / 2) * height))
        };
      }

      box = {
        x0: Math.max(0, box.x0),
        x1: Math.min(width, box.x1),
        y0: Math.max(0, box.y0),
        y1: Math.min(height, box.y1)
      };
      await commands?.set('sky.ambientIntensity', 0);
      await nextFrames(4);

      const pixels = await stack.readFrame(width, height);

      await commands?.set('sky.ambientIntensity', ambient);
      camera.position.copy(saved.position);
      camera.quaternion.copy(saved.quaternion);
      camera.updateMatrixWorld();
      await nextFrames(1);

      const lit = lumaPercentile(pixels, width, box, 0.95);
      const shadowed = lumaPercentile(pixels, width, box, 0.05);
      const measured = edgeGrain(pixels, width, box, lit, shadowed);

      return {
        box,
        grain: measured.grain,
        grainMax: CONTACT_GRAIN_MAX,
        lit,
        pass:
          measured.grain !== null &&
          measured.pixels >= 50 &&
          lit - shadowed >= 40 &&
          measured.grain <= CONTACT_GRAIN_MAX,
        pixels: measured.pixels,
        shadowed
      };
    };

    return {
      /**
       * The frame check (T-454 wave-B fix): the grain of the column shadow's side edge, between the inside and outside
       * probes, at the drawing buffer's size with the ambient off, so the penumbra spans the whole range and a per-pixel
       * dither in it (the rotated disc, the grain T-454 attempt 3 removed) shows. Null while no sun shadow is built.
       */
      // spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
      check: async () => {
        const drawn = stack.pipeline.describe() as {
          shadows?: { cascades?: number };
        };

        if ((drawn.shadows?.cascades ?? 0) <= 0) return null;

        // From the `near` pose (every level's cascades reach the column's shadow there), put back afterwards.
        const saved = {
          position: camera.position.clone(),
          quaternion: camera.quaternion.clone()
        };
        const { eye, target } = NEAR_POSE;

        camera.position.set(eye[0], eye[2], -eye[1]);
        camera.lookAt(target[0], target[2], -target[1]);
        camera.updateMatrixWorld();

        const sun = stack.lighting.sun.position;

        toSun.copy(sun).normalize();

        const probes = probePoints([toSun.x, -toSun.z, toSun.y]);
        const inside = probes === undefined ? null : onScreen(probes.inside);
        const outside = probes === undefined ? null : onScreen(probes.outside);

        /** Puts the camera back where the check found it. */
        const restore = () => {
          camera.position.copy(saved.position);
          camera.quaternion.copy(saved.quaternion);
          camera.updateMatrixWorld();
        };

        if (inside === null || outside === null) {
          restore();

          return { pass: false, why: 'the probes are off screen' };
        }

        const commands = leverCommands();
        const ambient = Number(commands?.get('sky.ambientIntensity') ?? 1);

        await commands?.set('sky.ambientIntensity', 0);
        await nextFrames(4);

        const width = renderer.domElement.width;
        const height = renderer.domElement.height;
        const pixels = await stack.readFrame(width, height);

        await commands?.set('sky.ambientIntensity', ambient);
        restore();
        await nextFrames(1);

        const ix = (inside[0] ?? 0) * width;
        const iy = (inside[1] ?? 0) * height;
        const ox = (outside[0] ?? 0) * width;
        const oy = (outside[1] ?? 0) * height;
        const margin = Math.hypot(ox - ix, oy - iy) * 0.25;
        const box = {
          x0: Math.floor(Math.min(ix, ox) - margin),
          x1: Math.ceil(Math.max(ix, ox) + margin),
          y0: Math.floor(Math.min(iy, oy) - margin),
          y1: Math.ceil(Math.max(iy, oy) + margin)
        };
        const shadowed = lumaAround(pixels, width, height, ix, iy);
        const lit = lumaAround(pixels, width, height, ox, oy);
        const measured = edgeGrain(pixels, width, box, lit, shadowed);

        const edgePass =
          measured.grain !== null &&
          measured.pixels >= 50 &&
          lit - shadowed >= 40 &&
          measured.grain <= GRAIN_MAX;
        const contact = await contactGrain();

        return {
          ambientWas: ambient,
          box,
          contact,
          edgePass,
          grain: measured.grain,
          grainMax: GRAIN_MAX,
          lit,
          pass: edgePass && contact.pass,
          pixels: measured.pixels,
          shadowed,
          size: [width, height]
        };
      },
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
        contact: CONTACT_POSE,
        // Within 25 m of the column's shadow, so every level's cascades reach it (`low` ends at 40 m).
        near: NEAR_POSE,
        // High and oblique over the column: its whole shadow, the screen's and the bot's in one frame.
        overview: { eye: [4, -34, 30], target: [-4, 8, 0] }
      }
    };
  },
  description:
    'a bot, an 8 m column, an alpha-tested screen and a mound on a 120 m ground under the map sun (the sun shadow phase, T-454)'
};
