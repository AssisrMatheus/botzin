import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { loadMovieWasm } from '@botzin/movie/movie-wasm';
// Match projectile trails, explosions, debris, water splashes and camera shake, wired together (T-150). The rules are in
// `explosion-director.ts`, `debris.ts`, `splash.ts` and `camera-shake.ts`; the particles are the Rust emitters of
// `packages/movie` drawn by `particle-layer.ts` (T-126's storage-buffer approach); this file owns the pools, the shapes and
// the lights, and turns the simulation's reports into calls. Nothing here is a game rule (INV-STRUCTURE-005): it reads the
// snapshot's projectile poses and `explosion` events and draws.
//
// What drives what, as the client does (stock `projectile.cc`, `explosion.cc`, `debris.cc`; read for how each field is
// used, no code copied):
// - every simulation tick a projectile's trail emitter emits from the previous tick's position to this one
//   (`Projectile::processTick` -> `emitParticles`, `projectile.cc:861`), the water emitter instead while the segment is in
//   water, and a segment that crosses the water surface makes a splash at the crossing (`:561-630`);
// - an `explosion` event is `Projectile::explode(p, n)` on the client (`:643`): the water explosion datablock when the
//   point is in the water, else the dry one, at `p` with axis `n`;
// - every frame the explosions, debris, splash rings and particles advance by the frame's whole milliseconds.
//
// Pools (port-only rules, each a fixed size so a frame allocates nothing): one particle layer per emitter datablock, each
// a set of Rust emitter slots; 64 explosions, 16 debris, 2 splashes, 8 shakes, 4 projectile shapes, 4 shockwave shapes, one
// light per kind. `reset` returns every pool to its baseline (a match restart); `dispose` frees every GPU resource.
import { attribute, texture, vec4 } from 'three/tsl';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  type Camera,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  NormalBlending,
  type Object3D,
  PointLight,
  RepeatWrapping,
  Texture,
  Vector3
} from 'three/webgpu';

import type { WorldTextures } from '../../engine/textures/world-textures.ts';
import type {
  DebrisHooks,
  Visible as VisibleBody
} from '../../render-kit/effects/debris.ts';
import type { ParticleLayer } from '../../render-kit/effects/particle-layer.ts';
import type { SceneLighting } from '../../render-kit/stack/scene-lighting.ts';
import type { RayCast } from './camera-rig.ts';
import type {
  DebrisBlock,
  ProjectileBlock,
  SplashBlock
} from './data/datablocks.ts';
import type {
  Vector,
  Visible as VisibleExplosion
} from './explosion-director.ts';

import { fetchDevBytes } from '../../engine/assets/dev-assets.ts';
import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { createDisposer } from '../../engine/disposer.ts';
import { type BlowUp, BOT_BLOW_UPS } from '../../render-kit/effects/blow-up.ts';
import { createCameraShake } from '../../render-kit/effects/camera-shake.ts';
import { createDebris } from '../../render-kit/effects/debris.ts';
import { createEffectClips } from '../../render-kit/effects/effect-clips.ts';
import {
  clipOpacity,
  loadEffectShape,
  setTorqueBasis
} from '../../render-kit/effects/effect-shapes.ts';
import { hypotInto } from '../../render-kit/effects/hypot.ts';
import {
  createParticleLayer,
  encodedAdditive,
  whiteTexture
} from '../../render-kit/effects/particle-layer.ts';
import { createRandom } from '../../render-kit/effects/random.ts';
import {
  createDebrisPlacement,
  createShapeDebris
} from '../../render-kit/effects/shape-debris.ts';
import {
  createSplashes,
  MAX_POINTS,
  MAX_RINGS,
  MAX_SPLASHES
} from '../../render-kit/effects/splash.ts';
import {
  createWaterVolume,
  type WaterPlacement
} from '../../render-kit/effects/water-volume.ts';
import {
  explosionLightOf,
  particleEmissionOf
} from '../../render-kit/stack/features/emissive/emissive-decisions.ts';
import { liquidKindOf } from '../../render-kit/stack/features/liquids/liquid-params.ts';
import { particleTuning } from '../../render-kit/stack/features/particles/particle-params.ts';
import { playerSprayShape } from '../../render-kit/stack/features/particles/player-spray.ts';
import { WORLD_1_WATER } from '../../render-kit/world/world-environment.ts';
import { cameraTaste } from '../../renderer/camera-taste.ts';
import {
  DEBRIS,
  DEBRIS_SHAPE_DIRS,
  EMITTERS,
  EXPLOSIONS,
  PROJECTILES,
  SPLASHES
} from './data/datablocks.ts';
import { effectsParams } from './data/effects-params.ts';
import { WEAPON_DEBRIS } from './data/weapon-effect-blocks.ts';
import {
  MATCH_EMITTERS,
  MATCH_EXPLOSIONS,
  MATCH_PARTICLES,
  weaponEffectInventory
} from './data/weapon-effect-inventory.ts';
import { namedBlock, WEAPON_PROJECTILES } from './data/weapon-presentation.ts';
import { createEffectStarts } from './effect-starts.ts';
import {
  createCannonTriggers,
  type EffectTriggerQueue,
  type TriggerView
} from './effect-triggers.ts';
import {
  createExplosionDirector,
  explosionScale,
  orientFromDirection
} from './explosion-director.ts';
import { createExplosionFlashes } from './explosion-flashes.ts';
import {
  clientLifetime,
  localClientParticle
} from './local-client-particle.ts';
import { createPlayerWater, PLAYER_WATER } from './player-water.ts';

/** The weapon these effects are for; the owner scoped T-150 to SingleCannon. */
export const EFFECT_WEAPON = 'SingleCannon';

export { clientLifetime } from './local-client-particle.ts';

/** `TickMs`: a simulation tick, in ms and in seconds. */

/**
 * Slots and particle capacity of each emitter datablock's layer (port-only pool rules). A slot is one live emitter, a
 * shot's explosion using one per emitter of the main explosion and of each sub-explosion; the capacity is shared by the
 * slots, so each holds `cap / slots`, which exceeds what one emitter makes (`lifetimeMS / ejectionPeriodMS`, or a burst).
 */
export const LAYER_POOLS = {
  // A bot's water emitters (T-184): one slot per bot for the three the bot keeps, four for the splash's own.
  PlayerBubbleEmitter: { cap: 8192, slots: 8 },
  PlayerFoamDropletsEmitter: { cap: 4096, slots: 8 },
  PlayerFoamEmitter: { cap: 2048, slots: 8 },
  PlayerSplashEmitter: { cap: 1024, slots: 4 },
  PlayerSplashMistEmitter: { cap: 1024, slots: 4 },
  WeaponBoltBubbleEmitter1: { cap: 2048, slots: 4 },
  WeaponBoltEmitter5: { cap: 6144, slots: 4 },
  WeaponDebrisSparkEmitter1: { cap: 2048, slots: 16 },
  WeaponDebrisTrailEmitter1: { cap: 4096, slots: 48 },
  WeaponDebrisTrailEmitter2: { cap: 2048, slots: 16 },
  WeaponExplosionBubbleEmitter1: { cap: 8192, slots: 16 },
  WeaponExplosionFireEmitter2: { cap: 1024, slots: 8 },
  WeaponExplosionFireEmitter4: { cap: 1024, slots: 4 },
  WeaponExplosionSmokeEmitter1: { cap: 4096, slots: 12 },
  WeaponExplosionSmokeEmitter3: { cap: 4096, slots: 12 },
  WeaponExplosionSmokeEmitter5: { cap: 2048, slots: 4 },
  WeaponExplosionSmokeEmitter8: { cap: 4096, slots: 12 },
  WeaponExplosionSparkEmitter1: { cap: 2048, slots: 12 },
  WeaponExplosionSparkEmitter2: { cap: 2048, slots: 12 },
  WeaponExplosionWaterSparkEmitter1: { cap: 2048, slots: 12 },
  WeaponSplashEmitter1: { cap: 1024, slots: 4 },
  WeaponSplashMistEmitter1: { cap: 1024, slots: 4 }
} as const satisfies Record<
  keyof typeof EMITTERS,
  { cap: number; slots: number }
