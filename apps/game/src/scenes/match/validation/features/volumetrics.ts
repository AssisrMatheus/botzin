// The `volumetrics` feature scene (T-462): a wide slatted roof 30 m above a plane, its slots running along the view, so
// the map's sun falls through them in sheets of light crossing the fog under the roof, seen from inside its shadow. The
// `check` is volumetrics.md oracle 3 on the frame: it reads a band of rows below the horizon with the volumetric shadow
// map as built and again forced all-lit (`volumetrics.forceLit`); the shafts exist when the shadowed frame differs from
// the all-lit one and its luma across the band varies more (the sheets), and the frame is not one flat colour. Volumetrics
// `classic` and `low` build nothing and have no verdict. Torque axes in the poses: the plane is the ground at z = 0.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
// spec: docs/modern-rendering/volumetrics.md#oracle-additions
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  PlaneGeometry
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import { volumetricTuning } from '../../../../render-kit/stack/features/volumetrics/volumetric-params.ts';

/** The roof: its height, its half extent and the slat and slot widths, metres (scene axes, y up). */
const ROOF = {
  half: 110,
  height: 30,
  slat: 4,
  slot: 2.5,
  thickness: 1
} as const;

/** The check frame's width; its height follows the camera's aspect. */
const CHECK_WIDTH = 960;

/** Frames drawn after a switch of the forced-lit lever before reading, so a history of 0.95 has settled (0.95^60). */
const SETTLE_FRAMES = 60;

/** The band of rows the check reads, as shares of the frame height (just below the horizon of the level pose). */
const BAND = [0.52, 0.62] as const;

/** PASS thresholds, in 8-bit luma levels: shadowed against all-lit, and the extra spread across the band. */
const MIN_DIFFERENCE = 1.5;
const MIN_EXTRA_SPREAD = 1;

/** Luma per column of the band (Rec. 709 weights over 8-bit sRGB), the middle 80 % of the width. */
const bandProfile = (pixels: Uint8Array, width: number, height: number) => {
  const top = Math.round(BAND[0] * height);
  const bottom = Math.round(BAND[1] * height);
  const left = Math.round(width * 0.1);
  const right = Math.round(width * 0.9);
  const profile: number[] = [];

  for (let x = left; x < right; x += 1) {
    let sum = 0;

    for (let y = top; y < bottom; y += 1) {
      const at = (y * width + x) * 4;

      sum +=
        0.2126 * (pixels[at] ?? 0) +
        0.7152 * (pixels[at + 1] ?? 0) +
        0.0722 * (pixels[at + 2] ?? 0);
    }

    profile.push(sum / Math.max(1, bottom - top));
  }

  return profile;
};

/** The standard deviation of a list. */
const stdev = (values: readonly number[]) => {
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);

  return Math.sqrt(
    values.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, values.length)
  );
};

/** The standard deviation of the whole frame's green channel (a flat frame has 0). */
const frameSpread = (pixels: Uint8Array) => {
  let sum = 0;
  let squares = 0;
  const count = pixels.length / 4;

  for (let index = 1; index < pixels.length; index += 4) {
    const value = pixels[index] ?? 0;

    sum += value;
    squares += value * value;
  }

  const mean = sum / count;

  return Math.sqrt(Math.max(0, squares / count - mean * mean));
};

