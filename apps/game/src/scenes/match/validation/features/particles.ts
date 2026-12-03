// The `particles` feature scene (T-465): the Particle quality, Texture filtering and View distance phase. A long
// checkered ground (a mipmapped canvas texture, so anisotropy shows at grazing angles toward the horizon), a wall, a
// smoke column (inverse-alpha) and a fire (additive) that both cut into the ground and the wall (the soft-particle
// check), drawn by the real particle layer (`particle-layer.ts`) over records this scene writes each frame instead of
// the Rust emitters, and, on a map with `Precipitation` (`&map=iceland`), the map's precipitation through the same host the
// match uses. The `particles` levers sweep the look; `particles.strikeNow` starts a flash. Torque axes in the poses: the
// ground is z = 0 around the origin.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import { PARTICLE_RECORD_FLOATS } from '@botzin/movie/movie-wasm';
import {
  BoxGeometry,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace
} from 'three/webgpu';

import type { Precipitation } from '../../world/precipitation.ts';
import type { FeatureDefinition } from './registry.ts';

import { gameFileUrl } from '../../../../engine/assets/game-files.ts';
import {
  createParticleLayer,
  type LayerRule,
  whiteTexture
} from '../../../../render-kit/effects/particle-layer.ts';
import { modernRainRule } from '../../../../render-kit/stack/features/particles/particle-params.ts';
import { RealtimeLambertModel } from '../../../../render-kit/stack/realtime-lambert.ts';
import { createPrecipitation } from '../../world/precipitation.ts';

/** Particles per layer. */
const PARTICLES = 240;

/** A Lambert material lit by the real-time Lambert model (the game materials' model under real-time lighting). */
class LambertMaterial extends MeshLambertNodeMaterial {
  /** The port's real-time model instead of three's physical one. */
  override setupLightingModel() {
    return new RealtimeLambertModel();
  }
}

/** A soft round puff, white with a radial alpha (a data texture: the layers draw it as the KTX particle maps). */
const puffTexture = () => {
  const size = 64;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y += 1)
    for (let x = 0; x < size; x += 1) {
      const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const at = (y * size + x) * 4;

      data[at] = 255;
      data[at + 1] = 255;
      data[at + 2] = 255;
      data[at + 3] = Math.round(255 * Math.max(0, 1 - r) ** 1.5);
    }

  const map = new DataTexture(data, size, size, RGBAFormat);

  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.needsUpdate = true;

  return map;
};

/** A checker board, mipmapped, repeated over the ground (the texture filtering check). */
const checkerTexture = () => {
  const size = 256;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y += 1)
    for (let x = 0; x < size; x += 1) {
      const light = (Math.floor(x / 32) + Math.floor(y / 32)) % 2 === 0;
      const at = (y * size + x) * 4;

      data[at] = light ? 216 : 74;
      data[at + 1] = light ? 210 : 80;
      data[at + 2] = light ? 192 : 88;
      data[at + 3] = 255;
    }

  const map = new DataTexture(data, size, size, RGBAFormat);

  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.repeat.set(60, 300);
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.colorSpace = SRGBColorSpace;
  map.needsUpdate = true;

  return map;
};

/**
 * A layer rule over records this scene writes (centre in Torque axes, size, tint, spin): `count` particles cycling up a
 * column at `origin` with `period` seconds of life, growing from `size0` to `size1`.
 */
