// T-094: one device-aware KTX2 loader and the asset pack's explicit quality fallbacks.
import { createLogger } from '@botzin/log/logger';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import {
  type ColorSpace,
  RGB_ETC1_Format,
  RGB_ETC2_Format,
  RGB_S3TC_DXT1_Format,
  RGBA_ASTC_4x4_Format,
  RGBA_BPTC_Format,
  RGBA_ETC2_EAC_Format,
  RGBA_S3TC_DXT1_Format,
  RGBA_S3TC_DXT5_Format,
  type Texture,
  type WebGPURenderer
} from 'three/webgpu';

import { gameFileUrl } from './assets/game-files.ts';

const log = createLogger().scope('ktx2');
const reported = new WeakSet<KTX2Loader>();

/** The pack's mapping from loose WebP paths to the selected compressed or fallback image. */
export type TextureSelections = Readonly<Record<string, string>>;

/** Reads and validates the pack's explicit texture choices. */
export const loadTextureSelections = async (): Promise<TextureSelections> => {
  const response = await fetch(gameFileUrl('ktx2-manifest.json'));
  if (!response.ok)
    throw new Error(`KTX2 manifest: ${String(response.status)}`);
  return parseTextureSelections(await response.json());
};

/** Validates the texture choices from a converted pack. */
export const parseTextureSelections = (json: unknown): TextureSelections => {
  if (
    typeof json !== 'object' ||
    json === null ||
    !('textures' in json) ||
    typeof json.textures !== 'object' ||
    json.textures === null ||
    Array.isArray(json.textures)
  ) {
    throw new Error('invalid KTX2 texture manifest');
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(json.textures)) {
    if (
      !/^data\/[\w/]+\.webp$/.test(key) ||
      typeof value !== 'string' ||
      (value !== key && value !== key.replace(/\.webp$/, '.ktx2'))
    ) {
      throw new Error(`invalid KTX2 texture choice: ${key}`);
    }
    result[key] = value;
  }
  return result;
};

/** Selects a pack texture; absence is an error, never a per-device fallback. */
export const selectedTexture = (
  selections: TextureSelections,
  path: string
) => {
  const selected = selections[path];
  if (selected === undefined)
    throw new Error(`texture missing from KTX2 manifest: ${path}`);
  return selected;
};

/**
 * Creates the one loader for an initialized WebGPU renderer. The transcoder is emitted beside the client's pages
 * (`astro.config.mjs` `basisAssets`), so a release client reads it under its own base (`/client/<v>/basis/`).
 */
// spec: docs/specs/release/versions.md#static-release-staging
export const createKtxLoader = (
  renderer: WebGPURenderer,
  basis = `${import.meta.env.BASE_URL.replace(/\/+$/u, '')}/basis/`
) => {
  const loader = new KTX2Loader().setTranscoderPath(basis);
  loader.detectSupport(renderer);
  return loader;
};

/** Loads a KTX2 texture; any other file is refused (world images are KTX2 only, `textures/world-textures.ts`). */
export const loadPackTexture = async (
  loader: KTX2Loader,
  url: string
): Promise<Texture> => {
  if (!url.replace(/[?#].*$/u, '').endsWith('.ktx2'))
    throw new Error(`${url}: not a KTX2 file`);
  const texture = await loader.loadAsync(url);
  // The DFD's colour space, kept for `applyPackColorSpace`: a raw KTX2 is a `DataTexture`, not a compressed one.
  texture.userData.ktx2ColorSpace = texture.colorSpace;
  if (!reported.has(loader)) {
    reported.add(loader);
    const targets = new Map<number, string>([
      [RGB_ETC1_Format, 'ETC1 RGB'],
      [RGB_ETC2_Format, 'ETC2 RGB'],
      [RGB_S3TC_DXT1_Format, 'BC1 RGB'],
      [RGBA_ASTC_4x4_Format, 'ASTC 4x4'],
      [RGBA_BPTC_Format, 'BC7'],
      [RGBA_ETC2_EAC_Format, 'ETC2 RGBA'],
      [RGBA_S3TC_DXT1_Format, 'BC1 RGBA'],
      [RGBA_S3TC_DXT5_Format, 'BC3']
    ]);
    log.info('KTX2 transcode target', {
      format: targets.get(texture.format) ?? `format ${String(texture.format)}`
    });
  }
  return texture;
};

/** Checks the KTX2 DFD (compressed or raw) against its consumer and applies the consumer's colour space. */
export const applyPackColorSpace = (texture: Texture, expected: ColorSpace) => {
  const dfd =
    (texture.userData.ktx2ColorSpace as ColorSpace | undefined) ??
    ('isCompressedTexture' in texture && texture.isCompressedTexture === true
      ? texture.colorSpace
      : undefined);
  if (dfd !== undefined && dfd !== expected) {
    throw new Error(`KTX2 colour space ${dfd} differs from ${expected}`);
  }
  texture.colorSpace = expected;
};
