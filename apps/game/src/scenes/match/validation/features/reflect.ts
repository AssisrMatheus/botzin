// The `reflect` feature scene (T-459): a still water body (the Classic water material, single-texture path, no waves)
// under a bright gradient sky, a shore shelf with a red pole, a yellow box and a bot, and two reflective materials on the
// shore (a plated-metal sphere and a tilted glass pane, classed by name like the map materials). The camera sits low over
// the water. The check renders frames and reads: (1) the pole's mirror image in the water at the analytic mirror row
// (reflections.md oracle 1), at the levels that march; (2) no black or stepped band along the screen's bottom and side
// edges of the water (the fallback, oracle 2); (3) each reflective material's luminance with its reflection against the
// same frame with the material reflections off (`materialAmount` 0). Scene axes in the geometry (y up); Torque axes in the
// poses and probe points.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
// spec: docs/modern-rendering/reflections.md#oracle-additions
import {
  cameraPosition,
  mix,
  positionWorld,
  smoothstep,
  vec3
} from 'three/tsl';
import {
  BackSide,
  BoxGeometry,
  DataTexture,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  PlaneGeometry,
  RepeatWrapping,
  SphereGeometry,
  Vector3
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import { convertNodeMaterials } from '../../../../render-kit/shapes/node-materials.ts';
import { loadBotModel } from '../../../../render-kit/shapes/shape-template.ts';
import { mirrorPoint } from '../../../../render-kit/stack/features/reflection-march.ts';
import { createWater } from '../../../../render-kit/world/water.ts';
import { BOT_SHAPE_URL } from '../../world.ts';

/** The check frame's width; its height follows the camera's aspect. */
const CHECK_WIDTH = 960;

/** The pole: its centre (Torque x, y), its base and top heights (Torque z), metres. */
const POLE = { base: 0.6, top: 8.6, x: 0, y: 36 } as const;

/** The shore shelf's top (Torque z) and its near edge (Torque y). */
const SHORE = { edge: 30, top: 0.6 } as const;

/** The reflective materials' probe points (Torque axes): the sphere's upper side and the pane's centre. */
const SPHERE = { centre: [-6, 33, 2.1], radius: 1.5 } as const;
const PANE = { centre: [7, 32, 2.4] } as const;

/** Torque `(x, y, z)` is scene `(x, z, -y)`. */
const scene3 = (torque: readonly [number, number, number]) =>
  new Vector3(torque[0], torque[2], -torque[1]);

/** The median of a 5x5 block of one channel around a pixel (row 0 at the top). */
const sample = (
  pixels: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  channel: number
) => {
  const values: number[] = [];

  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const px = Math.min(width - 1, Math.max(0, Math.round(x) + dx));
      const py = Math.min(height - 1, Math.max(0, Math.round(y) + dy));

      values.push(pixels[(py * width + px) * 4 + channel] ?? 0);
    }
  }

  values.sort((left, right) => left - right);

  return values[12] ?? 0;
};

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

/** One pixel's luma (Rec. 709 weights on the 8-bit values). */
const luma = (pixels: Uint8Array, width: number, x: number, y: number) => {
  const at = (y * width + x) * 4;

  return (
    0.2126 * (pixels[at] ?? 0) +
    0.7152 * (pixels[at + 1] ?? 0) +
    0.0722 * (pixels[at + 2] ?? 0)
  );
};

/** A 4x4 surface texture of one encoded colour (the water's texture is read raw, like the map's). */
const flatTexture = (rgb: readonly [number, number, number]) => {
  const data = new Uint8Array(4 * 4 * 4);

  for (let index = 0; index < 16; index += 1)
    data.set([rgb[0], rgb[1], rgb[2], 255], index * 4);

  const map = new DataTexture(data, 4, 4);

  map.colorSpace = NoColorSpace;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.needsUpdate = true;

  return map;
};

