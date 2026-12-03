// The bots’ footprint textures (T-185) use the pinned game-files routes.
import { NoColorSpace } from 'three/webgpu';

import type { WorldTextures } from '../../engine/textures/world-textures.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { DECAL_TEXTURES } from '../../render-kit/effects/footprints.ts';

/**
 * Loads the footprint textures through the renderer's loader (the pack's KTX2 choice at the texture quality, top row
 * first).
 * @param textures the renderer's texture loader
 * @returns The textures that loaded, by decal name.
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const loadFootprintTextures = async (textures: WorldTextures) =>
  Object.fromEntries(
    (
      await Promise.all(
        DECAL_TEXTURES.map(
          async (name) =>
            [
              name,
              await textures
                .loadTexture(gameFileUrl(`player/${name}.webp`), {
                  colorSpace: NoColorSpace
                })
                .catch(() => undefined)
            ] as const
        )
      )
    ).filter(([, map]) => map !== undefined)
  );
