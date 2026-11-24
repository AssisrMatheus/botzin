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
    readonly version: string;
  }
) => {
  let url = `/__dev/player/${bot}/player_view.ktx2.glb`;
  let bytes: number | undefined;
  if (!io.dev) {
    const indexUrl = new URL(`${io.version}/index.json`, io.base).href;
    const indexResponse = await io.fetch(indexUrl, { signal });
    if (!indexResponse.ok) return undefined;
    const index = parseAssetsIndex(await indexResponse.json());
    if (index instanceof Error || index.assets !== io.version) return undefined;

    const bundle = `bots/${bot}`;
    const entry = index.bundles[bundle];
    if (entry === undefined) return undefined;
    const manifestUrl = new URL(entry, indexUrl).href;
    const manifestResponse = await io.fetch(manifestUrl, { signal });
    if (!manifestResponse.ok) return undefined;
    const manifest = parseBundleManifest(await manifestResponse.json(), bundle);
    if (manifest instanceof Error) return undefined;

    const path = manifest.roles.preview?.[0];
    if (path === undefined || manifest.files[path]?.kind !== 'gltf')
      return undefined;
    url = new URL(path, manifestUrl).href;
    bytes = manifest.files[path].bytes;
  }

  const response = await io.fetch(url, { signal });
  if (!response.ok) return undefined;
  const data = await response.arrayBuffer();
  if (bytes !== undefined && data.byteLength !== bytes) return undefined;
  return { data, directory: new URL('.', new URL(url, io.base)).href };
};