const columnRule = (
  origin: readonly [number, number, number],
  tint: readonly [number, number, number, number],
  sizes: readonly [number, number],
  rise: number,
  period: number
) => {
  const records = new Float32Array(PARTICLES * PARTICLE_RECORD_FLOATS);
  let seconds = 0;
  /** Writes every record at the clock. */
  const write = () => {
    for (let index = 0; index < PARTICLES; index += 1) {
      const age = (seconds / period + index / PARTICLES) % 1;
      const angle = index * 2.399;
      const spread = 0.3 + age * 1.6;
      const at = index * PARTICLE_RECORD_FLOATS;

      records[at] = origin[0] + Math.cos(angle) * spread * ((index % 7) / 7);
      records[at + 1] =
        origin[1] + Math.sin(angle) * spread * ((index % 5) / 5);
      records[at + 2] = origin[2] + age * rise;
      records[at + 3] = sizes[0] + (sizes[1] - sizes[0]) * age;
      records[at + 4] = tint[0];
      records[at + 5] = tint[1];
      records[at + 6] = tint[2];
      records[at + 7] = tint[3] * Math.sin(age * Math.PI);
      records[at + 8] = angle + age;
    }
  };
  const rule: LayerRule = {
    /** Nothing: the scene writes the records itself. */
    advance: () => undefined,
    /** Nothing: the scene writes the records itself. */
    burst: () => undefined,
    /** Frees what this part created. */
    dispose: () => undefined,
    /** Nothing: the scene writes the records itself. */
    emit: () => undefined,
    /** The records (no oriented layer here). */
    orientedRecords: () => records,
    /** The records the scene wrote last. */
    records: () => records,
    /** Copies the records into the layer's buffer; every particle is live. */
    recordsInto: (target) => {
      target.set(records.subarray(0, target.length));

      return PARTICLES;
    },
    /** Nothing to forget: the records follow the clock. */
    reset: () => undefined,
    /** Nothing to restart: the records follow the clock. */
    restart: () => undefined,
    /** Nothing: the columns ignore the wind. */
    wind: () => undefined
  };

  return {
    rule,
    /** Moves the clock and rewrites the records. */
    step: (now: number) => {
      seconds = now;
      write();
    }
  };
};

