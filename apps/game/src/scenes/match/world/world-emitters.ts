// The world's `ParticleEmitterNode`s (T-225): the volcano, magma, swamp and acid smoke and the bubbles a mission places,
// drawn from the datablocks the content holds (`scenes/match/data/world-emitter-data.ts`).
//
// The rules are Rust (`packages/movie/src/particles.rs`): `Node` and `Effects::step_nodes` run `ParticleEmitterNode::advanceTime`
// (Botzin `bin:0x505f30`: the node's position, its transform's `(0, 0, 1)` as the axis, `axis * velocity`, `(U32)(dt *
// timeMultiple * 1000)` ms through `ParticleEmitter::emitParticles`, `bin:0x50b1e0`) and then age the particles by the frame
// (`ParticleEmitter::advanceTime`, `bin:0x509f30`); this file places the nodes, feeds the frame time and the sky's wind, and
// draws each emitter as one instanced draw of the shared particle layer (`render-kit/effects/particle-layer.ts`, the GPU builds each quad
// from a storage buffer, `ParticleEmitter::renderObject`, `particleEngine.cc:910`).
//
// One Rust effect holds every node that names the same emitter datablock, so they share one random generator the way the
// engine's emitters share `sgRandom`; each node is its own draw because the engine sorts one image per emitter.
//
// Draw order against the water (the swamp and metalworld_2 nodes sit under the water surface): `translucent-order.ts`, from
// the binary's translucent BSP. An emitter the BSP draws before every water block (an eye above the surface, the emitter's
// reference point below it) is drawn in the scene pass ahead of the water; any other is drawn after it, in the exact additive
// accumulation (ADR 0022) when that is on, which composites after the whole scene as the original's framebuffer add does.
//
// Pool and cleanup: the Rust handles, one storage buffer and mesh per node, and the shared textures are made once at load,
// nothing is allocated per frame (the regions the module fills are read as cached views), `reset` empties them for a match
// restart and `dispose` frees every GPU resource and handle.
import type { loadMovieWasm } from '@botzin/movie/movie-wasm';
import type { Camera, Texture } from 'three/webgpu';

import {
  Box3,
  Frustum,
  Group,
  Matrix4,
  NoColorSpace,
  Vector3
} from 'three/webgpu';

import type { WorldTextures } from '../../../engine/textures/world-textures.ts';
import type { WaterPlane } from '../../../render-kit/effects/translucent-order.ts';

import { gameFileUrl } from '../../../engine/assets/game-files.ts';
import {
  createParticleLayer,
  type LayerRule,
  type ParticleLayer,
  whiteTexture
} from '../../../render-kit/effects/particle-layer.ts';
import {
  buildTranslucentTree,
  closestOnAxis,
  waterRank,
  watersBefore
} from '../../../render-kit/effects/translucent-order.ts';
import { particleEmissionOf } from '../../../render-kit/stack/features/emissive/emissive-decisions.ts';
import { effectsParams } from '../data/effects-params.ts';
import {
  type WorldEmitterBlock,
  WorldEmitterError,
  type WorldEmitterNode,
  type WorldEmitters
} from '../data/world-emitter-data.ts';

/** The movie module as the world emitters use it. */
type MovieWasm = Exclude<Awaited<ReturnType<typeof loadMovieWasm>>, Error>;

/** The scene pass's draw order of an emitter ahead of the water (water is 0, the cannon's layers 10 and up). */
export const BEFORE_WATER_ORDER = -1;
/** The draw order of an emitter after the water. */
export const AFTER_WATER_ORDER = 5;

/** The longest frame the emitters take in one step: a hidden tab hands the loop seconds at once. */
const MAX_STEP_MS = 1000;

/** The datablock's emitter, the particles one slot can hold: its lifetime over its shortest period, and a margin. */
const slotCapacity = (block: WorldEmitterBlock) => {
  const { particle } = block.emitter;
  const life = particle.lifetimeMs + particle.lifetimeVarianceMs;
  const period = Math.max(
    1,
    block.emitter.ejectionPeriodMs - block.emitter.periodVarianceMs
  );

  return Math.ceil(life / period) + 8;
};

