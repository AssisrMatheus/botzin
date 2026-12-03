import type { WorldAssetUrl } from '../../engine/assets/world-asset-url.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import {
  parseAssetsIndex,
  parseBundleManifest
} from '../../engine/assets/manifest.ts';

/** Resolves only the preview role, without downloading the rest of the bot bundle. */
// spec: docs/research/bot-roster.md#pack-contract
// INV-RELEASE-002
export const loadPreviewAsset = async (
  bot: string,
  signal: AbortSignal,
  io: {
    readonly base: string;
    readonly dev: boolean;
    readonly fetch: (url: string, options: RequestInit) => Promise<Response>;
    /**
     * Picks the KTX2 file of a bundle path at the texture quality (`WorldTextures.assetUrl`): a tier or the Classic
     * sibling the bundle lists, else the path. Absent, the listed preview path loads.
     */
    readonly pickPath?: (lookup: WorldAssetUrl) => WorldAssetUrl;
    /** Picks the KTX2 file of a game-file URL at the texture quality (`WorldTextures.url`). Absent, the route loads. */
    readonly pickUrl?: (url: string) => string;
    readonly version: string;
  }
) => {
  const route = gameFileUrl(`player/${bot}/player_view.ktx2.glb`);
  let url = io.pickUrl?.(route) ?? route;
  let bytes: number | undefined;
  if (!io.dev) {
    const indexUrl = new URL(`${io.version}/index.json`, io.base).href;
    const indexResponse = await io.fetch(indexUrl, { signal });
    if (!indexResponse.ok) return undefined;
    const index = parseAssetsIndex(await indexResponse.json());
    if (index instanceof Error || index.assets !== io.version) return undefined;

    const bundle = `bots/${bot}`;
    const entry = index.bundles[bundle];
    // A release's game files already hold the quality-indexed preview. Legacy bundles name their own preview role.
    // spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
    if (index.bundles['game/files'] === undefined) {
      if (entry === undefined) return undefined;
      const manifestUrl = new URL(entry, indexUrl).href;
      const manifestResponse = await io.fetch(manifestUrl, { signal });
      if (!manifestResponse.ok) return undefined;
      const manifest = parseBundleManifest(
        await manifestResponse.json(),
        bundle
      );
      if (manifest instanceof Error) return undefined;

      const listed = manifest.roles.preview?.[0];
      if (listed !== undefined) {
        if (manifest.files[listed]?.kind !== 'gltf') return undefined;
        /** A glTF the bundle lists, as a path relative to its manifest. */
        const lookup: WorldAssetUrl = (candidate) =>
          manifest.files[candidate]?.kind === 'gltf' ? candidate : undefined;
        const path = io.pickPath?.(lookup)(listed) ?? listed;
        url = new URL(path, manifestUrl).href;
        bytes = manifest.files[path]?.bytes;
      } else return undefined;
    }
  }

  const response = await io.fetch(url, { signal });
  if (!response.ok) return undefined;
  const data = await response.arrayBuffer();
  if (bytes !== undefined && data.byteLength !== bytes) return undefined;
  return { data, directory: new URL('.', new URL(url, io.base)).href };
};