/** The `reflect` scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the sky dome, the water, the lakebed, the shore and its objects; all released with the scene. */
  build: async ({ camera, disposer, gpu, scene, stack, textures }) => {
    const botModel = await loadBotModel(
      BOT_SHAPE_URL,
      textures,
      stack.lighting,
      gpu
    ).catch((error: unknown) =>
      error instanceof Error ? error : new Error(String(error))
    );

    if (botModel instanceof Error) return botModel;

    // The sky: a camera-centred dome, bright blue overhead to a pale horizon, warmer toward +x so a mirror flip shows.
    const domeGeometry = new SphereGeometry(1, 48, 24);
    const domeMaterial = new MeshBasicNodeMaterial();
    const up = positionWorld.sub(cameraPosition).normalize();

    domeMaterial.colorNode = mix(
      mix(
        vec3(0.82, 0.86, 0.92),
        vec3(0.22, 0.42, 0.85),
        smoothstep(0, 0.6, up.y)
      ),
      vec3(0.55, 0.58, 0.62),
      smoothstep(0, -0.2, up.y)
    ).add(vec3(0.12, 0.06, 0).mul(up.x.max(0)));
    domeMaterial.side = BackSide;
    domeMaterial.depthWrite = false;
    domeMaterial.fog = false;
    // Transparent, so the pre-pass leaves it out: the sky is "no surface" to the march, as the map's sky is far.
    domeMaterial.transparent = true;

    const dome = new Mesh(domeGeometry, domeMaterial);

    dome.name = 'reflect: sky';
    dome.renderOrder = -1;
    dome.frustumCulled = false;

    const surface = flatTexture([38, 66, 84]);
    const water = createWater({
      blocks: {
        accepted: new Uint8Array(9).fill(1),
        blocksX: 3,
        blocksY: 3,
        squaresX: 24,
        squaresY: 24,
        squareX0: 116,
        squareY0: 116
      },
      depthMaps: undefined,
      params: {
        depthGradient: 1,
        distortGridScale: 0,
        distortMagnitude: 0,
        distortTime: 1,
        envMapIntensity: 0,
        flowAngle: 0,
        flowRate: 0,
        liquidType: 'Water',
        maxAlpha: 1,
        minAlpha: 0,
        name: 'reflect: pond',
        position: [-96, -96, -10],
        scale: [192, 192, 10],
        shoreDepth: 1,
        specularColor: [0, 0, 0, 0],
        specularPower: 1,
        surfaceOpacity: 0.7,
        surfaceParallax: 0.5,
        tessellationShore: 1,
        tessellationSurface: 1,
        useDepthMap: false,
        waveMagnitude: 0
      },
      reach: 40,
      scene: { fog: stack.fog, sunDirection: stack.lighting.sunDirection },
      shore: undefined,
      specularMask: undefined,
      squareSize: 8,
      surface
    });

    const ground = new MeshBasicNodeMaterial({ color: 0x6f7a5a });
    const bed = new MeshBasicNodeMaterial({ color: 0x1c2420 });
    const red = new MeshBasicNodeMaterial({ color: 0xd02020 });
    const yellow = new MeshBasicNodeMaterial({ color: 0xe0c030 });
    const shoreGeometry = new BoxGeometry(192, SHORE.top + 4, 100);
    const bedGeometry = new PlaneGeometry(400, 400);
    const poleGeometry = new BoxGeometry(1, POLE.top - POLE.base, 1);
    const boxGeometry = new BoxGeometry(3, 3, 3);
    const shore = new Mesh(shoreGeometry, ground);
    const lakebed = new Mesh(bedGeometry, bed);
    const pole = new Mesh(poleGeometry, red);
    const box = new Mesh(boxGeometry, yellow);

    shore.position.set(0, (SHORE.top - 4) / 2, -(SHORE.edge + 50));
    lakebed.rotation.x = -Math.PI / 2;
    lakebed.position.y = -4;
    pole.position.set(POLE.x, (POLE.base + POLE.top) / 2, -POLE.y);
    box.position.set(-12, SHORE.top + 1.5, -42);

    // The reflective materials, named like map materials so the table classes them (`reflective-materials.ts`).
    const shapes = new Group();
    const metal = new MeshStandardMaterial({ color: 0x8c9096 });
    const glass = new MeshStandardMaterial({ color: 0x1e2c3a });
    const sphereGeometry = new SphereGeometry(SPHERE.radius, 48, 24);
    const paneGeometry = new PlaneGeometry(4, 3);
    const sphere = new Mesh(sphereGeometry, metal);
    const pane = new Mesh(paneGeometry, glass);

    metal.name = 'metalplate4';
    glass.name = 'WIND-OWA';
    sphere.position.copy(scene3(SPHERE.centre));
    pane.position.copy(scene3(PANE.centre));
    // Tilted back, so the pane faces the sky above the camera.
    pane.rotation.x = -1.0;
    shapes.add(sphere, pane);

    const converted = convertNodeMaterials(shapes, stack.lighting, 'static');
    const bot = botModel.create();

    bot.holder.position.set(10, SHORE.top, -38);
    bot.holder.rotation.y = Math.PI;

    const world = new Group();

    world.name = 'reflect';
    world.add(dome, water.mesh, lakebed, shore, pole, box, shapes, bot.holder);
    scene.add(world);

    const detach = stack.pipeline.reflections.attach({
      sky: [dome],
      surfaces: [water.reflection]
    });

    disposer.add(() => {
      detach();
      world.removeFromParent();
      botModel.dispose();
      water.dispose();
      surface.dispose();
      for (const geometry of [
        domeGeometry,
        shoreGeometry,
        bedGeometry,
        poleGeometry,
        boxGeometry,
        sphereGeometry,
        paneGeometry
      ])
        geometry.dispose();
      for (const material of [
        domeMaterial,
        ground,
        bed,
        red,
        yellow,
        metal,
        glass,
        ...converted
      ])
        material.dispose();
    });

    const clock = { seconds: 0 };
    const projected = new Vector3();
    /** A Torque point's pixel in a `width` x `height` frame of the current camera. */
    const pixelOf = (
      torque: readonly [number, number, number],
      width: number,
      height: number
    ) => {
      projected.copy(scene3(torque)).project(camera);

      return [
        ((projected.x + 1) / 2) * width,
        ((1 - projected.y) / 2) * height
      ] as const;
    };

    return {
      /**
       * The frame check: renders a frame (and one with the material reflections off) and reads the pole's mirror, the
       * bottom and side bands of the water, and the two reflective materials. Classic returns null: nothing is built.
       */
      check: async () => {
        const drawn = stack.pipeline.describe() as {
          reflections?: { march?: null | string; technique?: string };
        };
        const technique = drawn.reflections?.technique ?? 'classic';
        const marches =
          drawn.reflections?.march !== null &&
          drawn.reflections?.march !== undefined;
        const width = CHECK_WIDTH;
        const height = Math.round(width / camera.aspect);

        camera.updateMatrixWorld();

        // Real frames first: the level's once-a-frame update (tuning, cube, march) runs on the engine's frames, and the
        // march reads last frame's colour.
        await nextFrames(3);
        await stack.readFrame(width, height);
        const pixels = await stack.readFrame(width, height);
        // The pipeline's own tuning record (the one the levers write and the built level reads).
        const tuning = stack.pipeline.reflections.tuning();
        const amount = tuning.materialAmount;

        tuning.materialAmount = 0;
        await nextFrames(3);
        await stack.readFrame(width, height);
        const plain = await stack.readFrame(width, height);

        tuning.materialAmount = amount;
        await nextFrames(1);

        // (1) The pole's mirror: a point 2 m below its top, mirrored in the plane (Torque z = 0).
        const point: [number, number, number] = [
          POLE.x,
          POLE.y - 0.5,
          POLE.top - 2
        ];
        const mirrored = mirrorPoint([point[0], point[2], point[1]], 0);
        const [mx, my] = pixelOf(
          [mirrored[0], mirrored[2], mirrored[1]],
          width,
          height
        );
        const [sideX] = pixelOf([POLE.x + 4, POLE.y - 0.5, 0], width, height);
        /** Red minus blue at a pixel: how much of the pole shows there. */
        const redness = (x: number, y: number) =>
          sample(pixels, width, height, x, y, 0) -
          sample(pixels, width, height, x, y, 2);
        const atMirror = redness(mx, my);
        const beside = redness(sideX, my);
        // The mirror of the pole's top: the last row of the red run below the waterline, against its prediction.
        const [, topRow] = pixelOf(
          [POLE.x, POLE.y - 0.5, -POLE.top],
          width,
          height
        );
        const [, waterline] = pixelOf([POLE.x, POLE.y - 0.5, 0], width, height);
        let runEnd = -1;

        for (let y = Math.ceil(waterline) + 2; y < height - 1; y += 1) {
          if (redness(mx, y) > 20) runEnd = y;
        }

        const mirror = {
          atMirror,
          beside,
          mirrorPixel: [Math.round(mx), Math.round(my)],
          ok: marches
            ? // Red over the larger of green and blue: the pole's colour, against a sky or cloud reflection beside it.
              atMirror >= 25 &&
              beside <= 5 &&
              runEnd >= 0 &&
              Math.abs(runEnd - topRow) <= 8
            : atMirror <= 5,
          predictedTopRow: Math.round(topRow),
          runEnd
        };

        // (2) The water's bottom band and side bands: no black pixel, no step between adjacent rows.
        const rows: number[] = [];
        let darkest = 255;

        for (let y = Math.round(height * 0.94); y < height; y += 1) {
          let sum = 0;

          for (let x = 0; x < width; x += 1) {
            const value = luma(pixels, width, x, y);

            sum += value;
            darkest = Math.min(darkest, value);
          }

          rows.push(sum / width);
        }

        for (let y = Math.round(waterline) + 4; y < height; y += 1) {
          for (const x of [0, 1, 2, width - 3, width - 2, width - 1])
            darkest = Math.min(darkest, luma(pixels, width, x, y));
        }

        const step = Math.max(
          0,
          ...rows
            .slice(1)
            .map((value, index) => Math.abs(value - (rows[index] ?? value)))
        );
        const edges = {
          darkest: Math.round(darkest),
          maxRowStep: Number(step.toFixed(2)),
          ok: darkest >= 12 && step <= 6
        };

        // (3) The reflective materials against the same frame with their reflections off.
        /** A material point: its luma with and without the material reflections. */
        const materialProbe = (torque: readonly [number, number, number]) => {
          const [x, y] = pixelOf(torque, width, height);
          const on =
            0.2126 * sample(pixels, width, height, x, y, 0) +
            0.7152 * sample(pixels, width, height, x, y, 1) +
            0.0722 * sample(pixels, width, height, x, y, 2);
          const off =
            0.2126 * sample(plain, width, height, x, y, 0) +
            0.7152 * sample(plain, width, height, x, y, 1) +
            0.0722 * sample(plain, width, height, x, y, 2);

          return {
            gain: Number((on - off).toFixed(2)),
            off: Math.round(off),
            on: Math.round(on),
            pixel: [Math.round(x), Math.round(y)]
          };
        };
        const sphereTop = materialProbe([
          SPHERE.centre[0],
          SPHERE.centre[1] - 0.4,
          SPHERE.centre[2] + SPHERE.radius * 0.9
        ]);
        const paneCentre = materialProbe(PANE.centre);
        const builtMaterials = technique !== 'classic';
        const materials = {
          ok: builtMaterials
            ? sphereTop.gain >= 1 && paneCentre.gain >= 3 && sphereTop.on < 250
            : Math.abs(sphereTop.gain) <= 1 && Math.abs(paneCentre.gain) <= 1,
          pane: paneCentre,
          sphere: sphereTop
        };

        return {
          edges,
          materials,
          mirror,
          pass: mirror.ok && edges.ok && materials.ok,
          size: [width, height],
          technique
        };
      },
      /** The feature read-outs. */
      describe: () => ({ pole: POLE, reflections: stack.pipeline.describe() }),
      poses: {
        edges: { eye: [0, -40, 7], target: [0, 10, -1] },
        low: { eye: [0, -30, 2.5], target: [0, 36, 2] }
      },
      /** The water's clock and eye; the dome follows the camera. */
      update: (seconds: number) => {
        clock.seconds = seconds;
        water.update(clock);
        water.setEye(camera.position);
        // The stage's dome stands in for the map's painted sky; the Modern sky (Clouds quality above classic, which
        // publishes `skyCube`) draws its own, so the dome steps aside for it.
        dome.visible = stack.pipeline.frameInputs.get('skyCube') === undefined;
        dome.position.copy(camera.position);
        dome.scale.setScalar(camera.far * 0.9);
      }
    };
  },
  description:
    'still water under a bright sky with a red pole, a box, a bot, a metal sphere and a glass pane on the shore (the Modern reflection phase, T-459)'
};