/** The volumetrics scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the plane and the slatted roof (casters); their geometry and materials are released with the scene. */
  build: ({ camera, disposer, scene, stack }) => {
    const world = new Group();
    const ground = new MeshStandardNodeMaterial({
      color: 0x7a7a6a,
      roughness: 1
    });
    const slatMaterial = new MeshStandardNodeMaterial({
      color: 0x3a3430,
      roughness: 0.9
    });
    const groundGeometry = new PlaneGeometry(ROOF.half * 4, ROOF.half * 4);
    const slatGeometry = new BoxGeometry(
      ROOF.slat,
      ROOF.thickness,
      ROOF.half * 2
    );
    const plane = new Mesh(groundGeometry, ground);

    plane.name = 'volumetrics: ground';
    plane.rotation.x = -Math.PI / 2;
    world.add(plane);
    stack.lighting.register(plane, { cast: false, receive: true });

    const slats: Mesh[] = [];

    // Slats run along scene z (the view), side by side across x, with a slot between each two.
    for (let x = -ROOF.half; x <= ROOF.half; x += ROOF.slat + ROOF.slot) {
      const slat = new Mesh(slatGeometry, slatMaterial);

      slat.name = 'volumetrics: slat';
      slat.position.set(x, ROOF.height, 0);
      world.add(slat);
      slats.push(slat);
      stack.lighting.register(slat, { cast: true, receive: true });
    }

    scene.add(world);
    disposer.add(() => {
      for (const mesh of [plane, ...slats]) stack.lighting.unregister(mesh);
      world.removeFromParent();
      groundGeometry.dispose();
      slatGeometry.dispose();
      ground.dispose();
      slatMaterial.dispose();
    });

    /**
     * Lets the scene's own loop draw `frames` frames, then reads one at the check size. Real frames, not renders in one
     * task: three's per-frame nodes (the shafts' mask, an `RTTNode`) update once per animation frame.
     */
    const settleAndRead = async (frames: number) => {
      for (let index = 0; index < frames; index += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }

      const width = CHECK_WIDTH;
      const height = Math.round(width / camera.aspect);

      return { height, pixels: await stack.readFrame(width, height), width };
    };

    return {
      /**
       * Oracle 3 on the frame: the band below the horizon with the shadow map as built, then forced all-lit. Null when
       * the level builds no shafts (Classic, `low`, or no shadows).
       */
      check: async () => {
        const built = stack.pipeline.volumetrics.describe();

        if (built.shadow === null) return null;

        const kept = volumetricTuning.forceLit;

        volumetricTuning.forceLit = false;

        const shadowed = await settleAndRead(SETTLE_FRAMES);

        volumetricTuning.forceLit = true;

        const lit = await settleAndRead(SETTLE_FRAMES);

        volumetricTuning.forceLit = kept;
        // Back to the frame as built before the harness takes its own.
        await settleAndRead(SETTLE_FRAMES);

        const real = bandProfile(
          shadowed.pixels,
          shadowed.width,
          shadowed.height
        );
        const allLit = bandProfile(lit.pixels, lit.width, lit.height);
        const difference =
          real.reduce(
            (sum, value, index) => sum + Math.abs(value - (allLit[index] ?? 0)),
            0
          ) / Math.max(1, real.length);
        const spread = { allLit: stdev(allLit), shadowed: stdev(real) };
        const flat = frameSpread(shadowed.pixels);

        return {
          band: BAND,
          // Debug: the share of the volumetric shadow map the slats cover (0 means an empty map).
          coverage: await stack.pipeline.volumetrics.shadowCoverage(),
          difference,
          frameSpread: flat,
          kind: built.volume === null ? 'march' : 'volume',
          pass:
            flat > 1 &&
            difference >= MIN_DIFFERENCE &&
            spread.shadowed >= spread.allLit + MIN_EXTRA_SPREAD,
          size: [shadowed.width, shadowed.height],
          spread,
          thresholds: {
            difference: MIN_DIFFERENCE,
            extraSpread: MIN_EXTRA_SPREAD
          }
        };
      },
      /** The feature read-outs: the roof and what the volumetrics built. */
      describe: () => ({
        roof: ROOF,
        slats: slats.length,
        volumetrics: stack.pipeline.volumetrics.describe()
      }),
      poses: {
        // From outside the roof's shadow, looking across the sheets of light.
        across: { eye: [-160, 0, 12], target: [0, 0, 14] },
        // Under the roof, 8 m up, looking level along the slots (Torque +y is scene -z).
        under: { eye: [0, -60, 8], target: [0, 100, 8] }
      }
    };
  },
  description:
    'a slatted roof 30 m over a plane under the map sun: sheets of light through the slots in the fog (the volumetrics phase, T-462)'
};
