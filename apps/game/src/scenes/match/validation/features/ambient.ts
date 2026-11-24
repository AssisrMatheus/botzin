import {
  BLOCK_SIZE,
  buildTerrainGeometry,
  HEIGHT_SCALE
} from '@botzin/terrain-view/terrain-mesh';
// The `ambient` feature scene (T-458): the Modern ambient's stage. A 512 m terrain block (2 m squares) with a 6 m deep
// V crease, a 12 m slab overhang on a column, and three close boxes and a ball; the terrain block is registered as the
// pipeline's static world with the slab, the column and the props as its statics, so the BVH, the sky visibility and
// the static sun shadow trace them. Seen under an overcast lever setup (`sky.sunIntensity` low, `sky.ambientIntensity`
// high: ambient-dominant), its frame check (`check`) does what the phase's oracle asks:
//   1. sky visibility and the static sun shadow read back from the GPU at fixed texels agree with the CPU reference
//      (the same rays through three-mesh-bvh's CPU tree, `ambient-grid.ts`);
//   2. in the frame, the crease bottom and the ground under the overhang are darker than the open ground, and with
//      screen-space AO the ground at a prop's base darkens against open ground by at least 2 % (`gtao` or `ssao`) more than without
//      (`ambient.aoIntensity` 0); the crease's AO on/off ratios are reported too.
// `describe()` gives the harness's probes (crease bottom inside, open ground outside). Torque axes in the poses.
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  SphereGeometry,
  Vector3
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import {
  type AmbientGrid,
  skyVisibilityTexelInto,
  staticSunTexel
} from '../../../../render-kit/stack/features/ambient-grid.ts';
import { FOLD } from '../../../../render-kit/stack/features/sky-ambient-sh.ts';

/** The block: 2 m squares, south-west corner at Torque (-256, -256), flat at 10 m. */
const SQUARE = 2;
const ORIGIN: [number, number] = [-256, -256];
const BASE = 10;
/** The crease: along Torque y at grid x 140 (Torque x 24), 6 m deep, walls 1.5 m per square. */
const CREASE_X = 140;
const CREASE_DEPTH = 6;

/** Height in metres at grid corner (x, y). */
const heightAt = (x: number) =>
  BASE - Math.max(0, CREASE_DEPTH - 1.5 * Math.abs(x - CREASE_X));

/** Raw heights of the block. */
const heights = () => {
  const raw = new Uint16Array(BLOCK_SIZE * BLOCK_SIZE);

  for (let y = 0; y < BLOCK_SIZE; y += 1) {
    for (let x = 0; x < BLOCK_SIZE; x += 1) {
      raw[y * BLOCK_SIZE + x] = Math.round(heightAt(x) / HEIGHT_SCALE);
    }
  }

  return raw;
};

/** The points the check and the probes read, Torque (x, y, z) on the ground. */
const POINTS = {
  creaseBottom: [ORIGIN[0] + CREASE_X * SQUARE, 0, BASE - CREASE_DEPTH],
  open: [-4, 20, BASE],
  underOverhang: [-12, 8, BASE]
} as const;

/** Readback size of the check's frame. */
const CHECK_WIDTH = 960;
/** Frames drawn before a measured frame, so a temporal resolve's history holds the change. */
const SETTLE = 16;
/** Low under the slab's front edge, looking north beneath it. */
const UNDER_POSE = {
  eye: [-12, -16, BASE + 1.5],
  target: [-12, 8, BASE + 0.5]
} as const;
/** Close over the props (AO is a contact term: a 1 m radius covers a few pixels only near the eye). */
const PROPS_POSE = {
  eye: [-2.75, -19, BASE + 5],
  target: [-2.75, -10, BASE]
} as const;
/**
 * The ground 0.3 m in front of a box's south face (the sun-lit side, so the contact is ambient and not black), and open
 * ground south-west of the props, seen from `props`.
 */
const CONTACT_BASE = [-4, -11.3, BASE] as const;
const OPEN_NEAR_PROPS = [-6.5, -12.5, BASE] as const;
/** Open ground in front of the slab, seen from the `under` pose. */
const OPEN_NEAR_OVERHANG = [-12, -6, BASE] as const;

