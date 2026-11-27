import { CanvasTexture, NearestFilter } from 'three/webgpu';

import type { GuiFontMetrics } from '../../../shell/hud/gui-font-metrics.ts';

import {
  fetchDevBytes,
  fetchDevText
} from '../../../engine/assets/dev-assets.ts';
import { fnfSheetName, parseFnf } from '../../../shell/hud/fnf-font.ts';
import { parseGuiFontMetrics } from '../../../shell/hud/gui-font-metrics.ts';

/** The RGBA atlas keeps the colour baked into the number fonts. */
export type CombatFeedbackAtlas = Readonly<{
  faces: readonly [Face, Face, Face];
  height: number;
  texture: CanvasTexture;
  width: number;
}>;

/** The glyph metrics and the first row of a face in the combined RGBA atlas. */
type Face = Readonly<{ metrics: GuiFontMetrics; row: number }>;

/** One bitmap face before it is packed into the atlas. */
type Sheet = Readonly<{
  image: HTMLCanvasElement | ImageBitmap;
  metrics: GuiFontMetrics;
}>;

/** Makes a canvas and its context for the atlas and local font fallbacks. */
const drawing = (width: number, height: number) => {
  const image = document.createElement('canvas');

  image.width = width;
  image.height = height;
  const context = image.getContext('2d', { willReadFrequently: true });

  if (context === null) throw new Error('2D canvas is unavailable');

  return { context, image };
};

/** Reads an original glyph sheet without changing its colour space or alpha. */
const bitmap = async (file: string) => {
  const bytes = await fetchDevBytes(`/gui-font/${file}`);

  return bytes instanceof Error
    ? undefined
    : createImageBitmap(new Blob([bytes]), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none'
      }).catch(() => undefined);
};

/** Reads the original single-sheet FNF face. */
const numberSheet = async (name: string): Promise<Sheet | undefined> => {
  const text = await fetchDevText(`/gui-font/${name}.fnf`);
  if (text instanceof Error) return undefined;

  const font = parseFnf(text);
  if (font instanceof Error || font.sheetCount !== 1) return undefined;

  const image = await bitmap(fnfSheetName(font.face, 0));

  return image === undefined ? undefined : { image, metrics: font.metrics };
};

/** Reads the converted original Impact face, turning GFT luminance into white ink coverage. */
const itemSheet = async (): Promise<Sheet | undefined> => {
  const text = await fetchDevText('/gui-font/Impact_28.json');
  if (text instanceof Error) return undefined;

  const metrics = parseGuiFontMetrics(text);
  if (metrics instanceof Error) return undefined;

  const source = await bitmap('Impact_28.png');
  if (source === undefined) return undefined;

  const { context, image } = drawing(source.width, source.height);

  context.drawImage(source, 0, 0);
  source.close();
  const pixels = context.getImageData(0, 0, image.width, image.height);

  for (let index = 0; index < pixels.data.length; index += 4) {
    pixels.data[index + 3] = pixels.data[index] ?? 0;
    pixels.data[index] = 255;
    pixels.data[index + 1] = 255;
    pixels.data[index + 2] = 255;
  }
  context.putImageData(pixels, 0, 0);

  return { image, metrics };
};

/** Builds a local system-font face when the original artwork is unavailable. */
const fallback = (colour: string, height: number, items: boolean): Sheet => {
  const alphabet = items ? ' ABCDEFGHIJKLMNOPQRSTUVWXYZ!' : ' +-0123456789';
  const cell = 40;
  const { context, image } = drawing(cell * alphabet.length, height);
  const remap = Array.from<number>({ length: 256 }).fill(-1);
  const chars: GuiFontMetrics['chars'][number][] = [];

  context.font = items ? 'bold 24px Impact, sans-serif' : 'bold 18px monospace';
  context.fillStyle = colour;
  context.textBaseline = 'bottom';

  for (let index = 0; index < alphabet.length; index += 1) {
    const char = alphabet.charAt(index);
    const x = index * cell;
    const advance = Math.ceil(context.measureText(char).width);

    if (char !== ' ') context.fillText(char, x, height - 1);
    remap[char.charCodeAt(0)] = index;
    chars.push({
      height,
      sheet: 0,
      width: char === ' ' ? 0 : cell,
      x,
      xIncrement: advance,
      xOrigin: 0,
      y: 0,
      yOrigin: 0
    });
  }

  return { image, metrics: { baseline: 0, chars, height, remap } };
};

/** Loads the original profiles where available and packs all three faces into one texture for the single draw. */
// spec: docs/research/damage-counters.md#profiles-and-motion
export const loadCombatFeedbackAtlas =
  async (): Promise<CombatFeedbackAtlas> => {
    const [damage, heal, item] = await Promise.all([
      numberSheet('Pixel_EX_20').catch(() => undefined),
      numberSheet('Pixel_EX_Green_20').catch(() => undefined),
      import.meta.env.DEV ? itemSheet() : undefined
    ]);
    const damageFace = damage ?? fallback('white', 20, false);
    const healFace = heal ?? fallback('#66ff66', 20, false);
    const itemFace = item ?? fallback('white', 28, true);
    const width = Math.max(
      damageFace.image.width,
      healFace.image.width,
      itemFace.image.width
    );
    const healRow = damageFace.image.height;
    const itemRow = healRow + healFace.image.height;
    const height = itemRow + itemFace.image.height;
    const atlas = drawing(width, height);

    atlas.context.drawImage(damageFace.image, 0, 0);
    atlas.context.drawImage(healFace.image, 0, damageFace.image.height);
    atlas.context.drawImage(itemFace.image, 0, itemRow);
    const texture = new CanvasTexture(atlas.image);

    texture.generateMipmaps = false;
    texture.magFilter = NearestFilter;
    texture.minFilter = NearestFilter;
    if (damage?.image instanceof ImageBitmap) damage.image.close();
    if (heal?.image instanceof ImageBitmap) heal.image.close();

    return {
      faces: [
        { metrics: damageFace.metrics, row: 0 },
        { metrics: healFace.metrics, row: healRow },
        { metrics: itemFace.metrics, row: itemRow }
      ],
      height,
      texture,
      width
    };
  };