>;

/** The pool sizes of the other objects. */
export const POOLS = {
  /** `WeaponExplosionDebris4` of a destroyed bot or booby trap: 20 +- 2 pieces an explosion, two explosions at once. */
  botDebris: 48,
  debris: 16,
  explosions: 64,
  projectiles: 4,
  shockwaves: 4,
  spheres: 2
} as const;

/** The explosion's `Debris` field names this datablock (`player.cs:565`, `item.cs:152`). */
const BOT_DEBRIS_NAME = 'WeaponExplosionDebris4';
const DEBRIS_BLOCK: DebrisBlock['data'] = DEBRIS.WeaponExplosionDebris2.data;
const BOT_DEBRIS_BLOCK: DebrisBlock['data'] =
  DEBRIS.WeaponExplosionDebris4.data;
const PROJECTILE: ProjectileBlock['data'] =
  PROJECTILES.SingleCannonProjectile.data;
const SPLASH: SplashBlock['data'] = SPLASHES.WeaponSplash1.data;
/** `Splash = PlayerSplash` of a bot (`player.cs:637`). */
const PLAYER_SPLASH: SplashBlock['data'] = SPLASHES.PlayerSplash.data;

/** The continuous player emitters and the emitters started by the player's splash datablock. */
const PLAYER_WATER_EMITTERS: ReadonlySet<string> = new Set([
  ...PLAYER_WATER.splashEmitters,
  ...PLAYER_SPLASH.emitters
]);

/** The `activate` thread of a projectile shape ends at its duration, then `maintain` loops (`Projectile::advanceTime`). */
const ACTIVATE = 'activate';
const MAINTAIN = 'maintain';

/** The movie module as the effects use it. */
type MovieWasm = Exclude<Awaited<ReturnType<typeof loadMovieWasm>>, Error>;

/**
 * The game-file URL of a particle texture by datablock name; the renderer's texture loader picks the pack's KTX2 choice
 * and the quality tier (`world-textures.ts`).
 */
const particleTextureUrl = (name: string) =>
  name.startsWith('fx/') || name.startsWith('shapes/')
    ? gameFileUrl(`weapon-fx/${name}.png`)
    : gameFileUrl(`particles/${name}.webp`);

type MatchWater = WaterPlacement & {
  readonly liquidType?: string;
  readonly surfaceTexture?: string;
};