/** The particles scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the ground, the wall, the two layers and the map's rain; released with the scene. */
  build: async ({
    camera,
    disposer,
    environment,
    renderer,
    scene,
    stack,
    textures
  }) => {
    const checker = checkerTexture();
    // Unlit, so the checker reads the same at every lighting model (the filtering check compares its far rows).
    const groundMaterial = new MeshBasicNodeMaterial({ map: checker });
    const wallMaterial = new LambertMaterial({ color: 0x8a7a6a });
    const groundGeometry = new PlaneGeometry(400, 2000);
    const wallGeometry = new BoxGeometry(14, 6, 1);
    const ground = new Mesh(groundGeometry, groundMaterial);
    const wall = new Mesh(wallGeometry, wallMaterial);

    ground.name = 'particles: ground';
    wall.name = 'particles: wall';
    ground.rotation.x = -Math.PI / 2;
    // Torque (0, 22, 0) is scene (0, 0, -22); the wall stands behind the emitters.
    wall.position.set(0, 3, -24);
    scene.add(ground, wall);
    stack.lighting.register(ground, { cast: false, receive: true });
    stack.lighting.register(wall, { cast: true, receive: true });
    stack.lighting.trackModelMaterial(wallMaterial);

    const puff = puffTexture();
    const white = whiteTexture();
    const smoke = columnRule(
      [-3, 22, -0.6],
      [0.55, 0.55, 0.55, 0.85],
      [1.2, 4.5],
      9,
      5
    );
    const fire = columnRule(
      [3, 22, -0.4],
      [1, 0.55, 0.15, 1],
      [0.8, 2.4],
      4,
      1.4
    );
    const layers = [
      createParticleLayer({
        capacity: PARTICLES,
        map: puff,
        name: 'feature smoke',
        oriented: false,
        renderOrder: 10,
        rule: smoke.rule,
        slots: 1,
        useInverseAlpha: true
      }),
      createParticleLayer({
        capacity: PARTICLES,
        // A fire emits: it reaches bloom through the emissive output (T-463).
        emission: 'fire',
        map: puff,
        name: 'feature fire',
        oriented: false,
        renderOrder: 11,
        rule: fire.rule,
        slots: 1,
        useInverseAlpha: false
      })
    ];

    for (const layer of layers) scene.add(layer.mesh);

    // The map's precipitation through the same flake or rain host used by the match.
    const [rainDesc] = environment.precipitation;
    const dropTexture =
      rainDesc === undefined
        ? undefined
        : await textures
            .loadTexture(
              gameFileUrl(
                `environment/${rainDesc.rule.dropTexture.split('/').pop() ?? ''}.webp`
              )
            )
            .catch(() => undefined);
    const classicRain: Precipitation[] = [];
    const modernRain: Precipitation[] = [];
    let drawnRain: readonly Precipitation[] = classicRain;
    /** Frees the Modern streaks. */
    const dropModern = () => {
      for (const drops of modernRain) {
        drops.mesh.removeFromParent();
        drops.dispose();
      }

      modernRain.length = 0;
    };

    if (rainDesc !== undefined && dropTexture !== undefined) {
      const drops = createPrecipitation(rainDesc.rule, dropTexture);

      classicRain.push(drops);
      scene.add(drops.mesh);
      if (rainDesc.rule.snow)
        disposer.add(stack.pipeline.particles.attachSnow(drops.setSnowLook));
      else
        disposer.add(
          stack.pipeline.particles.attachRain({
            fallSpeed: (rainDesc.rule.maxSpeed * 1000) / 32,
            /** Draws the map's rain in the mode Particle quality asks for. */
            setMode: (mode) => {
              dropModern();
              for (const own of classicRain)
                own.mesh.visible = mode.kind === 'classic';
              if (mode.kind === 'streaks') {
                const modern = createPrecipitation(
                  modernRainRule(rainDesc.rule, mode.drops),
                  dropTexture,
                  undefined,
                  mode
                );

                modernRain.push(modern);
                scene.add(modern.mesh);
              }

              drawnRain = mode.kind === 'classic' ? classicRain : modernRain;

              return undefined;
            }
          })
        );
    }

    const noWind = [0, 0, 0] as const;

    disposer.add(() => {
      dropModern();
      for (const drops of classicRain) {
        drops.mesh.removeFromParent();
        drops.dispose();
      }

      for (const layer of layers) {
        layer.mesh.removeFromParent();
        layer.dispose();
      }

      for (const mesh of [ground, wall]) {
        stack.lighting.unregister(mesh);
        mesh.removeFromParent();
      }

      groundGeometry.dispose();
      wallGeometry.dispose();
      groundMaterial.dispose();
      wallMaterial.dispose();
      checker.dispose();
      puff.dispose();
      white.dispose();
    });

    return {
      /** The feature read-outs: what the Modern path built and the textures it filtered. */
      describe: () => ({
        layers: layers.map((layer) => layer.count()),
        rain: rainDesc === undefined ? null : rainDesc.rule.name,
        rainDrawn: drawnRain.length,
        render: stack.pipeline.describe()
      }),
      poses: {
        // The emitters against the wall from 14 m, low: the soft cut into the ground and the wall, the lit smoke.
        emitters: { eye: [0, 6, 2.2], target: [0, 22, 2.5] },
        // Along the ground to the horizon: the anisotropic filtering check and the view distance.
        horizon: { eye: [0, -40, 1.6], target: [0, 400, 0] },
        // Into the rain toward the wall, mid-height: streaks, splashes on the ground, the composite.
        rain: { eye: [0, 0, 3], target: [0, 30, 1] }
      },
      /** Rewrites the layers' records and advances the drawn rain. */
      update: (seconds) => {
        smoke.step(seconds);
        fire.step(seconds);
        for (const layer of layers) layer.upload();
        for (const drops of drawnRain)
          drops.update(renderer, seconds, camera, noWind, 90);
      }
    };
  },
  description:
    "a checkered ground, a wall, a smoke column and a fire cutting into them, and the map's precipitation: Particle quality, texture filtering and view distance (T-465)"
};