/** The median of a 5x5 block of one channel's mean luma at pixel (x, y), top-left origin. */
const lumaAt = (
  pixels: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number
) => {
  const values: number[] = [];

  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const px = Math.min(width - 1, Math.max(0, Math.round(x) + dx));
      const py = Math.min(height - 1, Math.max(0, Math.round(y) + dy));
      const at = (py * width + px) * 4;

      values.push(
        0.2126 * (pixels[at] ?? 0) +
          0.7152 * (pixels[at + 1] ?? 0) +
          0.0722 * (pixels[at + 2] ?? 0)
      );
    }
  }

  values.sort((left, right) => left - right);

  return values[12] ?? 0;
};

/** The cell of a grid under Torque (x, y). */
const cellAt = (grid: AmbientGrid, x: number, y: number) => {
  const i = Math.min(
    grid.side - 1,
    Math.max(0, Math.floor((x - grid.origin[0]) / grid.texel))
  );
  const j = Math.min(
    grid.side - 1,
    Math.max(0, Math.floor((y - grid.origin[1]) / grid.texel))
  );

  return j * grid.side + i;
};

/**
 * The band a down-facing normal's sky-SH irradiance keeps over an up-facing one's (T-450 fix wave): below the horizon
 * the Modern sky's SH carries the ground, an albedo of about 0.3 (`ambient.groundAlbedo`) under the sky's light, so the
 * ratio sits near 0.3 (measured 0.26 and 0.28 at Clouds `low` and `ultra`, `work/t-450/fix-a/w3-t458-clouds`); the sky
 * cube's own lower half there (mutation M10) is near black (0.004 and 0.002, `w3-t458-m10`), and a sky colour lifted
 * into it would read toward 1. The band was set after those readings, half and twice the albedo's share.
 */
const SKY_DOWN_MIN = 0.15;
const SKY_DOWN_MAX = 0.6;

/**
 * The down-over-up irradiance of the sky SH the ambient reads (nine `vec4` coefficients, folded as `irradianceNode`), or
 * null when the ambient's source is not the Modern sky.
 */
const skyDownRatio = async (
  source: unknown,
  read: () => Promise<Float32Array | undefined>
) => {
  if (typeof source !== 'string' || !source.startsWith('sky-sh')) return null;

  const coefficients = await read();

  if (coefficients === undefined) return null;

  /** Rec. 709 luma of the SH irradiance at the unit normal (0, y, 0). */
  const irradiance = (y: number) => {
    // The basis at (0, y, 0): 1, y, z, x, xy, yz, 3z^2 - 1, xz, x^2 - y^2.
    const basis = [1, y, 0, 0, 0, 0, -1, 0, -y * y];
    const rgb = [0, 1, 2].map((channel) =>
      basis.reduce(
        (sum, value, index) =>
          sum +
          (coefficients[index * 4 + channel] ?? 0) * (FOLD[index] ?? 0) * value,
        0
      )
    );

    return Math.max(
      0,
      0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0)
    );
  };
  const up = irradiance(1);

  return up > 0 ? irradiance(-1) / up : null;
};