/** Loads the effects: the Rust emitters, the textures and the three shapes; the failure is a value. */
export const loadSingleCannonEffects = async ({
  additive,
  botExplosions = BOT_BLOW_UPS,
  castRay,
  footTriggers,
  heights = {},
  lighting,
  modernParticles = () => false,
  textures,
  volleySize = 1,
  wasm,
  water: waterBlock = WORLD_1_WATER,
  weapons = Object.keys(WEAPON_PROJECTILES)
}: {
  /**
   * The exact additive accumulation (ADR 0022): the camera layer the additive particle layers draw on while it is on,
   * and the switch of the pipeline's composite. Without it the layers draw in the scene pass (ADR 0021's encoded sum).
   */
  readonly additive?: {
    readonly layer: number;
    /** Tells the pass whether any additive particle is alive this frame (it is skipped while none is). */
    readonly setActive: (alive: boolean) => void;
    readonly setEnabled: (enabled: boolean) => void;
  };
  readonly botExplosions?: Readonly<Record<string, BlowUp>>;
  readonly castRay: RayCast;
  readonly footTriggers?: Parameters<
    typeof createPlayerWater
  >[0]['footTriggers'];
  readonly heights?: Readonly<Record<string, number>>;
  readonly lighting: SceneLighting;
  readonly modernParticles?: () => boolean;
  readonly textures: WorldTextures;
  readonly volleySize?: number;
  readonly wasm: MovieWasm;
  /** The map's `WaterBlock` placements (`map-environment.ts`, none on some maps); world_1's `River` by default. */
  readonly water?: MatchWater | readonly MatchWater[];
  readonly weapons?: readonly string[];
}) => {
  const inputs = createDisposer();
  /** Releases completed and late arrivals when any sibling request fails. */
  const own = async <T extends { dispose(): void }>(pending: Promise<T>) => {
    try {
      const resource = await pending;
      inputs.add(() => {
        resource.dispose();
      });
      return resource;
    } catch (error) {
      inputs.dispose();
      throw error;
    }
  };
  /** Holds a shape template for the effect set's lifetime. */
  const loadShape = (options: Parameters<typeof loadEffectShape>[0]) =>
    own(loadEffectShape(options));
  const inventory = weaponEffectInventory(weapons);
  const names = (
    Object.keys(MATCH_EMITTERS) as (keyof typeof MATCH_EMITTERS)[]
  ).filter((name) => inventory.emitters.has(name));
  const textureNames = [
    ...new Set([
      ...names.flatMap((name) => {
        const particle = MATCH_PARTICLES[MATCH_EMITTERS[name].particles];
        return particle.texture === null ? [] : [particle.texture];
      }),
      SPLASH.texture
    ])
  ];
  const [
    textureList,
    projectileShape,
    shockwaveShape,
    debrisShape,
    sphereShape,
    botDebrisShape,
    mixShape,
    extraDebrisShapes
  ] = await Promise.all([
    Promise.all(
      textureNames.map(
        async (name) =>
          [
            name,
            // The particles compose in the encoded domain (`particle-layer.ts`), as the webp they replaced did.
            await own(
              textures.loadTexture(particleTextureUrl(name), {
                colorSpace: NoColorSpace
              })
            )
          ] as const
      )
    ),
    loadShape({
      lighting,
      lit: false,
      textures,
      url: gameFileUrl(
        `weapons/singlecannon/${PROJECTILE.shape.replace('.dts', '.ktx2.glb')}`
      )
    }),
    loadShape({
      lighting,
      lit: false,
      textures,
      url: gameFileUrl(
        `particles/${EXPLOSIONS.SingleCannonExplosion.data.explosionShape.replace('.dts', '.ktx2.glb')}`
      )
    }),
    loadShape({
      lighting,
      lit: true,
      textures,
      url: gameFileUrl(
        `weapons/${DEBRIS_SHAPE_DIRS.WeaponExplosionDebris2}/${DEBRIS_BLOCK.shapeFile.replace('.dts', '.ktx2.glb')}`
      )
    }),
    // `sphere.dts`, the booby trap's explosion shape (`item.cs:122`): the converted pack has the WebP-textured GLB only.
    loadShape({
      lighting,
      lit: false,
      textures,
      url: gameFileUrl(
        `particles/${EXPLOSIONS.BoobyTrapExplosion.data.explosionShape.replace('.dts', '.glb')}`
      )
    }),
    // `WeaponExplosionDebris4`'s shape, the pieces of a destroyed bot or booby trap (`fxdata.cs:911`).
    loadShape({
      lighting,
      lit: true,
      textures,
      url: gameFileUrl(
        `weapons/${DEBRIS_SHAPE_DIRS.WeaponExplosionDebris4}/${BOT_DEBRIS_BLOCK.shapeFile.replace('.dts', '.ktx2.glb')}`
      )
    }),
    inventory.shapes.has('shockwave_mix.dts')
      ? loadShape({
          lighting,
          lit: false,
          textures,
          url: gameFileUrl('particles/shockwave_mix.glb')
        })
      : undefined,
    Promise.all(
      Object.entries(WEAPON_DEBRIS)
        .filter(([name]) => inventory.bodies.has(name))
        .map(async ([name, block]) => ({
          block: block.data,
          name,
          shape: await loadShape({
            lighting,
            lit: true,
            textures,
            url: gameFileUrl(
              `weapon-fx/${block.data.shapeFile.replace('.dts', '.glb')}`
            )
          })
        }))
    )
  ]);
  const particleTextures = new Map<string, Texture>(textureList);
  /** A loaded particle texture by name. */
  const textureOf = (name: string) => {
    const found = particleTextures.get(name);

    if (found === undefined) {
      throw new Error(`particle texture ${name} was not loaded`);
    }

    return found;
  };
  const partTemplates = new Map<
    string,
    Awaited<ReturnType<typeof loadEffectShape>>
  >();
  for (const entry of Object.values(botExplosions)) {
    if (entry.debrisUrl && !partTemplates.has(entry.debrisUrl)) {
      partTemplates.set(
        entry.debrisUrl,
        await loadShape({
          lighting,
          lit: true,
          textures,
          url: entry.debrisUrl
        })
      );
    }
  }
  const white = whiteTexture();
  const group = new Group();
  const layers = new Map<string, ParticleLayer>();
  /** The additive layers' meshes, which move to the exact accumulation's camera layer while it is on (ADR 0022). */
  const additiveMeshes: Mesh[] = [];
  /** Whether the additive layers draw in the exact accumulation's scene. */
  let exactOn = false;
  let sprayOn = false;
  const sprayMeshes: ParticleLayer['mesh'][] = [];

  /** Moves the additive layers to the exact accumulation's layer or back to the scene pass's, and switches the composite. */
  const applyExact = (on: boolean) => {
    const spray = plainWater && modernParticles();
    if ((on && additive !== undefined) === exactOn && spray === sprayOn) {
      return;
    }
    exactOn = on && additive !== undefined;
    sprayOn = spray;
    for (const mesh of additiveMeshes) {
      mesh.layers.set(on ? (additive?.layer ?? 0) : 0);
    }
    // Water droplets need a coloured body and full-resolution coverage. The exact pass sums encoded light at half size.
    for (const mesh of sprayMeshes) {
      mesh.layers.set(spray || !on ? 0 : (additive?.layer ?? 0));
      mesh.material.blending = spray ? NormalBlending : AdditiveBlending;
      mesh.material.forceSinglePass = spray;
    }
    additive?.setEnabled(on);
  };

  group.name = 'singleCannonEffects';

  const placements: readonly MatchWater[] =
    'position' in waterBlock ? [waterBlock] : waterBlock;
  // A layer shares one material across the mission. Preserve its original look on hazard or mixed maps.
  const plainWater =
    placements.length > 0 &&
    placements.every(
      (block) =>
        liquidKindOf(block.liquidType ?? '', block.surfaceTexture) === 'water'
    );
  for (const [order, name] of names.entries()) {
    const emitter = MATCH_EMITTERS[name];
    const particle = MATCH_PARTICLES[emitter.particles];
    // The five player-water blocks as the original's local client holds them (`local-client-particle.ts`); other effects stay authored.
    const particleData = PLAYER_WATER_EMITTERS.has(name)
      ? localClientParticle(particle.data)
      : particle.data;
    const period = Math.max(
      1,
      emitter.data.ejectionPeriodMs - emitter.data.periodVarianceMs
    );
    const particleLife =
      particleData.lifetimeMs + particleData.lifetimeVarianceMs;
    const emissionLife =
      emitter.data.lifetimeMs + emitter.data.lifetimeVarianceMs;
    const lifetime =
      emissionLife > 0 ? Math.min(emissionLife, particleLife) : particleLife;
    const slotCapacity = Math.max(256, Math.ceil(lifetime / period) + 1);
    const basePool = namedBlock(LAYER_POOLS, name) ?? {
      cap: 24 * slotCapacity,
      slots: 24
    };
    const slots = inventory.trails.has(name)
      ? Math.max(basePool.slots, volleySize)
      : basePool.slots;
    const pool = {
      cap: Math.ceil(basePool.cap / basePool.slots) * slots,
      slots
    };
    const rule = wasm.createParticles({
      cap: pool.cap,
      emitter: {
        ...emitter.data,
        lifetimeMs: clientLifetime(emitter.data.lifetimeMs),
        particle: {
          ...particleData,
          lifetimeMs: clientLifetime(particleData.lifetimeMs),
          lifetimeVarianceMs: clientLifetime(particleData.lifetimeVarianceMs)
        }
      },
      slots: pool.slots
    });

    if (rule instanceof Error) {
      return rule;
    }

    // Off by default (T-517): the contact layers keep the original's particle look at every level. Read at match load.
    const spray =
      plainWater && particleTuning.playerSpray
        ? playerSprayShape(name)
        : undefined;
    const layer = createParticleLayer({
      capacity: pool.cap,
      emission: particleEmissionOf(emitter.particles),
      lazy: name.startsWith('Player') || !Object.hasOwn(EMITTERS, name),
      map: particle.texture === null ? white : textureOf(particle.texture),
      name,
      oriented: emitter.orientParticles,
      // spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
      overdraw: Math.sqrt(
        clientLifetime(particleData.lifetimeMs) /
          Math.max(1, emitter.data.ejectionPeriodMs)
      ),
      renderOrder: 10 + order,
      rule,
      slots: pool.slots,
      spray,
      useInverseAlpha: particle.useInverseAlpha
    });

    if (spray !== undefined) sprayMeshes.push(layer.mesh);
    layers.set(name, layer);
    group.add(layer.mesh);
    if (!particle.useInverseAlpha) {
      additiveMeshes.push(layer.mesh);
    }
  }

  /** The layers as an array made once (`layers` never changes after this), walked by index each frame (T-158). */
  const layerList = [...layers.values()];
  const random = createRandom();
  const water = createWaterVolume(waterBlock);
  const shakes = createCameraShake(random);
  const ZERO: readonly [number, number, number] = [0, 0, 0];
  /** The explosion's shake with its amplitude scaled, rewritten per shake (no object per shake). */
  const scaledShake: {
    amp: number[];
    duration: number;
    falloff: number;
    freq: readonly number[];
    radius: number;
  } = { amp: [0, 0, 0], duration: 0, falloff: 0, freq: [], radius: 0 };
  const UP: readonly [number, number, number] = [0, 0, 1];
  /** What the triggers (`effect-triggers.ts`) publish to this half: the followed bot's place, and whether a shot is in water. */
  const triggerView: TriggerView = { anyInWater: false, control: undefined };

  /** The layer of an emitter datablock. */
  const layerOf = (name: string) => layers.get(name);

  /** A fresh emitter of `name`: its slot, or -1. */
  const begin = (name: string) => {
    const layer = layerOf(name);
    layer?.wake();
    return layer?.begin() ?? -1;
  };

  const director = createExplosionDirector({
    blocks: MATCH_EXPLOSIONS,
    capacity: POOLS.explosions,
    durations: {
      'shockwave.dts': shockwaveShape.clip('ambient')?.duration ?? 0,
      ...(mixShape === undefined
        ? {}
        : { 'shockwave_mix.dts': mixShape.clip('ambient')?.duration ?? 0 }),
      'sphere.dts': sphereShape.clip('ambient')?.duration ?? 0
    },
    hooks: {
      begin,
      /** Makes the one-shot burst of the explosion's `particleEmitter`. */
      burst: (name, center, normal, radius, count) => {
        const layer = layerOf(name);

        if (layer !== undefined && effectsParams.particles) {
          layer.wake();
          const slot = layer.begin();

          layer.rule.burst(slot, center, normal, radius, ZERO, count);
        }
      },
      /** Records a launched debris. */
      debris: (name, position, velocity) => {
        if (effectsParams.debris) {
          debrisByName.get(name)?.launch(position, velocity);
        }
      },
      /** Emits at the explosion point along its normal. */
      emit: (name, slot, point, normal, ms) => {
        if (effectsParams.particles) {
          const layer = layerOf(name);
          layer?.wake();
          layer?.rule.emit(slot, point, normal, ZERO, ms);
        }
      },
      /** Starts a camera shake when the control object is in range. */
      shake: (block, position) => {
        if (triggerView.control === undefined) {
          return;
        }

        shakeSpan[0] = triggerView.control[0] - position[0];
        shakeSpan[1] = triggerView.control[1] - position[1];
        shakeSpan[2] = triggerView.control[2] - position[2];
        hypotInto(shakeSpan, lengthCell);

        const distance = lengthCell[0] ?? 0;

        for (let axis = 0; axis < scaledShake.amp.length; axis += 1) {
          // The developer lever, then the player's Camera shake (T-457; lens-effects.md).
          scaledShake.amp[axis] =
            (block.amp[axis] ?? 0) *
            effectsParams.shakeScale *
            cameraTaste.shakeScale;
        }
        scaledShake.duration = block.duration;
        scaledShake.falloff = block.falloff;
        scaledShake.freq = block.freq;
        scaledShake.radius = block.radius;
        shakes.start(scaledShake, distance);
      }
    },
    random
  });

  const splashes = createSplashes({
    block: SPLASH,
    hooks: {
      /** The locally created player Splash skips the client-ghost emitter branch at bin:0x511ad1. */
      begin: (name, point) => {
        if (!modernParticles() && PLAYER_SPLASH.emitters.includes(name)) {
          return -1;
        }
        const layer = layerOf(name);
        const slot = layer?.begin() ?? -1;
        if (sprayOn && layer !== undefined) {
          const duration =
            name === 'PlayerSplashEmitter'
              ? 14
              : name === 'PlayerSplashMistEmitter'
                ? 35
                : 0;
          if (duration > 0) {
            if (effectsParams.particles) {
              layer.wake();
              layer.rule.emit(slot, point, UP, ZERO, duration);
            }
            return -1;
          }
        }
        return slot;
      },
      /** Emits at the splash point along +z. */
      emit: (name, slot, point, ms) => {
        const layer = layerOf(name);

        layer?.wake();
        layer?.rule.emit(slot, point, UP, ZERO, ms);
      }
    }
  });

  const starts = createEffectStarts({
    begin,
    director,
    emitterNames: names,
    explosionNames: Object.keys(MATCH_EXPLOSIONS),
    playerSplash: PLAYER_SPLASH,
    splashes
  });
  /** The ray's result cells for `debrisHooks.cast`: `t`, then the normal (T-340). */
  const castCells = new Float64Array(4);
  /** What every debris system asks of the world (the same for each datablock). */
  const debrisHooks: DebrisHooks = {
    begin,
    /** The simulation's ray: the fraction and normal of the first surface. */
    cast: (from, to, found) => {
      castRay.into(from, to, castCells);

      const t = castCells[0] ?? -1;

      if (t < 0) {
        return false;
      }

      found.t = t;
      found.normal[0] = castCells[1] ?? 0;
      found.normal[1] = castCells[2] ?? 0;
      found.normal[2] = castCells[3] ?? 0;

      return true;
    },
    /** Emits from the debris' last position to this one. */
    emit: (name, slot, _from, to, axis, velocity, ms) => {
      if (effectsParams.particles) {
        const layer = layerOf(name);
        layer?.wake();
        layer?.rule.emit(slot, to, axis, velocity, ms);
      }
    },
    /** Starts the debris' own explosion. */
    explode: (name, position) => {
      starts.explodeDebris(name, position);
    }
  };
  const bodyParts = createShapeDebris(
    partTemplates,
    group,
    debrisHooks,
    random,
    director.randomDirection
  );
  const debrisKinds = [
    {
      block: DEBRIS_BLOCK,
      capacity: POOLS.debris,
      name: 'WeaponExplosionDebris2',
      shape: debrisShape
    },
    {
      block: BOT_DEBRIS_BLOCK,
      capacity: POOLS.botDebris,
      name: BOT_DEBRIS_NAME,
      shape: botDebrisShape
    },
    ...extraDebrisShapes.map((row) => ({ ...row, capacity: POOLS.botDebris }))
  ].map(({ block, capacity, name, shape }) => ({
    bodies: Array.from({ length: capacity }, () => {
      const made = shape.create({ ownMaterials: false });
      made.holder.visible = false;
      group.add(made.holder);
      return made;
    }),
    name,
    rule: createDebris({ block, capacity, hooks: debrisHooks, random })
  }));
  const debrisByName = new Map(
    debrisKinds.map((kind) => [kind.name, kind.rule])
  );

  /** A bot's water rules (T-184): its splash, foam, droplets and bubbles. */
  const playerWater = createPlayerWater({
    footTriggers,
    heights,
    hooks: {
      begin,
      /** Emits along +z (`Point3F(0, 0, 1)`) with the bot's velocity. */
      emit: (name, slot, point, velocity, ms) => {
        if (effectsParams.particles) {
          const layer = layerOf(name);

          if (ms > 0) {
            layer?.wake();
          }
          layer?.rule.emit(slot, point, UP, velocity, ms);
        }
      },
      /** `createSplash`: a `PlayerSplash` at the surface. */
      splash: (point) => {
        starts.queuePlayerSplash(point);
      }
    },
    /** Use the animated foot contacts only with the Modern surface materials. */
    steppedSpray: () => sprayOn,
    water
  });

  // The splash rings: one dynamic mesh over preallocated buffers.
  const splashPositions = new Float32Array(splashes.vertices * 3);
  const splashUvs = new Float32Array(splashes.vertices * 2);
  const splashColours = new Float32Array(splashes.vertices * 4);
  const splashGeometry = new BufferGeometry();
  const splashIndices: number[] = [];

  for (
    let segment = 0;
    segment < MAX_SPLASHES * (MAX_RINGS - 1);
    segment += 1
  ) {
    const base = segment * (MAX_POINTS + 1) * 2;

    for (let index = 0; index < MAX_POINTS; index += 1) {
      const top = base + index * 2;

      splashIndices.push(top, top + 1, top + 3, top, top + 3, top + 2);
    }
  }
  splashGeometry.setIndex(splashIndices);
  splashGeometry.setAttribute(
    'position',
    new BufferAttribute(splashPositions, 3)
  );
  splashGeometry.setAttribute('uv', new BufferAttribute(splashUvs, 2));
  splashGeometry.setAttribute(
    'splashColour',
    new BufferAttribute(splashColours, 4)
  );
  const splashMap = textureOf(SPLASH.texture);

  splashMap.wrapS = RepeatWrapping;
  splashMap.wrapT = RepeatWrapping;
  splashMap.flipY = false;
  const splashMaterial = new MeshBasicNodeMaterial();
  const splashSample = texture(splashMap);
  const splashTint = attribute('splashColour', 'vec4');

  splashMaterial.colorNode = vec4(
    splashSample.rgb.mul(splashTint.rgb),
    splashSample.a.mul(splashTint.a)
  );
  splashMaterial.transparent = true;
  splashMaterial.depthWrite = false;
  splashMaterial.blending = AdditiveBlending;
  splashMaterial.side = DoubleSide;
  splashMaterial.fog = false;
  const splashMesh = new Mesh(splashGeometry, splashMaterial);

  splashMesh.name = 'splash';
  splashMesh.frustumCulled = false;
  splashMesh.renderOrder = 30;
  group.add(splashMesh);

  // Explosion shapes: a clone per pool entry owning its materials (an opacity per instance). `shockwave.dts` is SingleCannon's;
  // `sphere.dts` is the booby trap's (T-183). An explosion takes a free entry made from its own `explosionShape`.
  const explosionShapes = [
    { count: POOLS.shockwaves, file: 'shockwave.dts', shape: shockwaveShape },
    { count: POOLS.spheres, file: 'sphere.dts', shape: sphereShape },
    ...(mixShape === undefined
      ? []
      : [
          {
            count: POOLS.shockwaves,
            file: 'shockwave_mix.dts',
            shape: mixShape
          }
        ])
  ].flatMap(({ count, file, shape }) => {
    const duration = shape.clip('ambient')?.duration ?? 1;
    const clip = shape.clip('ambient');
    const visibility =
      clip === undefined ? undefined : shape.visibilityOf(clip);

    return Array.from({ length: count }, () => {
      const made = shape.create({ ownMaterials: true });

      made.holder.visible = false;
      group.add(made.holder);

      // `LoopOnce`, clamped: the player holds the first and last key outside the clip (`createClipPlayer`, no mixer, T-328).
      const player =
        clip === undefined ? undefined : createEffectClips(made.model);
      const clipIndex = clip === undefined ? -1 : (player?.add(clip) ?? -1);

      return {
        ...made,
        clipIndex,
        duration,
        file,
        owner: -1,
        player,
        used: false,
        visibility
      };
    });
  });

  // Projectile shapes: `activate` once, then `maintain` looping.
  const activateClip = projectileShape.clip(ACTIVATE);
  const maintainClip = projectileShape.clip(MAINTAIN);
  /** The time handed to a clip player: a typed cell, so no double is boxed for the call (T-328). */
  const clipClock = new Float64Array(1);
  const projectileVisuals = Array.from({ length: POOLS.projectiles }, () => {
    const made = projectileShape.create({ ownMaterials: false });
    const player = createEffectClips(made.model);

    made.holder.visible = false;

    return {
      ...made,
      activateIndex: activateClip === undefined ? -1 : player.add(activateClip),
      busy: false,
      light: new Vector3(),
      maintainIndex: maintainClip === undefined ? -1 : player.add(maintainClip),
      player,
      seconds: 0
    };
  });
  const basisI: Vector = [0, 0, 0];
  const basisK: Vector = [0, 0, 0];
  const direction: Vector = [0, 0, 0];
  const unit: Vector = [1, 1, 1];

  // One light per kind: the projectile's and the explosion's. Their intensity is 0 while unused so the scene's light count,
  // and so its pipelines, never change.
  const projectileLight = new PointLight(0xffffff, 0, 1, 1);
  const explosionLight = new PointLight(0xffffff, 0, 1, 1);

  projectileLight.name = 'projectileLight';
  explosionLight.name = 'explosionLight';
  group.add(projectileLight, explosionLight);

  /**
   * The Rust trail block: `emitTrail` writes a projectile's segment into its cells and the module does the velocity, the axis
   * and the emits (`packages/movie/src/trail.rs`), so no 31 Hz TypeScript computes doubles (T-328).
   */
  const trail = wasm.createTrail();
  /** The result cell of `hypotInto` and the shake's offset (a returned double is boxed when the callee is not inlined, T-328). */
  const lengthCell = new Float64Array(1);
  const shakeSpan: Vector = [0, 0, 0];

  /** The triggers of the snapshot's projectiles and events (`effect-triggers.ts`): they start these kits' effects, once per tick. */
  // T-463 (owner 2026-11-20): every other weapon's impact carries its explosion datablock's light in Modern.
  const flashes = createExplosionFlashes(lighting.localLights);
  const fallbackLights = new Map(
    Object.keys(MATCH_EXPLOSIONS).map((name) => [name, explosionLightOf(name)])
  );
  const triggers = createCannonTriggers({
    begin: starts.queueBegin,
    botExplosions,
    breakShape: bodyParts.launch,
    captureDebrisTick: bodyParts.processTick,
    director,
    /** Starts another weapon's explosion light. */
    flash: (weapon, position, name) => {
      const light = fallbackLights.get(name);
      if (light?.flash)
        flashes.start(weapon, position[0], position[1], position[2], light);
    },
    layerList,
    layerOf,
    queueExplosion: starts.queueExplosion,
    queueSplash: starts.queueSplash,
    splashes,
    trail,
    view: triggerView,
    water
  });

  /**
   * The frame's whole milliseconds (`(U32)(dt * 1000)`), read from `clock.deltaMs`: a double read from a field and passed to a
   * call that is not inlined is a new heap number every frame (T-400). `snapshot` is the latest one, at this frame's alpha: the bots' water
   * rules (T-184) emit at the positions it interpolates.
   */
  const advanceFrom = (
    clock: { readonly deltaMs: number },
    snapshot?: RenderSnapshot
  ) => {
    applyExact(effectsParams.exactAdditive);
    // The exact accumulation sums the encoded colours as they are; the approximation follows its own lever.
    encodedAdditive.value = exactOn || effectsParams.encodedAdditive ? 1 : 0;
    const ms = Math.max(0, Math.trunc(clock.deltaMs));

    if (snapshot !== undefined) {
      playerWater.update(snapshot.entities, snapshot, clock.deltaMs);
    }
    if (ms === 0) {
      return;
    }
    director.advance(ms);
    flashes.frame(ms);
    bodyParts.advance(ms);
    for (let count = debrisKinds.length, index = 0; index < count; index += 1)
      debrisKinds[index]?.rule.advance(ms);
    splashes.advance(ms);
    shakes.update(ms);

    for (
      let layerAt = 0, layerCount = layerList.length;
      layerAt < layerCount;
      layerAt += 1
    ) {
      const layer = layerList[layerAt];

      if (layer === undefined) {
        continue;
      }

      if (layer.awake()) {
        layer.rule.advance(ms);
      }
    }

    for (
      let visualAt = 0, visualCount = projectileVisuals.length;
      visualAt < visualCount;
      visualAt += 1
    ) {
      const visual = projectileVisuals[visualAt];

      if (visual === undefined) {
        continue;
      }

      if (!visual.busy) {
        continue;
      }

      const dt = ms / 1000;
      const duration = activateClip?.duration ?? 0;

      if (visual.seconds + dt < duration) {
        visual.seconds += dt;
        if (visual.activateIndex >= 0) {
          clipClock[0] = visual.seconds;
          visual.player.apply(visual.activateIndex, clipClock, true);
        }
      } else if (visual.maintainIndex >= 0) {
        // `Projectile::advanceTime`: the activate thread is left once it would pass its end; `maintain` then loops.
        visual.seconds += dt;
        clipClock[0] =
          (visual.seconds - duration) % (maintainClip?.duration ?? 1);
        visual.player.apply(visual.maintainIndex, clipClock, true);
      }
    }
  };

  /** Places one explosion's shockwave (`Explosion::prepModelView`, `renderObject`). */
  const placeShockwave = (explosion: VisibleExplosion) => {
    if (!effectsParams.shapes || !explosion.hasShape) {
      return;
    }

    // The shape this explosion already owns, else the first free one of its file (a loop, not two `find` closures, T-328).
    let shape: (typeof explosionShapes)[number] | undefined;

    for (
      let shapeAt = 0, shapeCount = explosionShapes.length;
      shapeAt < shapeCount;
      shapeAt += 1
    ) {
      if (explosionShapes[shapeAt]?.owner === explosion.index) {
        shape = explosionShapes[shapeAt];
        break;
      }
    }

    if (shape === undefined) {
      for (
        let shapeAt = 0, shapeCount = explosionShapes.length;
        shapeAt < shapeCount;
        shapeAt += 1
      ) {
        const candidate = explosionShapes[shapeAt];

        if (
          candidate?.owner === -1 &&
          candidate.file === explosion.block.explosionShape
        ) {
          shape = candidate;
          break;
        }
      }
    }

    if (shape === undefined) {
      return;
    }

    shape.owner = explosion.index;
    shape.used = true;
    shape.holder.visible = true;
    explosionScale(
      explosion.block,
      explosion.currentMs,
      explosion.endingMs,
      shapeScale
    );
    orientFromDirection(explosion.normal, basisI, basisK);
    setTorqueBasis(
      shape.holder.matrix,
      basisI,
      explosion.normal,
      basisK,
      shapeScale,
      explosion.position
    );
    shape.holder.matrixWorldNeedsUpdate = true;

    const seconds = Math.min(shape.duration, explosion.animationSeconds);

    if (shape.player !== undefined) {
      clipClock[0] = seconds;
      shape.player.apply(shape.clipIndex, clipClock, false);
    }

    const opacity = clipOpacity(shape.visibility, seconds, shape.duration);

    for (
      let materialAt = 0, materialCount = shape.materials.length;
      materialAt < materialCount;
      materialAt += 1
    ) {
      const material = shape.materials[materialAt];

      if (material === undefined) {
        continue;
      }

      material.opacity = opacity;
    }
  };

  let explosionLit = false;
  const shapeScale: Vector = [1, 1, 1];

  /** The Modern local lights' sink (T-463): while active, every explosion and projectile light is submitted there. */
  const localLights = lighting.localLights;

  /**
   * Sets the explosion light from the first live explosion that has one (`Explosion::registerLights`). With the Modern
   * local lights on, every live explosion submits its light instead and the Classic light stays dark (T-463).
   */
  const lightExplosion = (explosion: VisibleExplosion) => {
    const { light } = explosion.block;

    if (
      (explosionLit && !localLights.active) ||
      !explosion.exploded ||
      (light.startRadius === 0 && light.endRadius === 0)
    ) {
      return;
    }

    // The radius and the colour go linearly from start to end over the age.
    const t = Math.min(1, explosion.currentMs / explosion.endingMs);
    const { endColor, startColor } = light;
    const { position } = explosion;

    // `toScene` and `Vector3.set`/`Color.setRGB` written out: no array, no closure, no boxed call arguments (T-328). The
    // light's colour is in the working colour space, so `setRGB`'s conversion (`ColorManagement.convert`) returns early.
    explosionLight.position.x = position[0];
    explosionLight.position.y = position[2];
    explosionLight.position.z = -position[1];
    explosionLight.distance =
      light.startRadius + (light.endRadius - light.startRadius) * t;
    explosionLight.color.r =
      (startColor[0] ?? 0) + ((endColor[0] ?? 0) - (startColor[0] ?? 0)) * t;
    explosionLight.color.g =
      (startColor[1] ?? 0) + ((endColor[1] ?? 0) - (startColor[1] ?? 0)) * t;
    explosionLight.color.b =
      (startColor[2] ?? 0) + ((endColor[2] ?? 0) - (startColor[2] ?? 0)) * t;
    explosionLight.intensity = effectsParams.lightGain;
    explosionLit = true;

    if (localLights.active) {
      // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
      localLights.submit(
        'explosion',
        explosionLight.position.x,
        explosionLight.position.y,
        explosionLight.position.z,
        explosionLight.distance,
        explosionLight.color.r,
        explosionLight.color.g,
        explosionLight.color.b,
        1
      );
      explosionLight.intensity = 0;
    }
  };

  const placeDebris = createDebrisPlacement();
  /** Places one debris body of its pool. */
  const placeBody = (
    bodies: (typeof debrisKinds)[number]['bodies'],
    body: VisibleBody
  ) => {
    const made = bodies[body.index];
    if (made) {
      made.holder.visible = effectsParams.debris;
      placeDebris(made.holder, body);
    }
  };
  const debrisVisitors = debrisKinds.map(({ bodies, rule }) => ({
    /** Places a debris instance from the matching datablock's shape pool. */
    place: (body: VisibleBody) => {
      placeBody(bodies, body);
    },
    rule
  }));
  const debrisBodies = debrisKinds.flatMap(({ bodies }) => bodies);

  // The per-frame loops walk arrays made once: a `Map` iterator or an array literal per frame is garbage (T-158).
  const splashAttributes = ['position', 'uv', 'splashColour'].map(
    (name) => splashGeometry.getAttribute(name) as BufferAttribute
  );

  /** One live explosion's shockwave and light, for `render` (a named function: no closure per frame, T-158). */
  const showExplosion = (
    explosion: Parameters<Parameters<typeof director.visit>[0]>[0]
  ) => {
    placeShockwave(explosion);
    lightExplosion(explosion);
  };

  /** Places and uploads everything for one drawn frame. */
  const render = () => {
    bodyParts.render(effectsParams.debris);
    for (
      let shapeAt = 0, shapeCount = explosionShapes.length;
      shapeAt < shapeCount;
      shapeAt += 1
    ) {
      const shape = explosionShapes[shapeAt];

      if (shape === undefined) {
        continue;
      }

      shape.used = false;
    }
    for (
      let madeAt = 0, madeCount = debrisBodies.length;
      madeAt < madeCount;
      madeAt += 1
    ) {
      const made = debrisBodies[madeAt];

      if (made === undefined) {
        continue;
      }

      made.holder.visible = false;
    }
    explosionLit = false;
    explosionLight.intensity = 0;
    director.visit(showExplosion);
    for (
      let shapeAt = 0, shapeCount = explosionShapes.length;
      shapeAt < shapeCount;
      shapeAt += 1
    ) {
      const shape = explosionShapes[shapeAt];

      if (shape === undefined) {
        continue;
      }

      if (!shape.used) {
        shape.owner = -1;
        shape.holder.visible = false;
      }
    }
    for (let at = 0, count = debrisVisitors.length; at < count; at += 1) {
      const visitor = debrisVisitors[at];
      if (visitor !== undefined) visitor.rule.visit(visitor.place);
    }

    // The projectile's own light follows its shape (`Projectile::registerLights`).
    projectileLight.intensity = 0;
    for (
      let visualAt = 0, visualCount = projectileVisuals.length;
      visualAt < visualCount;
      visualAt += 1
    ) {
      const visual = projectileVisuals[visualAt];

      if (visual === undefined) {
        continue;
      }

      if (!visual.busy) {
        continue;
      }

      projectileLight.position.copy(visual.light);
      projectileLight.distance = PROJECTILE.lightRadius;
      const lightColour = (
        PROJECTILE.hasWaterLight && triggerView.anyInWater
          ? PROJECTILE.waterLightColor
          : PROJECTILE.lightColor
      ) as [number, number, number];

      projectileLight.color.setRGB(
        lightColour[0],
        lightColour[1],
        lightColour[2]
      );
      projectileLight.intensity = PROJECTILE.hasLight
        ? effectsParams.lightGain
        : 0;

      if (!localLights.active) break;

      // Modern (T-463): every busy projectile submits its light; the Classic one stays dark.
      if (PROJECTILE.hasLight) {
        localLights.submit(
          'projectile',
          visual.light.x,
          visual.light.y,
          visual.light.z,
          PROJECTILE.lightRadius,
          lightColour[0],
          lightColour[1],
          lightColour[2],
          1
        );
      }

      projectileLight.intensity = 0;
    }

    let additiveAlive = 0;

    for (
      let layerAt = 0, layerCount = layerList.length;
      layerAt < layerCount;
      layerAt += 1
    ) {
      const layer = layerList[layerAt];

      if (layer === undefined) {
        continue;
      }

      const drawn = layer.upload();

      // T-165: a layer with no live particle draws nothing, so it is hidden: three r186 still does its per-object work
      // (two passes, it is transparent and double-sided) for an instance count of 0. `warm` shows every layer once.
      layer.mesh.visible = effectsParams.particles && drawn > 0;

      if (
        exactOn &&
        additive !== undefined &&
        layer.mesh.layers.isEnabled(additive.layer)
      ) {
        additiveAlive += drawn;
      }
    }
    additive?.setActive(exactOn && additiveAlive > 0);

    splashes.write(splashPositions, splashUvs, splashColours);
    for (
      let attributeAt = 0, attributeCount = splashAttributes.length;
      attributeAt < attributeCount;
      attributeAt += 1
    ) {
      const attribute = splashAttributes[attributeAt];

      if (attribute === undefined) {
        continue;
      }

      attribute.needsUpdate = true;
    }
  };

  /**
   * Each projectile visual's handle, made once with the pool: a shot gets its visual's handle, never a new object. The
   * driver's `place` calls `place` every frame; a new object with new closures per shot gave that call a new target at
   * every shot, and a collection that cleared the last one let the next shot deoptimise `place` (T-419).
   */
  const projectileHandles = projectileVisuals.map((visual) => ({
    /**
     * Puts the shape at `position` turned to fly along `forward` (Torque axes): `createOrientFromDir` of
     * `Projectile::interpolateTick` (`projectile.cc:900`).
     */
    place: (position: Vec3, forward: Vec3) => {
      direction[0] = forward[0];
      direction[1] = forward[1];
      direction[2] = forward[2];
      orientFromDirection(direction, basisI, basisK);
      setTorqueBasis(
        visual.holder.matrix,
        basisI,
        direction,
        basisK,
        unit,
        position
      );
      visual.holder.matrixWorldNeedsUpdate = true;
      visual.holder.visible = effectsParams.shapes;
      // `toScene` without its array (T-158): Torque `(x, y, z)` is scene `(x, z, -y)`.
      visual.light.set(position[0], position[2], -position[1]);
    },
    /** Gives the shape back to the pool. */
    release: () => {
      visual.busy = false;
      visual.holder.visible = false;
      visual.holder.removeFromParent();
    }
  }));

  /** A projectile's shape, or `undefined` when all are taken; the shape is a child of the effects' group. */
  const acquireProjectile = () => {
    const at = projectileVisuals.findIndex((candidate) => !candidate.busy);
    const visual = projectileVisuals[at];

    if (visual === undefined) {
      return undefined;
    }

    visual.busy = true;
    visual.seconds = 0;
    visual.holder.visible = false;
    group.add(visual.holder);
    if (visual.activateIndex >= 0) {
      clipClock[0] = 0;
      visual.player.apply(visual.activateIndex, clipClock, true);
    }

    return projectileHandles[at];
  };

  /**
   * Runs `drawFrame` once with every effect material in view: a zeroed instance in each particle layer and one shape of
   * each pool (shockwave, debris, projectile) shown and never culled. Their pipelines and node builds then exist before
   * play, not at the first shot, explosion or splash (T-158). The match state and the pools are left as they were.
   */
  const warm = (drawFrame: () => void) => {
    // The first match frame (`advanceFrom`) moves the additive layers to the exact accumulation's pass and rebuilds the
    // graph; done here, the warm-up draws them in the pass play draws them in (T-552: before, `WeaponBoltEmitter5` and the
    // explosion's smoke and spark layers compiled at the first shot and explosion).
    applyExact(effectsParams.exactAdditive);
    encodedAdditive.value = exactOn || effectsParams.encodedAdditive ? 1 : 0;
    const holders = [
      explosionShapes[0]?.holder,
      explosionShapes.find((shape) => shape.file === 'sphere.dts')?.holder,
      debrisBodies[0]?.holder,
      ...debrisKinds.slice(1).map(({ bodies }) => bodies[0]?.holder),
      projectileVisuals[0]?.holder
    ].filter((holder) => holder !== undefined);
    const culled: { readonly culled: boolean; readonly mesh: Object3D }[] = [];

    for (const layer of layers.values()) {
      layer.prime(true);
      layer.mesh.visible = true;
    }

    for (const holder of holders) {
      group.add(holder);
      holder.visible = true;
      holder.traverse((node) => {
        if (node instanceof Mesh) {
          culled.push({ culled: node.frustumCulled, mesh: node });
          node.frustumCulled = false;
        }
      });
    }

    // Exact additive uses a separate render target and otherwise stays idle until the first live particle.
    if (exactOn && additiveMeshes.length > 0) additive?.setActive(true);

    try {
      drawFrame();
    } finally {
      for (const { culled: was, mesh } of culled) {
        mesh.frustumCulled = was;
      }

      for (const holder of holders) {
        holder.visible = false;
      }

      for (const layer of layers.values()) {
        layer.prime(false);
        layer.mesh.visible = effectsParams.particles && layer.count() > 0;
      }

      if (exactOn && additiveMeshes.length > 0) {
        additive?.setActive(
          [...layers.values()].some(
            (layer) => additiveMeshes.includes(layer.mesh) && layer.count() > 0
          )
        );
      }

      projectileVisuals[0]?.holder.removeFromParent();
    }
  };

  /** Applies the camera shake to `camera` in its own frame (x right, y up, -z forward). */
  const applyShake = (camera: Camera) => {
    const effect = shakes.update(0);

    camera.translateX(effect.translation[0]);
    camera.translateY(effect.translation[2]);
    camera.translateZ(-effect.translation[1]);
    camera.rotateX(effect.angles[0]);
    camera.rotateZ(-effect.angles[1]);
    camera.rotateY(effect.angles[2]);
  };

  /** Returns every pool to its baseline (a match restart). */
  const reset = () => {
    bodyParts.clear();
    flashes.reset();
    director.clear();
    for (const kind of debrisKinds) kind.rule.clear();
    splashes.clear();
    playerWater.clear();
    shakes.clear();
    triggers.reset();
    for (const layer of layers.values()) {
      layer.reset();
    }
    projectileLight.intensity = 0;
    explosionLight.intensity = 0;
  };

  /** What is live, for the memory check and the tests. */
  const stats = () => ({
    debris: debrisKinds.reduce(
      (sum, kind) => sum + kind.rule.live(),
      bodyParts.live()
    ),
    explosions: director.live(),
    explosionsCreated: director.created(),
    layers: layers.size,
    particles: [...layers.values()].reduce(
      (sum, layer) => sum + layer.count(),
      0
    ),
    projectileShapes: projectileVisuals.filter((visual) => visual.busy).length,
    shakes: shakes.live(),
    splashes: splashes.live(),
    storageBuffers: layers.size
  });

  /** The visible meshes of a holder. */
  const meshesOf = (holder: Group) => {
    let count = 0;

    holder.traverse((node) => {
      count += node instanceof Mesh && holder.visible ? 1 : 0;
    });

    return count;
  };

  /** How the first busy projectile's meshes draw (T-154 end-to-end check): blending, transparency, depth write and map. */
  const projectileMaterialsOf = () => {
    const out: {
      additive: boolean;
      depthWrite: boolean;
      mapped: boolean;
      name: string;
      transparent: boolean;
    }[] = [];
    const visual = projectileVisuals.find((candidate) => candidate.busy);

    visual?.holder.traverse((node) => {
      if (node instanceof Mesh) {
        const material = (node as Mesh).material as MeshBasicNodeMaterial;

        out.push({
          additive: material.blending === AdditiveBlending,
          depthWrite: material.depthWrite,
          mapped: material.map instanceof Texture,
          name: material.name,
          transparent: material.transparent
        });
      }
    });

    return out;
  };

  /** What is drawn now, for the end-to-end check: the visible meshes of each kind and the live pools. */
  const describe = () => ({
    ...stats(),
    debrisMeshes: debrisBodies.reduce(
      (sum, made) => sum + meshesOf(made.holder),
      bodyParts.meshes()
    ),
    explosionLightRadius:
      explosionLight.intensity > 0 ? explosionLight.distance : 0,
    // Instance counts from the most recent upload, sampled only when the debug client asks.
    particleDraws: Object.fromEntries(
      [...layers]
        .filter(([, layer]) => layer.mesh.visible && layer.count() > 0)
        .map(([name, layer]) => [name, layer.count()])
    ),
    projectileLightRadius:
      projectileLight.intensity > 0 ? projectileLight.distance : 0,
    projectileMaterials: projectileMaterialsOf(),
    projectileMeshes: projectileVisuals.reduce(
      (sum, visual) => sum + (visual.busy ? meshesOf(visual.holder) : 0),
      0
    ),
    shockwaveMeshes: explosionShapes.reduce(
      (sum, shape) => sum + meshesOf(shape.holder),
      0
    )
  });

  /** Frees every GPU resource and the Rust emitters. */
  const dispose = () => {
    for (const layer of layers.values()) {
      layer.dispose();
    }
    trail.dispose();
    splashGeometry.dispose();
    splashMaterial.dispose();
    for (const shape of explosionShapes) {
      shape.dispose();
    }
    for (const visual of projectileVisuals) {
      visual.dispose();
    }
    bodyParts.clear();
    inputs.dispose();
    white.dispose();
    group.removeFromParent();
  };

  /** The clock {@link advance} hands to {@link advanceFrom}: one object, rewritten per call. */
  const pace = { deltaMs: 0 };
  /** {@link advanceFrom} with the milliseconds as an argument (tests, the debug advance). */
  const advance = (deltaMs: number, snapshot?: RenderSnapshot) => {
    pace.deltaMs = deltaMs;
    advanceFrom(pace, snapshot);
  };

  return {
    acquireProjectile,
    advance,
    advanceFrom,
    applyShake,
    /** Binds the scene-owned queue before the first tick. */
    bindTriggerQueue: (queue: EffectTriggerQueue) => {
      starts.bind(queue);
    },
    describe,
    dispose,
    /** Whether the exact additive accumulation is on: the world emitters (`world-emitters.ts`) draw by the same switch. */
    exactAdditive: () => exactOn,
    group,
    onTick: triggers.onTick,
    render,
    /** The render-side generator the explosion, debris, splash and shake rules draw from, for the warm-up stage to restore (T-503). */
    renderRandom: {
      /** Puts the generator back to a saved state. */
      restore: (value: number) => {
        random.reset(value);
      },
      /** The generator's state now. */
      save: () => random.state()
    },
    reset,
    shake: shakes,
    startTrigger: starts.startTrigger,
    stats,
    warm,
    water
  };
};

/** The effects made by {@link loadSingleCannonEffects}. */
export type SingleCannonEffects = Exclude<
  Awaited<ReturnType<typeof loadSingleCannonEffects>>,
  Error
>;

/** Fetches the movie module's bytes and loads it, for a caller that has no instance (a test or tool). */
export const loadEffectsWasm = async () => {
  const bytes = await fetchDevBytes('/movie.wasm');

  return bytes instanceof Error ? bytes : loadMovieWasm(bytes);
};