/** The shared view of one emitter of a handle, as the layer reads it. */
const slotRule = (
  slot: number,
  slots: ReturnType<MadeEffect['slots']>
): LayerRule => {
  const none = new Float32Array(0);

  return {
    /** The shared effect steps all nodes at once, so a slot has nothing to advance. */
    advance: () => undefined,
    /** A node never bursts. */
    burst: () => undefined,
    /** The effect belongs to the set, not to a slot. */
    dispose: () => undefined,
    /** The nodes emit inside `stepNodes`. */
    emit: () => undefined,
    /** World emitters are billboards. */
    orientedRecords: () => none,
    /** The live records of this slot. */
    recordCount: () => slots.count(slot),
    /** The fixed region of this slot. */
    records: () => slots.view(slot),
    /** The set resets the effect. */
    reset: () => undefined,
    /** A node has one emitter for the whole match. */
    restart: () => undefined,
    /** The set sends the wind to the effect. */
    wind: () => undefined
  };
};

/** One Rust effect with its nodes. */
type Made = {
  readonly effect: MadeEffect;
  readonly nodes: readonly Placed[];
};

/** The Rust effect `createParticles` returns. */
type MadeEffect = Exclude<ReturnType<MovieWasm['createParticles']>, Error>;

/** One drawn node. */
type Placed = {
  /**
   * The emitter's object box in Torque axes (`mObjBox`): the bounds of its live particles at the last emission that added
   * one (Botzin `bin:0x508280`, called at the end of `emitParticles`, `bin:0x50b493`), refreshed from the module each frame.
   * Stock 1.4 grows it by the emission point instead; the binary rebuilds it from the particles.
   */
  readonly box: { readonly max: Vector3; readonly min: Vector3 };
  readonly layer: ParticleLayer;
  readonly node: WorldEmitterNode;
  /** The same box in scene axes, for the frustum. */
  readonly sceneBox: Box3;
  /** Where the module keeps this node's box. */
  readonly slot: number;
  readonly slots: ReturnType<MadeEffect['slots']>;
  readonly useInverseAlpha: boolean;
};

/**
 * Loads a world emitter's particle texture by name through the renderer's loader: the pack's KTX2 choice at the texture
 * quality, top row first, sampled in the encoded domain as the particle layers compose (`particle-layer.ts`).
 */
export const worldParticleTexture =
  (textures: WorldTextures) =>
  (name: string): Promise<Texture> =>
    textures.loadTexture(gameFileUrl(`particles/${name}.webp`), {
      colorSpace: NoColorSpace
    });

/**
 * Builds the emitters of a map: the Rust effects, the layers and their textures. The failure is a value; a map without
 * nodes gives an empty set that costs nothing.
 */
