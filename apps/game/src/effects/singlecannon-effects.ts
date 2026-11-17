import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';
// SingleCannon's projectile, explosion, debris, water splash and camera shake, wired together (T-150). The rules are in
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
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { loadMovieWasm, TRAIL, TRAIL_MODE } from '@botzin/movie/movie-wasm';
import { attribute, texture, vec4 } from 'three/tsl';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  type Camera,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  type Object3D,
  PointLight,
  RepeatWrapping,
  Texture,
  TextureLoader,
  Vector3
} from 'three/webgpu';

import type { RayCast } from '../match/camera-rig.ts';
import type { SceneLighting } from '../render-kit/stack/scene-lighting.ts';
import type {
  DebrisBlock,
  ProjectileBlock,
  SplashBlock
} from './datablocks.ts';
import type { DebrisHooks, Visible as VisibleBody } from './debris.ts';
import type {
  Vector,
  Visible as VisibleExplosion
} from './explosion-director.ts';
import type { ParticleLayer } from './particle-layer.ts';

import { fetchDevBytes } from '../renderer/dev-assets.ts';
import { WORLD_1_WATER } from '../renderer/world-environment.ts';
import {
  type BlowUp,
  blowUpExplosion,
  blowUpPoint,
  BOT_BLOW_UPS,
  ITEM_BLOW_UPS
} from './blow-up.ts';
import { createCameraShake } from './camera-shake.ts';
import {
  DEBRIS,
  DEBRIS_SHAPE_DIRS,
  EMITTERS,
  EXPLOSIONS,
  PARTICLES,
  PROJECTILES,
  SPLASHES
} from './datablocks.ts';
import { createDebris } from './debris.ts';
import { createEffectClips } from './effect-clips.ts';
import {
  clipOpacity,
  loadEffectShape,
  setTorqueBasis
} from './effect-shapes.ts';
import { effectsParams } from './effects-params.ts';
import {
  createExplosionDirector,
  explosionScale,
  orientFromDirection
} from './explosion-director.ts';
import { hypotInto } from './hypot.ts';
import {
  createParticleLayer,
  encodedAdditive,
  whiteTexture
} from './particle-layer.ts';
import { createPlayerWater } from './player-water.ts';
import { createRandom } from './random.ts';
import {
  createSplashes,
  MAX_POINTS,
  MAX_RINGS,
  MAX_SPLASHES
} from './splash.ts';
import { createWaterVolume, type WaterPlacement } from './water-volume.ts';

/** The weapon these effects are for; the owner scoped T-150 to SingleCannon. */
export const EFFECT_WEAPON = 'SingleCannon';

/**
 * A lifetime as the client holds it: the datablocks send `lifetimeMS >> 5` in 10 bits and the client restores `<< 5`, so
 * 250 ms reads back 224, 100 ms 96, 5000 ms 4992 and a variance of 300 ms 288.
 * Binary: `ParticleEmitterData` pack `bin:0x506e6c` / `0x506e7a` (`sar 5`, `[+0x48]` lifetime and `[+0x4c]` variance, 10 bits)
 * and unpack `bin:0x50719a` / `0x5071a9` (`shl 5`); `ParticleData` pack `bin:0x508f9d` / `0x508fad` (`shr 5`, `[+0x64]`,
 * `[+0x68]`) and unpack `bin:0x509849` / `0x509858` (`shl 5`). Memory read of the original's lists
 * (`work/t-172/cap/stops.json` E1): emitter lifetimes 224 / 96 / 4992, smoke particle lifetimes 1893 to 2464 (mean 2178 =
 * 2176 +- 288), fire 1703 to 2270 (1984 +- 288), sparks 215 to 795 (480 +- 320).
 */
export const clientLifetime = (ms: number) => Math.floor(ms / 32) * 32;

/** `TickMs`: a simulation tick, in ms and in seconds. */
const TICK_MS = 32;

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

/** The `activate` thread of a projectile shape ends at its duration, then `maintain` loops (`Projectile::advanceTime`). */
const ACTIVATE = 'activate';
const MAINTAIN = 'maintain';

/** The movie module as the effects use it. */
type MovieWasm = Exclude<Awaited<ReturnType<typeof loadMovieWasm>>, Error>;

/** A texture loaded from the dev route of the converted particle textures. */
const loadParticleTexture = (name: string) =>
  new TextureLoader().loadAsync(`/__dev/particles/${name}.webp`);

