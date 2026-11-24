import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

/** Extensions the engine's bitmap loaders try, in its order of preference (`GBitmap` registered extensions). */
const BITMAP_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.bmp',
  '.gif',
  '.tga'
] as const;

/** Texture formats the converter can write; WebP is the default because the glTF validator supports it. */
export const TEXTURE_FORMATS = {
  avif: { extension: 'EXT_texture_avif', mimeType: 'image/avif' },
  webp: { extension: 'EXT_texture_webp', mimeType: 'image/webp' }
} as const;

export type TextureFormat = keyof typeof TEXTURE_FORMATS;

/** Lists a directory once so texture names resolve case-insensitively, like the Windows original. */
export const createTextureFinder = (directory: string) => {
  const names = new Map(
    readdirSync(directory).map((name) => [name.toLowerCase(), name])
  );

  /** Resolves a material name such as `player` to the bitmap file next to the shape, if any. */
  const find = (materialName: string) => {
    // Material names are written as the artist's path, sometimes with the extension; the engine keeps the last
    // path segment and `GBitmap` accepts the name with or without its extension.
    const stem = (
      materialName.split(/[/\\]/).pop() ?? materialName
    ).toLowerCase();
    const exact = names.get(stem);

    if (
      exact &&
      BITMAP_EXTENSIONS.some((extension) => stem.endsWith(extension))
    ) {
      return join(directory, exact);
    }

    for (const extension of BITMAP_EXTENSIONS) {
      const found = names.get(stem + extension);

      if (found) {
        return join(directory, found);
      }
    }

    return undefined;
  };

  /** Opens the shape's IFL next to its textures, as TSShape::readIflMaterials does. */
  const findIfl = (name: string) => {
    const file = names.get(name.replaceAll('\\', '/').toLowerCase());

    return file === undefined ? undefined : join(directory, file);
  };

  return { find, findIfl };
};

/** Reads texture names and cumulative frame ends in Torque's 30 Hz IFL units. */
export const readIfl = (path: string) => {
  let ticks = 0;

  return readFileSync(path, 'utf8')
    .split(/\r?\n/u)
    .map((line) => line.trim().split(/\s+/u))
    .flatMap(([name, duration]) => {
      if (!name) return [];

      ticks += Number.parseInt(duration ?? '', 10) || 1;

      return [{ name, offTime: Math.fround(Math.fround(1 / 30) * ticks) }];
    });
};

/**
 * Encodes a bitmap as the delivery format. PNG sources become lossless WebP (the palette and alpha survive
 * exactly); JPEG sources are encoded at high quality because lossless WebP of a decoded JPEG is larger than the
 * JPEG itself.
 */
export const encodeTexture = async (path: string, format: TextureFormat) => {
  const source = readFileSync(path);
  const image = sharp(source);
  const { hasAlpha } = await image.metadata();
  // Inspect the source before compression or mip filtering introduces intermediate coverage.
  const alpha = hasAlpha
    ? await image.clone().extractChannel('alpha').raw().toBuffer()
    : undefined;
  const cutout =
    alpha !== undefined &&
    alpha.includes(0) &&
    alpha.includes(255) &&
    alpha.every((value) => value === 0 || value === 255);
  const lossless = path.toLowerCase().endsWith('.png');
  const encoded =
    format === 'webp'
      ? image.webp({ lossless, quality: 92 })
      : image.avif({ lossless, quality: 80 });

  return { bytes: new Uint8Array(await encoded.toBuffer()), cutout };
};
