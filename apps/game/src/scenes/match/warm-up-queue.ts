// The match's warm-up queue (T-552): one queue for the whole match, in the shape of the skate note's loader
// (`docs/modern-rendering/research/shopify-skate-game.md`, "Textures and loading"). Each shape a loader produces registers
// one instance of itself; the queue uploads every texture the instance samples (`renderer.initTexture`) and compiles it,
// one entry at a time, and resolves the entry only then, so the caller shows the shape after its upload and compile, not
// in the frame that first draws it. The instance stays alive, unseen and out of the scene, until the queue is disposed:
// three.js frees a pipeline when its last render object goes (`Pipelines.delete`), so a kept instance keeps its pipelines
// for every later instance of the same template.
import type { Material, Object3D, Texture } from 'three/webgpu';

/** The match's warm-up queue. */
export type WarmUpQueue = ReturnType<typeof createWarmUpQueue>;

/** What the queue uploads and compiles with. */
export type WarmUpQueueDeps = Readonly<{
  /**
   * Compiles the instance's pipelines against the frame's own passes, or `undefined` when no such compile exists: the
   * entry then only uploads its textures, and its pipelines compile in the first frame that draws it.
   */
  compile?: ((object: Object3D) => Promise<void>) | undefined;
  /** Uploads one texture to the GPU (`renderer.initTexture`). */
  initTexture: (texture: Texture) => void;
}>;

/** The textures a material samples: every own property that is a texture (`map`, `emissiveMap`, `alphaMap`, …). */
export const texturesOf = (material: Material, into: Set<Texture>) => {
  for (const value of Object.values(material)) {
    if (
      value !== null &&
      typeof value === 'object' &&
      (value as { isTexture?: unknown }).isTexture === true
    ) {
      into.add(value as Texture);
    }
  }
};

/** Every texture the meshes under `root` sample. */
export const texturesUnder = (root: Object3D) => {
  const found = new Set<Texture>();

  root.traverse((node) => {
    const { material } = node as { material?: Material | Material[] };

    if (material === undefined) return;
    for (const one of Array.isArray(material) ? material : [material]) {
      texturesOf(one, found);
    }
  });

  return found;
};

/**
 * Makes the queue. `register` resolves once the entry's textures are uploaded and its compile ended (a failed compile
 * resolves too: the shape then compiles on first draw, as before). Entries run one at a time, in registration order.
 */
// spec: docs/specs/game/engine/shader-warm-up.md#the-queue
export const createWarmUpQueue = (deps: WarmUpQueueDeps) => {
  /** The instances kept alive for their pipelines. */
  const kept: Object3D[] = [];
  /** Textures already uploaded by an earlier entry. */
  const uploaded = new WeakSet<Texture>();
  /** The tail of the chain: the next entry starts when it settles. */
  let tail: Promise<void> = Promise.resolve();
  let waiting = 0;
  let disposed = false;

  /** Uploads and compiles one entry. */
  const run = async (object: Object3D) => {
    if (disposed) return;
    for (const texture of texturesUnder(object)) {
      if (!uploaded.has(texture)) {
        uploaded.add(texture);
        deps.initTexture(texture);
      }
    }
    await deps.compile?.(object).catch(() => undefined);
  };

  return {
    /** Frees the kept instances' render objects (the match's end). */
    dispose: () => {
      disposed = true;
      for (const root of kept) {
        root.traverse((node) => {
          if ('isMesh' in node)
            node.dispatchEvent({ type: 'dispose' } as never);
        });
      }
      kept.length = 0;
    },
    /** The kept instances, for the checks. */
    kept: (): readonly Object3D[] => kept,
    /** The entries registered and not yet done. */
    pending: () => waiting,
    /** Queues one instance of a loaded shape; resolves once it is uploaded and compiled. */
    register: (object: Object3D): Promise<void> => {
      if (disposed) return Promise.resolve();
      kept.push(object);
      waiting += 1;
      // A throwing upload or compile never breaks the chain: the entry resolves, and the next one runs.
      tail = tail
        .then(() => run(object))
        .catch(() => undefined)
        .finally(() => {
          waiting -= 1;
        });

      return tail;
    }
  };
};

/**
 * The render stack's compile of one object against its scene pass and pre-pass, when the stack offers one
 * (`compileAsync(object)`); `undefined` otherwise, and the queue then uploads textures only.
 */
export const stackCompile = (
  stack: object
): ((object: Object3D) => Promise<void>) | undefined => {
  const { compileAsync } = stack as { compileAsync?: unknown };

  return typeof compileAsync === 'function'
    ? async (object) => {
        await (compileAsync as (target: Object3D) => Promise<void>).call(
          stack,
          object
        );
      }
    : undefined;
};