export const loadWorldEmitters = async ({
  additive,
  data,
  exact,
  loadTexture,
  wasm,
  waters
}: {
  /** The camera layer the exact additive accumulation draws (`ADDITIVE_LAYER`). */
  readonly additive: { readonly layer: number };
  readonly data: WorldEmitters;
  /** Whether the exact additive accumulation is on this frame. */
  readonly exact: () => boolean;
  /** Loads a particle texture by name (`worldParticleTexture` in the match). */
  readonly loadTexture: (name: string) => Promise<Texture>;
  readonly wasm: MovieWasm;
  /** The map's water blocks, in file order. */
  readonly waters: readonly WaterPlane[];
}) => {
  const names = [
    ...new Set(
      data.blocks.flatMap((block) =>
        block.texture === null ? [] : [block.texture]
      )
    )
  ];
  const loaded = await Promise.all(
    names.map((name) =>
      loadTexture(name).catch(
        (error: unknown) =>
          new WorldEmitterError(
            `particle texture ${name}: ${error instanceof Error ? error.message : String(error)}`
          )
      )
    )
  );
  const failed = loaded.find((texture) => texture instanceof Error);

  if (failed instanceof Error) return failed;

  const textures = new Map(
    names.map((name, index) => [name, loaded[index] as Texture])
  );
  const white = whiteTexture();
  const group = new Group();
  const made: Made[] = [];
  const placedAll: Placed[] = [];
  const tree = buildTranslucentTree(waters);

  group.name = 'worldEmitters';

  for (const block of data.blocks) {
    const nodes = data.nodes.filter((node) => node.emitter === block.name);
    const capacity = slotCapacity(block);
    const effect = wasm.createParticles({
      cap: capacity * nodes.length,
      emitter: block.emitter,
      slots: nodes.length
    });

    if (effect instanceof Error) {
      for (const done of made) done.effect.dispose();

      return effect;
    }

    const slots = effect.slots(nodes.length);
    const placed: Placed[] = [];

    for (const [slot, node] of nodes.entries()) {
      effect.place(slot, node);

      const layer = createParticleLayer({
        capacity,
        emission: particleEmissionOf(block.particle),
        map:
          block.texture === null
            ? white
            : (textures.get(block.texture) ?? white),
        name: `${block.name}:${node.name ?? String(slot)}`,
        oriented: false,
        renderOrder: AFTER_WATER_ORDER,
        rule: slotRule(slot, slots),
        slots: 1,
        useInverseAlpha: block.useInverseAlpha
      });
      const box = { max: new Vector3(), min: new Vector3() };

      layer.mesh.visible = false;
      group.add(layer.mesh);
      placed.push({
        box,
        layer,
        node,
        sceneBox: new Box3(),
        slot,
        slots,
        useInverseAlpha: block.useInverseAlpha
      });
    }

    made.push({ effect, nodes: placed });
    placedAll.push(...placed);
  }

  const frustum = new Frustum();
  const projection = new Matrix4();
  const inverse = new Matrix4();
  const eye = new Vector3();
  const windSent: [number, number, number] = [Number.NaN, 0, 0];
  /** Milliseconds not yet handed to the emitters (the engine truncates each frame's `dt * 1000`). */
  let carry = 0;
  /** How many drawn meshes the last `render` left on the exact additive layer. */
  let additiveDrawn = 0;
  let drawnMeshes = 0;

  /**
   * Steps every emitter by the frame's time: the whole milliseconds, the rest carried to the next frame so the emitters do
   * not run slow at a high frame rate (the original's `dt` is one frame's float and it truncates each).
   */
  const advance = (deltaMs: number) => {
    carry += Math.min(Math.max(deltaMs, 0), MAX_STEP_MS);

    const ms = Math.floor(carry);

    if (ms <= 0) return;

    carry -= ms;
    for (const { effect } of made) effect.stepNodes(ms);
  };

  /**
   * Uploads the frame's records and places each emitter in the draw order: sets the sky's wind, tests each emitter's box
   * against the view (`SceneState::isObjectRendered`, `particleEngine.cc:874`) and the water order of its reference point
   * (`translucent-order.ts`).
   */
  const render = ({
    camera,
    wind
  }: {
    readonly camera: Camera;
    readonly wind: readonly [number, number, number];
  }) => {
    if (
      wind[0] !== windSent[0] ||
      wind[1] !== windSent[1] ||
      wind[2] !== windSent[2]
    ) {
      windSent[0] = wind[0];
      windSent[1] = wind[1];
      windSent[2] = wind[2];
      for (const { effect } of made) effect.wind(wind[0], wind[1], wind[2]);
    }

    inverse.copy(camera.matrixWorld).invert();
    projection.multiplyMatrices(camera.projectionMatrix, inverse);
    frustum.setFromProjectionMatrix(projection);
    eye.setFromMatrixPosition(camera.matrixWorld);

    // Torque's z is the scene's y.
    const eyeZ = eye.y;
    const exactOn = exact();

    for (const plane of waters) {
      if (plane.drawable !== undefined) {
        plane.drawable.renderOrder = 2 * waterRank(tree, eyeZ, plane);
      }
    }

    additiveDrawn = 0;
    drawnMeshes = 0;
    for (const placed of placedAll) {
      const count = placed.layer.upload();
      const { box, layer, sceneBox, slot, slots } = placed;
      const bounds = slots.bounds(slot);

      // The module's box: the live particles' bounds at the last emission (`bin:0x508280`).
      box.min.set(bounds[0] ?? 0, bounds[1] ?? 0, bounds[2] ?? 0);
      box.max.set(bounds[3] ?? 0, bounds[4] ?? 0, bounds[5] ?? 0);

      // Torque `(x, y, z)` is the scene's `(x, z, -y)`.
      sceneBox.min.set(box.min.x, box.min.z, -box.max.y);
      sceneBox.max.set(box.max.x, box.max.z, -box.min.y);

      const shown =
        effectsParams.worldEmitters &&
        count > 0 &&
        frustum.intersectsBox(sceneBox);

      layer.mesh.visible = shown;
      if (!shown) continue;

      drawnMeshes += 1;

      const referenceZ = closestOnAxis(eyeZ, box.min.z, box.max.z);
      const before = watersBefore(tree, waters.length, eyeZ, referenceZ);
      const aheadOfWater = waters.length > 0 && before === 0;

      // Water image `k` of the eye's draw order is at `2 * k`; an emitter with `before` water images ahead of it is at
      // `2 * before - 1`, between the images (`renderNode`: Magma_1, the volcano node, Magma_2 for an eye above both).
      layer.mesh.renderOrder = aheadOfWater
        ? BEFORE_WATER_ORDER
        : before > 0 && before < waters.length
          ? 2 * before - 1
          : AFTER_WATER_ORDER;
      if (!aheadOfWater && !placed.useInverseAlpha && exactOn) {
        layer.mesh.layers.set(additive.layer);
        additiveDrawn += count;
      } else {
        layer.mesh.layers.set(0);
      }
    }
  };

  /** Empties every emitter for a match restart: the nodes stay placed, the particles and the generator start over. */
  const reset = () => {
    carry = 0;
    windSent[0] = Number.NaN;
    for (const { effect } of made) effect.reset();
    for (const placed of placedAll) {
      placed.layer.reset();
      placed.layer.mesh.visible = false;
    }
    additiveDrawn = 0;
    drawnMeshes = 0;
  };

  /**
   * Draws one zeroed instance of every layer through `drawFrame`, so the first frame that has a particle does not build its
   * pipeline then (T-158); the layers return to their own state after.
   */
  const warm = (drawFrame: () => void) => {
    const exactOn = exact();

    for (const placed of placedAll) {
      placed.layer.prime(true);
      placed.layer.mesh.visible = true;
      placed.layer.mesh.layers.set(
        exactOn && !placed.useInverseAlpha ? additive.layer : 0
      );
    }
    try {
      drawFrame();
    } finally {
      for (const placed of placedAll) {
        placed.layer.prime(false);
        placed.layer.mesh.visible = false;
      }
    }
  };

  /** What is live, for the memory check after a restart. */
  const stats = () => ({
    drawn: drawnMeshes,
    effects: made.length,
    nodes: placedAll.length,
    particles: placedAll.reduce((sum, placed) => sum + placed.layer.count(), 0),
    storageBuffers: placedAll.length
  });

  /** Frees every GPU resource and the Rust effects; the textures are the loader's. */
  const dispose = () => {
    for (const placed of placedAll) placed.layer.dispose();
    for (const { effect } of made) effect.dispose();
    white.dispose();
    for (const texture of textures.values()) texture.dispose();
    group.removeFromParent();
  };

  return {
    /** Whether an additive particle was drawn on the exact accumulation's layer this frame. */
    additiveAlive: () => additiveDrawn > 0,
    advance,
    dispose,
    group,
    render,
    reset,
    stats,
    warm
  };
};

/** The emitters made by {@link loadWorldEmitters}. */
export type WorldEmitterSet = Exclude<
  Awaited<ReturnType<typeof loadWorldEmitters>>,
  Error
>;
