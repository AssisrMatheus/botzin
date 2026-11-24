// The bots' footprint textures (T-185): the original's `footprint*.png` come from the dev server only
// (INV-ORIGINALS-002), so a production build or a checkout without the converted images leaves none.
import { TextureLoader } from 'three/webgpu';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { DECAL_TEXTURES } from '../../render-kit/effects/footprints.ts';

/**
 * Loads the footprint textures from the dev route.
 * @returns The textures that loaded, by decal name (none outside the dev server).
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const loadFootprintTextures = async () =>
  import.meta.env.DEV
    ? Object.fromEntries(
        (
          await Promise.all(
            DECAL_TEXTURES.map(
              async (name) =>
                [
                  name,
                  await new TextureLoader()
                    .loadAsync(gameFileUrl(`player/${name}.webp`))
                    .catch(() => undefined)
                ] as const
            )
          )
        ).filter(([, map]) => map !== undefined)
      )
    : {};
