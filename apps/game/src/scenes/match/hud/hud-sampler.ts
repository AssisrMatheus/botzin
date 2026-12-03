import { createLogger } from '@botzin/log/logger';
import { texture } from 'three/tsl';
import {
  type ColorSpace,
  DataTexture,
  NoColorSpace,
  type Texture
} from 'three/webgpu';

/** A loaded sheet, or the scene request to start on its first visible use. */
export type HudImage = (() => Promise<Texture>) | Texture;

const log = createLogger().scope('match');

/** Owns one shader binding from first use through release, including a decode that outlives the HUD. */
// spec: docs/modern-rendering/quality-tiers.md#texture-quality
export const createHudSampler = (
  source: HudImage,
  colorSpace: ColorSpace = NoColorSpace
) => {
  const initial =
    typeof source === 'function'
      ? new DataTexture(new Uint8Array(4), 1, 1)
      : source;
  initial.flipY = false;
  initial.colorSpace = colorSpace;
  initial.needsUpdate = true;
  const node = texture(initial);
  let requested = typeof source !== 'function';
  let disposed = false;
  let retryAfter = 0;
  return {
    /** Releases the current map and rejects pending replacements. */
    dispose: () => {
      disposed = true;
      node.value.dispose();
    },
    node,
    /** The scene loader owns subsequent tier swaps once the first decode succeeds. */
    use: () => {
      if (
        requested ||
        disposed ||
        typeof source !== 'function' ||
        (retryAfter && performance.now() < retryAfter)
      )
        return;
      requested = true;
      void source()
        .then((loaded) => {
          if (disposed) {
            loaded.dispose();
            return;
          }
          const old = node.value;
          node.value = loaded;
          old.dispose();
        })
        .catch((error: unknown) => {
          if (disposed) return;
          log.warn('HUD texture unavailable', {
            message: error instanceof Error ? error.message : String(error)
          });
          retryAfter = performance.now() + 5000;
          requested = false;
        });
    }
  };
};