/** The `ambient` scene. */
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
export const feature: FeatureDefinition = {
  /** Adds the terrain, the overhang and the props, and registers the static world. */
  build: ({ camera, disposer, scene, stack }) => {
    const raw = heights();
    const terrain = buildTerrainGeometry(raw, SQUARE);
    const terrainGeometry = new BufferGeometry();

    terrainGeometry.setAttribute(
      'position',
      new BufferAttribute(terrain.positions, 3)
    );
    terrainGeometry.setIndex(new BufferAttribute(terrain.indices, 1));
    terrainGeometry.computeVertexNormals();

    const groundMaterial = new MeshStandardNodeMaterial({
      color: 0x8c9a6e,
      roughness: 1
    });
    const stoneMaterial = new MeshStandardNodeMaterial({
      color: 0xb09070,
      roughness: 1
    });
    const propMaterial = new MeshStandardNodeMaterial({
      color: 0xc05040,
      roughness: 1
    });
    const ground = new Mesh(terrainGeometry, groundMaterial);
    const statics = new Group();
    const slabGeometry = new BoxGeometry(12, 0.5, 12);
    const columnGeometry = new BoxGeometry(1, 3, 1);
    const boxGeometry = new BoxGeometry(2, 2, 2);
    const ballGeometry = new SphereGeometry(1, 32, 16);
    /** Adds a static mesh at Torque (x, y, z) of its centre. */
    const place = (
      mesh: Mesh,
      [x, y, z]: readonly [number, number, number]
    ) => {
      mesh.position.set(x, z, -y);
      statics.add(mesh);
    };

    ground.name = 'ambient: terrain';
    statics.name = 'ambient: statics';
    ground.position.set(ORIGIN[0], 0, -ORIGIN[1]);
    // The overhang: a slab 3 m over the ground on one column at its corner.
    place(new Mesh(slabGeometry, stoneMaterial), [-12, 8, BASE + 3.25]);
    place(new Mesh(columnGeometry, stoneMaterial), [-17, 3, BASE + 1.5]);
    // Close props: two boxes 0.5 m apart, a third against them, and a ball resting on the ground.
    place(new Mesh(boxGeometry, propMaterial), [-4, -10, BASE + 1]);
    place(new Mesh(boxGeometry, propMaterial), [-1.5, -10, BASE + 1]);
    place(new Mesh(boxGeometry, propMaterial), [-2.75, -7.5, BASE + 1]);
    place(new Mesh(ballGeometry, propMaterial), [2, -9, BASE + 1]);
    scene.add(ground, statics);

    for (const root of [ground, statics])
      stack.lighting.register(root, { cast: true, receive: true });

    const fog = stack.fog.colorLinear;

    stack.pipeline.setStaticWorld({
      horizon: [fog.r, fog.g, fog.b],
      roots: [statics],
      terrain: { heights: raw, origin: ORIGIN, squareSize: SQUARE }
    });

    disposer.add(() => {
      stack.pipeline.setStaticWorld(undefined);
      for (const root of [ground, statics]) {
        stack.lighting.unregister(root);
        root.removeFromParent();
      }
      terrainGeometry.dispose();
      slabGeometry.dispose();
      columnGeometry.dispose();
      boxGeometry.dispose();
      ballGeometry.dispose();
      groundMaterial.dispose();
      stoneMaterial.dispose();
      propMaterial.dispose();
    });

    const point = new Vector3();
    /** A Torque point as screen fractions of the current camera, or null off screen. */
    const onScreen = (torque: readonly [number, number, number]) => {
      point.set(torque[0], torque[2], -torque[1]).project(camera);

      const u = (point.x + 1) / 2;
      const v = (1 - point.y) / 2;

      return point.z > 1 || u < 0 || u > 1 || v < 0 || v > 1 ? null : [u, v];
    };
    const ambient = stack.pipeline.ambient;

    return {
      /** The frame check (see the header). Null when the ambient is not built (a baked mix). */
      check: async () => {
        // Draw until the scheduler is idle and the BVH bakes are shown (a lever's rebake may still be blending).
        for (let frame = 0; frame < 240; frame += 1) {
          const state = ambient.describe();

          if (
            state.scheduler.state === 'idle' &&
            state.bvh !== 'building' &&
            (state.skyVisibility === null || state.skyVisibility.ready)
          ) {
            break;
          }

          await stack.readFrame(64, 36);
        }

        const described = ambient.describe();
        const reference = ambient.reference();

        if (described.model === null) return null;

        // 1. GPU against CPU at fixed texels.
        const parity: unknown[] = [];
        let parityOk = true;
        const sky = described.skyVisibility;
        const skyGrid = reference?.skyGrid;
        const skyGpu = await ambient.read('sky');

        if (
          sky !== null &&
          reference !== undefined &&
          skyGrid !== undefined &&
          skyGpu !== undefined
        ) {
          const out = new Float64Array(4);

          for (const [name, at] of Object.entries(POINTS)) {
            const cell = cellAt(skyGrid, at[0], at[1]);

            skyVisibilityTexelInto(
              out,
              skyGrid,
              cell,
              {
                bias: sky.bias,
                liftRange: sky.lift,
                range: sky.range,
                rays: sky.rays
              },
              reference.anyHit
            );

            const gpu = [
              skyGpu[cell * 4 + 2] ?? -1,
              skyGpu[cell * 4 + 3] ?? -1
            ];
            const cpu = [out[2] ?? -2, out[3] ?? -2];
            // One ray either way: the hash rotation is f32 on the GPU and f64 here.
            const ok =
              Math.abs((gpu[0] ?? 0) - (cpu[0] ?? 0)) <= 1.01 / sky.rays &&
              Math.abs((gpu[1] ?? 0) - (cpu[1] ?? 0)) <= 1.01 / sky.rays;

            parityOk &&= ok;
            parity.push({ bake: 'sky', cell, cpu, gpu, name, ok });
          }
        }

        const sun = described.staticSun;
        const sunGrid = reference?.sunGrid;
        const sunGpu = await ambient.read('sun');
        const sunTarget = await ambient.read('sunTarget');

        if (
          sun !== null &&
          reference !== undefined &&
          sunGrid !== undefined &&
          sunGpu !== undefined
        ) {
          for (const [name, at] of Object.entries(POINTS)) {
            const cell = cellAt(sunGrid, at[0], at[1]);
            const cpu = staticSunTexel(
              sunGrid,
              cell,
              sun.toSun as [number, number, number],
              { bias: sun.bias, rays: sun.rays, tanRadius: sun.tanRadius },
              reference.anyHit
            );
            const gpu = sunGpu[cell] ?? -1;
            const ok = Math.abs(gpu - cpu) <= 1.01 / sun.rays;

            parityOk &&= ok;
            parity.push({
              bake: 'sun',
              cell,
              cpu,
              gpu,
              name,
              ok,
              target: sunTarget?.[cell] ?? null
            });
          }
        }

        // 2. The frame: crease and overhang against open ground, AO on and off.
        const width = CHECK_WIDTH;
        const height = Math.round(width / camera.aspect);

        const saved = {
          position: camera.position.clone(),
          quaternion: camera.quaternion.clone()
        };
        /** Places the camera at a Torque pose (the scene's `applyPose` without the FOV, which stays). */
        const look = (pose: {
          readonly eye: readonly [number, number, number];
          readonly target: readonly [number, number, number];
        }) => {
          camera.position.set(pose.eye[0], pose.eye[2], -pose.eye[1]);
          camera.lookAt(pose.target[0], pose.target[2], -pose.target[1]);
          camera.updateMatrixWorld();
        };
        /** Luma at Torque points after `SETTLE` frames (a temporal resolve converges), plus the open-ground point. */
        const measure = async (
          points: Readonly<Record<string, readonly [number, number, number]>>
        ) => {
          let pixels = await stack.readFrame(width, height);

          for (let frame = 1; frame < SETTLE; frame += 1) {
            pixels = await stack.readFrame(width, height);
          }

          const values: Record<string, null | number> = {};

          for (const [name, torque] of Object.entries(points)) {
            const at = onScreen(torque);

            values[name] =
              at === null
                ? null
                : lumaAt(
                    pixels,
                    width,
                    height,
                    (at[0] ?? 0) * width,
                    (at[1] ?? 0) * height
                  );
          }

          return values;
        };
        /** The crease at the scene's first pose, and the overhang from the low `under` pose, with AO as set. */
        const sample = async () => {
          camera.position.copy(saved.position);
          camera.quaternion.copy(saved.quaternion);
          camera.updateMatrixWorld();

          const crease = await measure({
            crease: POINTS.creaseBottom,
            open: POINTS.open
          });
          look(PROPS_POSE);

          const contact = await measure({
            contact: CONTACT_BASE,
            open: OPEN_NEAR_PROPS
          });

          look(UNDER_POSE);

          const overhang = await measure({
            open: OPEN_NEAR_OVERHANG,
            underOverhang: POINTS.underOverhang
          });

          return { contact, crease, overhang };
        };
        const on = await sample();
        const intensity = ambient.tuning().aoIntensity;

        ambient.setTuning({ aoIntensity: 0 });
        const off = await sample();

        ambient.setTuning({ aoIntensity: intensity });
        camera.position.copy(saved.position);
        camera.quaternion.copy(saved.quaternion);
        camera.updateMatrixWorld();

        /** `inside / open` of one measure, or null when a point is off screen. */
        const ratioOf = (
          values: Record<string, null | number>,
          key: string
        ) => {
          const inside = values[key];
          const open = values.open;

          return inside === null ||
            inside === undefined ||
            open === null ||
            open === undefined ||
            open === 0
            ? null
            : inside / open;
        };
        const creaseOn = ratioOf(on.crease, 'crease');
        const creaseOff = ratioOf(off.crease, 'crease');
        const overhangOn = ratioOf(on.overhang, 'underOverhang');
        const darker =
          creaseOn !== null &&
          overhangOn !== null &&
          creaseOn < 1 &&
          overhangOn < 0.8;
        const contactOn = ratioOf(on.contact, 'contact');
        const contactOff = ratioOf(off.contact, 'contact');
        // Only with screen-space AO built: the ground at a prop's base loses more against open ground with it than without
        // (screen-space AO is the contact term; the 16 m crease is sky visibility's scale): 2 %, `gtao` and `ssao` alike
        // (the bar set before the run; T-458 had lowered `ssao` to 1 % after measuring 1.79 %, the wave-B validator
        // measured 2.53 % and restored it).
        // The sky SH's lower half (T-450 fix wave, the final validator's mutation M10): with the Modern sky (Clouds above
        // `classic`) the ambient reads the sky's SH, whose directions below the horizon must carry the ground, not the
        // sky; a down-facing normal's irradiance over an up-facing one's (Rec. 709 luma of the folded SH, as
        // `irradianceNode`) stays within `SKY_DOWN_MIN` to `SKY_DOWN_MAX`. Without the Modern sky there is no verdict (null).
        const skyDown = await skyDownRatio(described.source, () =>
          ambient.read('skySh')
        );
        const aoMargin = 0.02;
        const aoBites =
          described.ao === null ||
          (contactOn !== null &&
            contactOff !== null &&
            contactOn <= contactOff - aoMargin);

        return {
          ambient: described,
          ao: described.ao,
          frame: {
            aoBites,
            aoMargin,
            contactOff,
            contactOn,
            creaseOff,
            creaseOn,
            darker,
            off,
            on,
            overhangOn
          },
          parity,
          pass:
            parityOk &&
            darker &&
            aoBites &&
            (skyDown === null ||
              (skyDown >= SKY_DOWN_MIN && skyDown <= SKY_DOWN_MAX)),
          skyDown,
          skyDownBand: [SKY_DOWN_MIN, SKY_DOWN_MAX],
          timings: described.timings
        };
      },
      /** The probes for the harness and the ambient's description. */
      describe: () => ({
        ambient: ambient.describe(),
        probes: {
          inside: onScreen(POINTS.creaseBottom),
          outside: onScreen(POINTS.open)
        }
      }),
      poses: {
        // Down the crease, the overhang to the left.
        crease: { eye: [24, -30, 22], target: [14, 8, 6] },
        // Oblique over the crease, the overhang and the props in one frame.
        overview: { eye: [-34, -42, 34], target: [4, 6, 9] },
        // Close over the props: the contact gap between the boxes.
        props: PROPS_POSE,
        // Low under the slab's front edge: the ground beneath it against the open ground in front.
        under: UNDER_POSE
      }
    };
  },
  description:
    'a 6 m crease, a slab overhang and close props on a 512 m terrain block under an overcast sky (the ambient phase, T-458)'
};