/** Loads the effects: the Rust emitters, the textures and the three shapes; the failure is a value. */
export const loadSingleCannonEffects = async ({
  additive,
  castRay,
  ktx,
  lighting,
  wasm,
  water: waterBlock = WORLD_1_WATER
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
  readonly castRay: RayCast;
  readonly ktx: KTX2Loader;
  readonly lighting: SceneLighting;
  readonly wasm: MovieWasm;
  /** The map's `WaterBlock` placements (`map-environment.ts`, none on some maps); world_1's `River` by default. */
  readonly water?: readonly WaterPlacement[] | WaterPlacement;
}) => {
  const names = Object.keys(LAYER_POOLS) as (keyof typeof LAYER_POOLS)[];
  const textureNames = [
    ...new Set(
      Object.values(PARTICLES).flatMap((block) =>
        block.texture === null ? [] : [block.texture]
      )
    ),
    SPLASH.texture
  ];
  const [
    textureList,
    projectileShape,
    shockwaveShape,
    debrisShape,
    sphereShape,
    botDebrisShape
  ] = await Promise.all([
    Promise.all(textureNames.map(loadParticleTexture)),
    loadEffectShape({
      ktx,
      lighting,
      lit: false,
      url: `/__dev/weapons/singlecannon/${PROJECTILE.shape.replace('.dts', '.ktx2.glb')}`
    }),
    loadEffectShape({
      ktx,
      lighting,
      lit: false,
      url: `/__dev/particles/${EXPLOSIONS.SingleCannonExplosion.data.explosionShape.replace('.dts', '.ktx2.glb')}`
    }),
    loadEffectShape({
      ktx,
      lighting,
      lit: true,
      url: `/__dev/weapons/${DEBRIS_SHAPE_DIRS.WeaponExplosionDebris2}/${DEBRIS_BLOCK.shapeFile.replace('.dts', '.ktx2.glb')}`
    }),
    // `sphere.dts`, the booby trap's explosion shape (`item.cs:122`): the converted pack has the WebP-textured GLB only.
    loadEffectShape({
      ktx,
      lighting,
      lit: false,
      url: `/__dev/particles/${EXPLOSIONS.BoobyTrapExplosion.data.explosionShape.replace('.dts', '.glb')}`
    }),
    // `WeaponExplosionDebris4`'s shape, the pieces of a destroyed bot or booby trap (`fxdata.cs:911`).
    loadEffectShape({
      ktx,
      lighting,
      lit: true,
      url: `/__dev/weapons/${DEBRIS_SHAPE_DIRS.WeaponExplosionDebris4}/${BOT_DEBRIS_BLOCK.shapeFile.replace('.dts', '.ktx2.glb')}`
    })
  ]);
  const textures = new Map<string, Texture>(
    textureNames.map((name, index) => [name, textureList[index] as Texture])
  );
  /** A loaded particle texture by name. */
  const textureOf = (name: string) => {
    const found = textures.get(name);

    if (found === undefined) {
      throw new Error(`particle texture ${name} was not loaded`);
    }

    return found;
  };
  const white = whiteTexture();
  const group = new Group();
  const layers = new Map<string, ParticleLayer>();
  /** The additive layers' meshes, which move to the exact accumulation's camera layer while it is on (ADR 0022). */
  const additiveMeshes: Mesh[] = [];
  /** Whether the additive layers draw in the exact accumulation's scene. */
  let exactOn = false;

  /** Moves the additive layers to the exact accumulation's layer or back to the scene pass's, and switches the composite. */
  const applyExact = (on: boolean) => {
    if (additive === undefined || on === exactOn) {
      return;
    }
    exactOn = on;
    for (const mesh of additiveMeshes) {
      mesh.layers.set(on ? additive.layer : 0);
    }
    additive.setEnabled(on);
  };

  group.name = 'singleCannonEffects';

  for (const [order, name] of names.entries()) {
    const emitter = EMITTERS[name];
    const particle = PARTICLES[emitter.particles];
    const pool = LAYER_POOLS[name];
    const rule = wasm.createParticles({
      cap: pool.cap,
      emitter: {
        ...emitter.data,
        lifetimeMs: clientLifetime(emitter.data.lifetimeMs),
        particle: {
          ...particle.data,
          lifetimeMs: clientLifetime(particle.data.lifetimeMs),
          lifetimeVarianceMs: clientLifetime(particle.data.lifetimeVarianceMs)
        }
      },
      slots: pool.slots
    });

    if (rule instanceof Error) {
      return rule;
    }

    const layer = createParticleLayer({
      capacity: pool.cap,
      lazy: name.startsWith('Player'),
      map: particle.texture === null ? white : textureOf(particle.texture),
      name,
      oriented: emitter.orientParticles,
      renderOrder: 10 + order,
      rule,
      slots: pool.slots,
      useInverseAlpha: particle.useInverseAlpha
    });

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
  /** Where the control object is, in Torque coordinates: the followed bot, or none. */
  let control: undefined | Vec3;

  /** The layer of an emitter datablock. */
  const layerOf = (name: string) => layers.get(name);

  /** A fresh emitter of `name`: its slot, or -1. */
  const begin = (name: string) => layerOf(name)?.begin() ?? -1;

  const director = createExplosionDirector({
    blocks: EXPLOSIONS,
    capacity: POOLS.explosions,
    durations: {
      'shockwave.dts': shockwaveShape.clip('ambient')?.duration ?? 0,
      'sphere.dts': sphereShape.clip('ambient')?.duration ?? 0
    },
    hooks: {
      begin,
      /** Makes the one-shot burst of the explosion's `particleEmitter`. */
      burst: (name, center, normal, radius, count) => {
        const layer = layerOf(name);

        if (layer !== undefined && effectsParams.particles) {
          const slot = layer.begin();

          layer.rule.burst(slot, center, normal, radius, ZERO, count);
        }
      },
      /** Records a launched debris. */
      debris: (name, position, velocity) => {
        if (effectsParams.debris) {
          (name === BOT_DEBRIS_NAME ? botDebris : debris).launch(
            position,
            velocity
          );
        }
      },
      /** Emits at the explosion point along its normal. */
      emit: (name, slot, point, normal, ms) => {
        if (effectsParams.particles) {
          layerOf(name)?.rule.emit(slot, point, normal, ZERO, ms);
        }
      },
      /** Starts a camera shake when the control object is in range. */
      shake: (block, position) => {
        if (control === undefined) {
          return;
        }

        shakeSpan[0] = control[0] - position[0];
        shakeSpan[1] = control[1] - position[1];
        shakeSpan[2] = control[2] - position[2];
        hypotInto(shakeSpan, lengthCell);

        const distance = lengthCell[0] ?? 0;

        for (let axis = 0; axis < scaledShake.amp.length; axis += 1) {
          scaledShake.amp[axis] =
            (block.amp[axis] ?? 0) * effectsParams.shakeScale;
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
        layerOf(name)?.rule.emit(slot, to, axis, velocity, ms);
      }
    },
    /** Starts the debris' own explosion. */
    explode: (name, position) => {
      director.spawn(name, position, [0, 0, 1], 1);
    }
  };
  const debris = createDebris({
    block: DEBRIS_BLOCK,
    capacity: POOLS.debris,
    hooks: debrisHooks,
    random
  });
  /** The pieces of a destroyed bot or booby trap (`WeaponExplosionDebris4`, T-183). */
  const botDebris = createDebris({
    block: BOT_DEBRIS_BLOCK,
    capacity: POOLS.botDebris,
    hooks: debrisHooks,
    random
  });

  const splashes = createSplashes({
    block: SPLASH,
    hooks: {
      begin,
      /** Emits at the splash point along +z. */
      emit: (name, slot, point, ms) => {
        const layer = layerOf(name);

        layer?.wake();
        layer?.rule.emit(slot, point, UP, ZERO, ms);
      }
    }
  });

  /** A bot's water rules (T-184): its splash, foam, droplets and bubbles. */
  const playerWater = createPlayerWater({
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
        splashes.spawn(point, PLAYER_SPLASH);
      }
    },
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
    new BufferAttribute(splashPositions, 3).setUsage(DynamicDrawUsage)
  );
  splashGeometry.setAttribute(
    'uv',
    new BufferAttribute(splashUvs, 2).setUsage(DynamicDrawUsage)
  );
  splashGeometry.setAttribute(
    'splashColour',
    new BufferAttribute(splashColours, 4).setUsage(DynamicDrawUsage)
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
    { count: POOLS.spheres, file: 'sphere.dts', shape: sphereShape }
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

  // Debris bodies: lit clones.
  const debrisBodies = Array.from({ length: POOLS.debris }, () => {
    const made = debrisShape.create({ ownMaterials: false });

    made.holder.visible = false;
    group.add(made.holder);

    return made;
  });
  // The pieces of a destroyed bot or booby trap (T-183).
  const botDebrisBodies = Array.from({ length: POOLS.botDebris }, () => {
    const made = botDebrisShape.create({ ownMaterials: false });

    made.holder.visible = false;
    group.add(made.holder);

    return made;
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

  /** The projectiles the snapshots show: the emitter slots they own, whether they were in water and whether their trail has started. */
  const flying = new Map<
    number,
    {
      drySlot: number;
      emitting: boolean;
      id: number;
      inWater: boolean;
      seen: boolean;
      wetSlot: number;
    }
  >();
  /** The states of `flying` in insertion order, walked by index each tick (no `Map` iterator). */
  const flyingList: {
    drySlot: number;
    emitting: boolean;
    id: number;
    inWater: boolean;
    seen: boolean;
    wetSlot: number;
  }[] = [];
  /** The launch point of a projectile seen for the second tick (scratch, no per-tick allocation). */
  const launch: [number, number, number] = [0, 0, 0];
  /**
   * The Rust trail block: `emitTrail` writes a projectile's segment into its cells and the module does the velocity, the axis
   * and the emits (`packages/movie/src/trail.rs`), so no 31 Hz TypeScript computes doubles (T-328).
   */
  const trail = wasm.createTrail();
  /** The projectile emitters' handles, read once: the layers never change after setup. */
  const dryTrailHandle =
    layers.get(PROJECTILE.particleEmitter)?.rule.handle ?? 0;
  const wetTrailHandle =
    layers.get(PROJECTILE.particleWaterEmitter)?.rule.handle ?? 0;
  const crossing: [number, number, number] = [0, 0, 0];
  /** The result cell of `hypotInto` and the shake's offset (a returned double is boxed when the callee is not inlined, T-328). */
  const lengthCell = new Float64Array(1);
  const shakeSpan: Vector = [0, 0, 0];
  /** Whether any projectile in flight is in water: the projectile light's colour (`hasWaterLight`). */
  let anyInWater = false;

  /** The water or dry explosion of a projectile datablock at `position`. */
  const explode = (position: Vec3, normal: Vec3) => {
    const name = water.containsAt(position)
      ? PROJECTILE.underwaterExplosion
      : PROJECTILE.explosion;

    director.spawn(name, position as Vector, normal as Vector, 1);
  };

  /** The point a blow-up is drawn at (scratch: no per-event allocation). */
  const blowUpAt: [number, number, number] = [0, 0, 0];
  const BLOW_UP_NORMAL: Vector = [0, 0, 1];

  /**
   * The client's `ShapeBase::blowUp` (T-183, `blow-up.ts`): the explosion of a destroyed bot or item, at the entity's position
   * interpolated at this frame's alpha, the underwater datablock only when the point is in water and one exists. The axis
   * is `damageDir`, (0, 0, 1).
   */
  const blowUp = (
    snapshot: RenderSnapshot,
    entityId: number,
    position: Vec3,
    entry: BlowUp | undefined
  ) => {
    if (entry === undefined) {
      return;
    }

    blowUpPoint(snapshot, entityId, position, blowUpAt);
    director.spawn(
      blowUpExplosion(entry, water.containsAt(blowUpAt)),
      blowUpAt,
      BLOW_UP_NORMAL,
      1
    );
  };

  /**
   * `Projectile::emitParticles` of one tick's segment: the water tests decide what the segment emits, the segment goes into
   * the trail block and the Rust module emits (the velocity is the displacement over the tick, the axis the negated unit
   * velocity, `trail.rs`).
   */
  const emitTrail = (
    state: { drySlot: number; inWater: boolean; wetSlot: number },
    from: Vec3,
    to: Vec3
  ) => {
    const fromWater = water.containsAt(from);
    const toWater = water.containsAt(to);

    if (!effectsParams.trail) {
      state.inWater = toWater;

      return;
    }

    let mode: number = TRAIL_MODE.none;

    if (!fromWater && !toWater) {
      mode = TRAIL_MODE.dry;
    } else if (fromWater && toWater) {
      mode = TRAIL_MODE.wet;
    } else if (water.surfaceCrossing(from, to, crossing)) {
      // Entering or leaving: a splash at the surface point, and each emitter takes its part of the segment.
      splashes.spawn(crossing);
      mode = fromWater ? TRAIL_MODE.leaving : TRAIL_MODE.entering;
    }

    const cells = trail.cells();

    cells[TRAIL.mode] = mode;
    cells[TRAIL.dryHandle] = dryTrailHandle;
    cells[TRAIL.drySlot] = state.drySlot;
    cells[TRAIL.wetHandle] = wetTrailHandle;
    cells[TRAIL.wetSlot] = state.wetSlot;
    cells[TRAIL.ms] = TICK_MS;
    // Literal indices: `from[axis] ?? 0` over a loop index is a tagged value that the lower tiers box (T-331).
    cells[TRAIL.from] = from[0];
    cells[TRAIL.from + 1] = from[1];
    cells[TRAIL.from + 2] = from[2];
    cells[TRAIL.to] = to[0];
    cells[TRAIL.to + 1] = to[1];
    cells[TRAIL.to + 2] = to[2];
    cells[TRAIL.crossing] = crossing[0];
    cells[TRAIL.crossing + 1] = crossing[1];
    cells[TRAIL.crossing + 2] = crossing[2];
    trail.emit();
    state.inWater = toWater;
  };

  // The wind last sent to the particle layers, and how many layers there were (NaN: nothing sent yet).
  const windSent: [number, number, number] = [Number.NaN, 0, 0];
  let windLayers = 0;

  /** The `defId` of the entity `id` in `entities`, or an empty string (a named lookup: no closure per event). */
  const defIdOf = (entities: RenderSnapshot['entities'], id: number) => {
    for (
      let entityAt = 0, entityCount = entities.length;
      entityAt < entityCount;
      entityAt += 1
    ) {
      const entity = entities[entityAt];

      if (entity === undefined) {
        continue;
      }

      if (entity.id === id) {
        return entity.defId;
      }
    }

    return '';
  };

  /** One simulation tick: the trail of every projectile in flight, the control object, and the tick's explosions. */
  const onTick = (
    snapshot: RenderSnapshot,
    events: readonly {
      readonly event: RenderSnapshot['events'][number]['event'];
    }[]
  ) => {
    // `ParticleEngine::windVelocity` is the sky's wind (`Sky::setWindVelocity`, `bin:0x60b090`), which is the direction
    // times the speed the server sent (`docs/research/play-gui.md`, "Wind source"); every particle accelerates along it
    // times its `windCoefficient` (`bin:0x5084ca`, `packages/movie/src/particles.rs` `set_wind`).
    const { windDirection, windSpeed } = snapshot.hud;
    const wx = windDirection[0] * windSpeed;
    const wy = windDirection[1] * windSpeed;
    const wz = windDirection[2] * windSpeed;

    // `wind` sets a value every later advance reads (`particles.rs` `set_wind`), so it is sent only when it changes or a
    // layer was added: a module call per layer per tick allocates its argument list (T-158).
    if (
      wx !== windSent[0] ||
      wy !== windSent[1] ||
      wz !== windSent[2] ||
      layers.size !== windLayers
    ) {
      windSent[0] = wx;
      windSent[1] = wy;
      windSent[2] = wz;
      windLayers = layers.size;
      for (
        let layerAt = 0, layerCount = layerList.length;
        layerAt < layerCount;
        layerAt += 1
      ) {
        const layer = layerList[layerAt];

        if (layer === undefined) {
          continue;
        }

        layer.rule.wind(wx, wy, wz);
      }
    }

    const { entities } = snapshot;

    control = undefined;
    for (
      let entityAt = 0, entityCount = entities.length;
      entityAt < entityCount;
      entityAt += 1
    ) {
      const entity = entities[entityAt];

      if (entity === undefined) {
        continue;
      }

      if (entity.id === snapshot.camera.follow) {
        control = entity.kind === 'bot' ? entity.curr.position : undefined;
        break;
      }
    }
    for (
      let knownAt = 0, knownCount = flyingList.length;
      knownAt < knownCount;
      knownAt += 1
    ) {
      const known = flyingList[knownAt];

      if (known === undefined) {
        continue;
      }

      known.seen = false;
    }

    for (
      let entityAt = 0, entityCount = entities.length;
      entityAt < entityCount;
      entityAt += 1
    ) {
      const entity = entities[entityAt];

      if (entity === undefined) {
        continue;
      }

      if (entity.kind !== 'projectile' || entity.defId !== EFFECT_WEAPON) {
        continue;
      }

      let state = flying.get(entity.id);

      if (state === undefined) {
        state = {
          drySlot: begin(PROJECTILE.particleEmitter),
          emitting: false,
          id: entity.id,
          inWater: false,
          seen: true,
          wetSlot: begin(PROJECTILE.particleWaterEmitter)
        };
        flying.set(entity.id, state);
        flyingList.push(state);
      }
      state.seen = true;

      // The original's trail starts at the launch point, one tick of flight before the first position the snapshot
      // shows: read from its memory (work/t-154/a8/run-*/particles.json, emitter at projectile + 0x758, particle list at
      // emitter + 0x270), the oldest batch of eight lies between the muzzle and that first position, and the count is one
      // batch more than a trail that starts at the first position. A new projectile's snapshot has no earlier pose
      // (`render.rs` gives it `prev = curr`), so its first tick emits nothing; on its second tick the launch point is
      // taken one tick back along the flight (`prev - (curr - prev)`) and the emitters start there (a 0 ms emit), then
      // emit the launch segment and this tick's (`Projectile::emitParticles(from, to, vel, 32)`, `bin:0x4b57c0`).
      if (!state.emitting) {
        const px = entity.prev.position[0];
        const py = entity.prev.position[1];
        const pz = entity.prev.position[2];
        const cx = entity.curr.position[0];
        const cy = entity.curr.position[1];
        const cz = entity.curr.position[2];

        if (px === cx && py === cy && pz === cz) {
          continue;
        }
        state.emitting = true;
        launch[0] = 2 * px - cx;
        launch[1] = 2 * py - cy;
        launch[2] = 2 * pz - cz;
        layerOf(PROJECTILE.particleEmitter)?.rule.emit(
          state.drySlot,
          launch,
          UP,
          ZERO,
          0
        );
        layerOf(PROJECTILE.particleWaterEmitter)?.rule.emit(
          state.wetSlot,
          launch,
          UP,
          ZERO,
          0
        );
        emitTrail(state, launch, entity.prev.position);
      }

      emitTrail(state, entity.prev.position, entity.curr.position);
    }

    anyInWater = false;

    let kept = 0;

    for (
      let stateAt = 0, stateCount = flyingList.length;
      stateAt < stateCount;
      stateAt += 1
    ) {
      const state = flyingList[stateAt];

      if (state === undefined) {
        continue;
      }

      if (state.seen) {
        anyInWater ||= state.inWater;
        flyingList[kept] = state;
        kept += 1;
      } else {
        flying.delete(state.id);
      }
    }
    flyingList.length = kept;

    for (
      let eventAt = 0, eventCount = events.length;
      eventAt < eventCount;
      eventAt += 1
    ) {
      const event = events[eventAt]?.event;

      if (event === undefined) {
        continue;
      }

      if (event.kind === 'explosion' && event.weaponId === EFFECT_WEAPON) {
        explode(event.position, event.normal);
      } else if (event.kind === 'destroyed') {
        blowUp(
          snapshot,
          event.botId,
          event.position,
          BOT_BLOW_UPS[defIdOf(entities, event.botId)]
        );
      } else if (event.kind === 'boobyTrapExploded') {
        blowUp(snapshot, event.itemId, event.position, ITEM_BLOW_UPS.BoobyTrap);
      }
    }
  };

  /**
   * The frame's whole milliseconds (`(U32)(dt * 1000)`). `snapshot` is the latest one, at this frame's alpha: the bots' water
   * rules (T-184) emit at the positions it interpolates.
   */
  const advance = (deltaMs: number, snapshot?: RenderSnapshot) => {
    applyExact(effectsParams.exactAdditive);
    // The exact accumulation sums the encoded colours as they are; the approximation follows its own lever.
    encodedAdditive.value = exactOn || effectsParams.encodedAdditive ? 1 : 0;
    const ms = Math.max(0, Math.trunc(deltaMs));

    if (ms === 0) {
      return;
    }

    if (snapshot !== undefined) {
      playerWater.update(snapshot.entities, snapshot, ms);
    }
    director.advance(ms);
    debris.advance(ms);
    botDebris.advance(ms);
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

  /** Sets the explosion light from the first live explosion that has one (`Explosion::registerLights`). */
  const lightExplosion = (explosion: VisibleExplosion) => {
    const { light } = explosion.block;

    if (
      explosionLit ||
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
  };

  /** A debris body's basis columns (scratch: no array per body per frame). */
  const bodyI: Vector = [0, 0, 0];
  const bodyJ: Vector = [0, 0, 0];
  const bodyK: Vector = [0, 0, 0];

  /** Places one debris body of `bodies`. */
  const placeBody = (bodies: typeof debrisBodies, body: VisibleBody) => {
    const made = bodies[body.index];

    if (made === undefined) {
      return;
    }

    const o = body.orientation;

    bodyI[0] = o[0] ?? 0;
    bodyI[1] = o[3] ?? 0;
    bodyI[2] = o[6] ?? 0;
    bodyJ[0] = o[1] ?? 0;
    bodyJ[1] = o[4] ?? 0;
    bodyJ[2] = o[7] ?? 0;
    bodyK[0] = o[2] ?? 0;
    bodyK[1] = o[5] ?? 0;
    bodyK[2] = o[8] ?? 0;
    made.holder.visible = effectsParams.debris;
    setTorqueBasis(
      made.holder.matrix,
      bodyI,
      bodyJ,
      bodyK,
      unit,
      body.position
    );
    made.holder.matrixWorldNeedsUpdate = true;
  };
  /** The visitor of the single-cannon debris (named, so a frame makes no closure, T-158). */
  const placeDebris = (body: VisibleBody) => {
    placeBody(debrisBodies, body);
  };
  /** The bot debris' visitor. */
  const placeBotDebris = (body: VisibleBody) => {
    placeBody(botDebrisBodies, body);
  };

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
    for (
      let madeAt = 0, madeCount = botDebrisBodies.length;
      madeAt < madeCount;
      madeAt += 1
    ) {
      const made = botDebrisBodies[madeAt];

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
    debris.visit(placeDebris);
    botDebris.visit(placeBotDebris);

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
        PROJECTILE.hasWaterLight && anyInWater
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
      break;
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

      if (additiveMeshes.includes(layer.mesh)) {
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

  /** A projectile's shape, or `undefined` when all are taken; the shape is a child of the effects' group. */
  const acquireProjectile = () => {
    const visual = projectileVisuals.find((candidate) => !candidate.busy);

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

    return {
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
    };
  };

  /**
   * Runs `drawFrame` once with every effect material in view: a zeroed instance in each particle layer and one shape of
   * each pool (shockwave, debris, projectile) shown and never culled. Their pipelines and node builds then exist before
   * play, not at the first shot, explosion or splash (T-158). The match state and the pools are left as they were.
   */
  const warm = (drawFrame: () => void) => {
    const holders = [
      explosionShapes[0]?.holder,
      explosionShapes.find((shape) => shape.file === 'sphere.dts')?.holder,
      debrisBodies[0]?.holder,
      botDebrisBodies[0]?.holder,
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
    director.clear();
    debris.clear();
    botDebris.clear();
    splashes.clear();
    playerWater.clear();
    shakes.clear();
    flying.clear();
    flyingList.length = 0;
    control = undefined;
    for (const layer of layers.values()) {
      layer.reset();
    }
    projectileLight.intensity = 0;
    explosionLight.intensity = 0;
  };

  /** What is live, for the memory check and the tests. */
  const stats = () => ({
    debris: debris.live() + botDebris.live(),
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
    debrisMeshes: [...debrisBodies, ...botDebrisBodies].reduce(
      (sum, made) => sum + meshesOf(made.holder),
      0
    ),
    explosionLightRadius:
      explosionLight.intensity > 0 ? explosionLight.distance : 0,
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
    projectileShape.dispose();
    shockwaveShape.dispose();
    sphereShape.dispose();
    botDebrisShape.dispose();
    debrisShape.dispose();
    for (const map of textures.values()) {
      map.dispose();
    }
    white.dispose();
    group.removeFromParent();
  };

  return {
    acquireProjectile,
    advance,
    applyShake,
    describe,
    dispose,
    /** Whether the exact additive accumulation is on: the world emitters (`world-emitters.ts`) draw by the same switch. */
    exactAdditive: () => exactOn,
    group,
    onTick,
    render,
    reset,
    shake: shakes,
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
