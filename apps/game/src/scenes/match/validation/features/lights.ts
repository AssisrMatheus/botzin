// The `lights` feature scene (T-463, lighting-shadows.md "Local lights as built", emissives.md "Emissive pass as built"):
// a dark-lit ground (the map's sun and ambient turned down to a night level for the scene's life) with a column, a box
// and a sphere, an explosion light frozen on its ramp (or looping, the `lightsScene.explode` lever), a projectile light
// circling, a field item's pulsing light, and an emissive lava patch (the original's `lavapool` texture, self-lit) with its
// static emitters placed over it at load and colour derived from its texels. A grey additive quad stands beside the lava
// as the smoke that must not bloom. Every light's values are the datablocks' (`emissive-decisions.json`); positions are
// the scene's. Torque axes in the poses (z up); the scene is (x, z, -y) of Torque.
//
// Its frame check (`check`) does what the phase's oracle asks: (1) the light buffer around the probe light against the
// falloff maths (`pool.ts` `distanceAttenuation`, the shader's function); (2) the pool and the buffer agree on the final
// frame at ground probes (the check switches the path itself, then puts the level's back); (3) the emissive attachment is
// above the bloom floor over the lava and below it over the smoke quad and the ground.
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
import { defineLevers } from '@botzin/levers/schema';
import { texture, uniform } from 'three/tsl';
import {
  AdditiveBlending,
  BoxGeometry,
  CylinderGeometry,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  PlaneGeometry,
  SphereGeometry,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import { gameFileUrl } from '../../../../engine/assets/game-files.ts';
import { bloomParams } from '../../../../render-kit/stack/features/bloom-params.ts';
import {
  EMISSIVE_DECISIONS,
  itemLightOf
} from '../../../../render-kit/stack/features/emissive/emissive-decisions.ts';
import {
  emissiveTuning,
  markSelfLit
} from '../../../../render-kit/stack/features/emissive/emissive-output.ts';
import { localLightTuning } from '../../../../render-kit/stack/features/local-lights/params.ts';
import {
  distanceAttenuation,
  type StaticEmitter
} from '../../../../render-kit/stack/features/local-lights/pool.ts';

/** The scene's own levers: what the match would trigger. */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const lightsSceneLevers = defineLevers(
  'lightsScene',
  {
    explode: {
      cite: 'loops the explosion light over its lifetime (BotG1Explosion lifetimeMS 1200, player.cs:556) instead of holding it at `explosionPhase`',
      flag: false
    },
    explosionPhase: {
      cite: 'where on its ramp the held explosion light is (0 = start colour and radius, 1 = end); -1 turns it off',
      number: [0, -1, 1, 0.05]
    },
    projectileSpeed: {
      cite: 'the circling projectile light, radians per second (0 holds it)',
      number: [0.6, 0, 6, 0.1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/validation/features/lights.ts'
  }
);

/** The night the scene is lit by: a share of the map's sun and ambient (scene look, not the original's). */
const NIGHT = 0.04;

/** The ground's side, metres. */
const GROUND = 60;

/** The probe light (the held explosion): Torque (x, y), height above the ground. */
const PROBE = { height: 1.5, x: -8, y: 0 } as const;

/** The lava patch: centre (Torque x, y), side. */
const LAVA = { side: 8, x: 8, y: -6 } as const;

/** The smoke quad's centre (Torque x, y, z) and side. */
const SMOKE = { side: 3, x: 13.5, y: -6, z: 1.6 } as const;

/** The item: Torque (x, y), its light's height. */
const ITEM = { height: 0.6, x: 0, y: -9 } as const;

/** The projectile's circle: centre (Torque x, y), radius, height. */
const ORBIT = { height: 1.8, radius: 6, x: 6, y: 8 } as const;

/** The explosion's lifetime, ms (`BotG1Explosion` `lifetimeMS`, `script:server/player.cs:556`). */
const EXPLOSION_MS = 1200;

/** Static emitters per lava side (a large surface is covered by a few lights over it, emissives.md "The consumers"). */
const LAVA_LIGHTS_PER_SIDE = 2;

/** Luminance over which a lava texel is glowing (the mask; emissives.md step 3): a look value of the scene. */
const LAVA_MASK = 0.35;

/** The overview pose: every light, the lava and the smoke in view. */
const OVERVIEW = { eye: [0, -26, 16], target: [0, 0, 0] } as const;

/** The check frame's width. */
const CHECK_WIDTH = 960;

/** Torque (x, y, z) to scene (x, z, -y). */
const toScene = (x: number, y: number, z: number) => [x, z, -y] as const;

/** A decision's light record, or an error naming the missing row. */
const lightOf = (id: string) => {
  const light = EMISSIVE_DECISIONS[id]?.light;

  if (light === undefined)
    throw new Error(`emissive-decisions.json has no light for ${id}`);

  return light;
};

/** Three numbers of a decision field. */
const rgb = (value: unknown): [number, number, number] => {
  const list = value as readonly number[];

  return [list[0] ?? 0, list[1] ?? 0, list[2] ?? 0];
};

/** The mean linear colour of the texels over the mask, read from the decoded image (derived, never painted). */
const glowColourOf = (map: Texture): [number, number, number] => {
  const image = map.image as CanvasImageSource & {
    height: number;
    width: number;
  };
  const canvas = new OffscreenCanvas(image.width, image.height);
  // A CPU-backed canvas: the accelerated one read back zeros on the real-GPU flags (measured, T-463).
  const context = canvas.getContext('2d', {
    colorSpace: 'srgb',
    willReadFrequently: true
  });

  if (context === null) return [1, 0.4, 0.1];

  context.drawImage(image, 0, 0);

  const data = context.getImageData(0, 0, image.width, image.height).data;
  const sum = [0, 0, 0];
  let count = 0;
  /** sRGB byte to linear. */
  const linear = (byte: number) => {
    const c = byte / 255;

    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };

  for (let at = 0; at < data.length; at += 4) {
    const r = linear(data[at] ?? 0);
    const g = linear(data[at + 1] ?? 0);
    const b = linear(data[at + 2] ?? 0);

    if (0.2126 * r + 0.7152 * g + 0.0722 * b < LAVA_MASK) continue;
    sum[0] = (sum[0] ?? 0) + r;
    sum[1] = (sum[1] ?? 0) + g;
    sum[2] = (sum[2] ?? 0) + b;
    count += 1;
  }

  glowDiagnostics.texels = count;
  glowDiagnostics.size = [
    String(image.width),
    String(image.height),
    image.constructor.name,
    String(data[0]),
    String(data[1]),
    String(data.length)
  ].join(' ');

  return count === 0
    ? [0, 0, 0]
    : [(sum[0] ?? 0) / count, (sum[1] ?? 0) / count, (sum[2] ?? 0) / count];
};

/** What the last glow read found (the frame check reports it). */
const glowDiagnostics = { size: '', texels: 0 };

/** Reads a byte channel at a fractional pixel of a top-row-first readback. */
const byteAt = (
  pixels: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  channel: number
) => {
  const px = Math.min(width - 1, Math.max(0, Math.round(x)));
  const py = Math.min(height - 1, Math.max(0, Math.round(y)));

  return pixels[(py * width + px) * 4 + channel] ?? 0;
};

/** The lights scene. */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const feature: FeatureDefinition = {
  /** Adds the ground, the shapes, the lava and the smoke, dims the map's light, and submits the lights each frame. */
  build: async ({ camera, disposer, environment, levers, scene, stack }) => {
    const sink = stack.lighting.localLights;
    const lights = stack.pipeline.localLights;
    // The map's light, put back when the scene goes.
    const mission = environment.sun;

    stack.lighting.setSunLight({
      ...mission,
      ambient: [
        mission.ambient[0] * NIGHT,
        mission.ambient[1] * NIGHT,
        mission.ambient[2] * NIGHT
      ],
      color: [
        mission.color[0] * NIGHT,
        mission.color[1] * NIGHT,
        mission.color[2] * NIGHT
      ]
    });
    disposer.add(() => {
      stack.lighting.setSunLight(mission);
    });

    const lavaMap = await new TextureLoader().loadAsync(
      gameFileUrl('data/textures/lavapool.webp')
    );

    lavaMap.colorSpace = SRGBColorSpace;

    const grey = new MeshLambertNodeMaterial({ color: 0x8c8c8c });
    const stone = new MeshLambertNodeMaterial({ color: 0xb0a890 });
    const lava = new MeshBasicNodeMaterial();
    const smoke = new MeshBasicNodeMaterial({
      color: 0x606060,
      side: DoubleSide
    });
    const lavaGain = uniform(emissiveTuning.lavaGain).onFrameUpdate(
      () => emissiveTuning.lavaGain
    );

    lava.colorNode = texture(lavaMap);
    // The lava surface is self-lit (`liquid:Lava` decision): its own colour times the lava gain and `emissive.gain`.
    markSelfLit(lava, lavaGain);
    smoke.blending = AdditiveBlending;
    smoke.transparent = true;
    smoke.depthWrite = false;

    const planeGeometry = new PlaneGeometry(1, 1);
    const boxGeometry = new BoxGeometry(2, 2, 2);
    const columnGeometry = new CylinderGeometry(0.6, 0.6, 5, 24);
    const sphereGeometry = new SphereGeometry(1.1, 32, 16);
    const itemGeometry = new BoxGeometry(0.5, 0.5, 0.5);
    const ground = new Mesh(planeGeometry, grey);
    const box = new Mesh(boxGeometry, stone);
    const column = new Mesh(columnGeometry, stone);
    const sphere = new Mesh(sphereGeometry, stone);
    const item = new Mesh(itemGeometry, stone);
    const lavaPatch = new Mesh(planeGeometry, lava);
    const smokeQuad = new Mesh(planeGeometry, smoke);
    /** Places a mesh at a Torque point. */
    const place = (mesh: Mesh, x: number, y: number, z: number) => {
      mesh.position.set(...toScene(x, y, z));
    };

    ground.scale.set(GROUND, GROUND, 1);
    ground.rotation.x = -Math.PI / 2;
    lavaPatch.scale.set(LAVA.side, LAVA.side, 1);
    lavaPatch.rotation.x = -Math.PI / 2;
    place(lavaPatch, LAVA.x, LAVA.y, 0.02);
    smokeQuad.scale.set(SMOKE.side, SMOKE.side, 1);
    place(smokeQuad, SMOKE.x, SMOKE.y, SMOKE.z);
    place(box, -3, 4, 1);
    place(column, -12, 5, 2.5);
    place(sphere, 2, -2, 1.1);
    place(item, ITEM.x, ITEM.y, 0.25);
    ground.name = 'lights: ground';
    lavaPatch.name = 'lights: lava';
    smokeQuad.name = 'lights: smoke';

    const meshes = [ground, box, column, sphere, item, lavaPatch, smokeQuad];

    scene.add(...meshes);
    for (const mesh of [ground, box, column, sphere, item]) {
      stack.lighting.register(mesh, { cast: mesh !== ground, receive: true });
    }

    // The lava's static emitters: a grid over the patch, colour from its glowing texels, radius the patch's reach.
    const glow = glowColourOf(lavaMap);
    const statics: StaticEmitter[] = [];
    const step = LAVA.side / LAVA_LIGHTS_PER_SIDE;

    for (let i = 0; i < LAVA_LIGHTS_PER_SIDE; i += 1) {
      for (let j = 0; j < LAVA_LIGHTS_PER_SIDE; j += 1) {
        const x = LAVA.x - LAVA.side / 2 + step * (i + 0.5);
        const y = LAVA.y - LAVA.side / 2 + step * (j + 0.5);

        statics.push({
          colour: glow,
          cutoff: LAVA.side,
          intensity: 1,
          position: toScene(x, y, 1),
          source: 'liquid:Lava:~/data/textures/lavapool'
        });
      }
    }

    lights.setStatics(statics);

    const explosion = lightOf('explosion-light:BotG1Explosion');
    const projectile = lightOf('projectile-light:SingleCannonProjectile');
    const itemLight = itemLightOf('HealthPack');
    const probeAt = toScene(PROBE.x, PROBE.y, PROBE.height);
    const state = { explode: false, explosionPhase: 0, projectileSpeed: 0.6 };
    let seconds = 0;
    /** True while the check draws the probe light alone. */
    let probeOnly = false;

    /** The explosion light's colour and radius at `phase` of its ramp (`Explosion::registerLights`, linear). */
    const explosionAt = (phase: number) => {
      const start = rgb(explosion.startColour);
      const end = rgb(explosion.endColour);
      const r0 = Number(explosion.startRadius);
      const r1 = Number(explosion.endRadius);

      return {
        colour: [0, 1, 2].map(
          (c) => (start[c] ?? 0) + ((end[c] ?? 0) - (start[c] ?? 0)) * phase
        ) as [number, number, number],
        radius: r0 + (r1 - r0) * phase
      };
    };

    /** Submits this frame's lights (the sink is emptied by every pipeline render). */
    const submit = () => {
      if (!sink.active) return;

      const phase = state.explode
        ? ((seconds * 1000) % EXPLOSION_MS) / EXPLOSION_MS
        : state.explosionPhase;

      if (phase >= 0) {
        const { colour, radius } = explosionAt(phase);

        sink.submit(
          'explosion',
          probeAt[0],
          probeAt[1],
          probeAt[2],
          radius,
          colour[0],
          colour[1],
          colour[2],
          1
        );
      }

      if (probeOnly) return;

      const angle = seconds * state.projectileSpeed;
      const [px, py, pz] = toScene(
        ORBIT.x + Math.cos(angle) * ORBIT.radius,
        ORBIT.y + Math.sin(angle) * ORBIT.radius,
        ORBIT.height
      );
      const p = rgb(projectile.colour);

      sink.submit(
        'projectile',
        px,
        py,
        pz,
        Number(projectile.radius),
        p[0],
        p[1],
        p[2],
        1
      );

      if (itemLight !== undefined) {
        const [ix, iy, iz] = toScene(ITEM.x, ITEM.y, ITEM.height);
        // Stock `Item::registerLights`: the pulse over `lightTime` (`pool.ts` `pulsingLightIntensity`).
        const wave =
          0.5 +
          0.5 * Math.sin((Math.PI * seconds * 1000) / itemLight.lightTimeMs);

        sink.submit(
          'item',
          ix,
          iy,
          iz,
          itemLight.radius,
          ...itemLight.colour,
          0.15 + wave * 0.85
        );
      }
    };

    const unbind = levers?.bind(lightsSceneLevers, {
      explode: {
        /** Whether the explosion loops. */
        read: () => state.explode,
        /** Sets it. */
        write: (value: unknown) => {
          state.explode = value === true;
        }
      },
      explosionPhase: {
        /** The held phase. */
        read: () => state.explosionPhase,
        /** Sets it. */
        write: (value: unknown) => {
          state.explosionPhase = Number(value);
        }
      },
      projectileSpeed: {
        /** The orbit rate. */
        read: () => state.projectileSpeed,
        /** Sets it. */
        write: (value: unknown) => {
          state.projectileSpeed = Number(value);
        }
      }
    });

    disposer.add(() => {
      unbind?.();
      lights.setStatics([]);
      for (const mesh of meshes) {
        stack.lighting.unregister(mesh);
        mesh.removeFromParent();
      }

      for (const geometry of [
        planeGeometry,
        boxGeometry,
        columnGeometry,
        sphereGeometry,
        itemGeometry
      ]) {
        geometry.dispose();
      }

      for (const material of [grey, stone, lava, smoke]) material.dispose();
      lavaMap.dispose();
    });

    /** Projects a Torque point to pixels of a `width` x `height` readback (top row first). */
    const project = (
      x: number,
      y: number,
      z: number,
      width: number,
      height: number
    ) => {
      const point = new Vector3(...toScene(x, y, z)).project(camera);

      return [
        ((point.x + 1) / 2) * width,
        ((1 - point.y) / 2) * height
      ] as const;
    };

    /** Reads a frame of the current view with only the probe light, or with all of them. */
    const read = async (only: boolean, width: number, height: number) => {
      probeOnly = only;
      submit();

      const pixels = await stack.readFrame(width, height);

      probeOnly = false;

      return pixels;
    };

    return {
      /** The frame check (see the header). Null at Classic: no local light is built. */
      check: async () => {
        const params = lights.params();

        if (params === undefined) return null;

        camera.updateMatrixWorld();

        const width = CHECK_WIDTH;
        const height = Math.round(width / camera.aspect);
        const { colour, radius } = explosionAt(
          Math.max(0, state.explosionPhase)
        );
        // Ground probes on a ray from the probe light's foot: 0.5 m to 90 % of the radius.
        const distances = [0.5, 1, 1.5, 2, 3, 4, 0.9 * radius];
        const probes = distances.map((s) => ({
          s,
          x: PROBE.x + s,
          y: PROBE.y
        }));
        const peak = Math.max(...colour) * localLightTuning.gain;
        const verdict: Record<string, unknown> = { mode: params.mode };
        let pass = true;

        // (1) The light buffer against the maths, through the `localLights` view stretched to the peak irradiance.
        if (params.mode === 'buffer') {
          const stretch = peak / 0.9;

          stack.pipeline.setFrameView({ stretch, view: 'localLights' });
          // The first render after a graph change draws before the new output pipeline is ready (measured: all zero).
          await read(true, width, height);

          const pixels = await read(true, width, height);

          stack.pipeline.setFrameView({ view: 'off' });

          const rows = probes.map(({ s, x, y }) => {
            const d = Math.hypot(s, PROBE.height);
            const lambert = PROBE.height / d;
            const expected = [0, 1, 2].map(
              (c) =>
                (colour[c] ?? 0) *
                localLightTuning.gain *
                lambert *
                distanceAttenuation(d, radius, localLightTuning.decay)
            );
            const [px, py] = project(x, y, 0, width, height);
            const measured = [0, 1, 2].map(
              (c) => (byteAt(pixels, width, height, px, py, c) / 255) * stretch
            );
            const error = Math.max(
              ...expected.map((value, c) =>
                Math.abs(value - (measured[c] ?? 0))
              )
            );

            return { distance: s, error, expected, measured };
          });
          // Tolerance: two 8-bit steps of the stretched view plus 3 % of the expected value (half-float, the buffer's
          // half resolution against a 1 m texel of the falloff near the light).
          const failures = rows.filter(
            (row) =>
              row.error > (2 / 255) * stretch + 0.03 * Math.max(...row.expected)
          );

          verdict.falloff = { failures: failures.length, rows, stretch };
          pass &&= failures.length === 0;

          // (2) Pool and buffer agree on the final frame at the same probes (the check switches the path, then back).
          const buffered = await read(true, width, height);
          const switched = stack.pipeline.setLocalLights({
            maxLocal: params.maxLocal,
            mode: 'pool'
          });

          if (switched !== undefined)
            return { error: switched.message, pass: false };

          await read(true, width, height);

          const pooled = await read(true, width, height);

          stack.pipeline.setLocalLights(params);

          const agreement = probes.map(({ s, x, y }) => {
            const [px, py] = project(x, y, 0, width, height);
            const diff = Math.max(
              ...[0, 1, 2].map((c) =>
                Math.abs(
                  byteAt(buffered, width, height, px, py, c) -
                    byteAt(pooled, width, height, px, py, c)
                )
              )
            );

            return {
              buffer: byteAt(buffered, width, height, px, py, 0),
              diff,
              distance: s,
              pool: byteAt(pooled, width, height, px, py, 0)
            };
          });
          const worst = Math.max(...agreement.map((row) => row.diff));

          // Tolerance: 4 of 255 at any probe (the buffer's half resolution and half precision, through the tone curve).
          verdict.agreement = { probes: agreement, tolerance: 4, worst };
          pass &&= worst <= 4;
        }

        // (3) The emissive attachment: over the lava above the bloom floor, over the smoke and the ground below it.
        if (stack.pipeline.frameInputs.get('emissive') !== undefined) {
          const floor = Math.max(bloomParams.threshold, 0.05);
          const stretch = 4;

          // From the overview pose, where the lava, the smoke and bare ground are all in view; the pose is put back.
          const eye = camera.position.clone();
          const quaternion = camera.quaternion.clone();

          camera.position.set(...toScene(...OVERVIEW.eye));
          camera.lookAt(...toScene(...OVERVIEW.target));
          camera.updateMatrixWorld();
          stack.pipeline.setFrameView({ stretch, view: 'emissive' });
          await read(false, width, height);

          const pixels = await read(false, width, height);

          stack.pipeline.setFrameView({ view: 'off' });

          /** The emission's luminance at a Torque point of the check frame. */
          const luminance = (x: number, y: number, z: number) => {
            const [px, py] = project(x, y, z, width, height);
            const value = [0, 1, 2].map(
              (c) => (byteAt(pixels, width, height, px, py, c) / 255) * stretch
            );

            return (
              0.2126 * (value[0] ?? 0) +
              0.7152 * (value[1] ?? 0) +
              0.0722 * (value[2] ?? 0)
            );
          };
          // Five points inside the patch (its centre and four inner corners), the smoke's centre, and bare ground.
          const lavaPoints = [
            [0, 0],
            [-0.3, -0.3],
            [0.3, -0.3],
            [-0.3, 0.3],
            [0.3, 0.3]
          ].map(([u = 0, v = 0]) =>
            luminance(LAVA.x + u * LAVA.side, LAVA.y + v * LAVA.side, 0.02)
          );
          const lavaMean =
            lavaPoints.reduce((sum, value) => sum + value, 0) /
            lavaPoints.length;
          const smokeValue = luminance(SMOKE.x, SMOKE.y, SMOKE.z);
          const groundValue = luminance(-4, -6, 0);
          const ok =
            lavaMean > floor && smokeValue < floor && groundValue < floor;

          verdict.emissive = {
            floor,
            ground: groundValue,
            lava: lavaPoints,
            lavaMean,
            ok,
            smoke: smokeValue
          };
          pass &&= ok;
          camera.position.copy(eye);
          camera.quaternion.copy(quaternion);
          camera.updateMatrixWorld();
        }

        return {
          ...verdict,
          glowDiagnostics,
          lavaGlow: glow,
          lights: lights.describe() ?? null,
          pass
        };
      },
      /** The feature read-outs: the built lights and the emitters. */
      describe: () => ({
        lavaGlow: glow,
        lights: lights.describe() ?? null,
        statics: statics.length
      }),
      poses: {
        lava: {
          eye: [LAVA.x - 2, LAVA.y - 12, 6],
          target: [LAVA.x + 1, LAVA.y, 0.5]
        },
        overview: OVERVIEW,
        probe: {
          eye: [PROBE.x, PROBE.y - 9, 7],
          target: [PROBE.x + 2, PROBE.y, 0]
        }
      },
      /** Submits the frame's lights at the scene clock. */
      update: (next: number) => {
        seconds = next;
        submit();
      }
    };
  },
  description:
    'a night-lit ground with shapes, a held explosion light, a circling projectile light, a pulsing item light and a self-lit lava patch with its static emitters (the local lights and emissives phase, T-463)'
};
