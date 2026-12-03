import { CanvasTexture, NearestFilter, NoColorSpace } from 'three/webgpu';

import type { WorldTextures } from '../../../engine/textures/world-textures.ts';
import type { GuiFontMetrics } from '../../../shell/hud/gui-font-metrics.ts';
import type { HudImage } from './hud-sampler.ts';

import {
  fetchDevBytes,
  fetchDevText
} from '../../../engine/assets/dev-assets.ts';
import { gameFileUrl } from '../../../engine/assets/game-files.ts';
import { fnfSheetName, parseFnf } from '../../../shell/hud/fnf-font.ts';
import { parseGuiFontMetrics } from '../../../shell/hud/gui-font-metrics.ts';

/** The original face metrics and three independently sampled sheets in one draw. */
export type CombatFeedbackAtlas = Readonly<{
  faces: readonly [Face, Face, Face];
}>;

type Face = Readonly<{
  height: number;
  metrics: GuiFontMetrics;
  texture: HudImage;
  width: number;
}>;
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

/** A top-first local face, using authored pixels as its texture coordinates. */
const canvasFace = ({ image, metrics }: Sheet): Face => {
  const texture = new CanvasTexture(image);
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  return { height: image.height, metrics, texture, width: image.width };
};

/** A local first-use face sharing the original FNF glyph rectangles while the selected sheet loads. */
const numberFace = async (
  name: string,
  colour: string,
  textures?: Pick<WorldTextures, 'loadTexture'>
): Promise<Face> => {
  const text = await fetchDevText(`/gui-font/${name}.fnf`).catch(
    () => new Error('font metrics unavailable')
  );
  const font = text instanceof Error ? text : parseFnf(text);
  if (font instanceof Error || !textures || font.sheetCount !== 1)
    return canvasFace(fallback(colour, 20, false));
  // Both original Pixel EX 20 pages are 128×128. Keep the glyph table and quads in that coordinate system.
  const sheet = fnfSheetName(font.face, 0)
    .replace(/\.png$/u, '.ktx2')
    .toLowerCase();
  return {
    height: 128,
    metrics: font.metrics,
    /** Loads the face through the scene so subsequent quality changes replace its pixels in place. */
    texture: async () => {
      const texture = await textures.loadTexture(
        gameFileUrl(`reviewed-hud/${sheet}`),
        { colorSpace: NoColorSpace }
      );
      texture.minFilter = NearestFilter;
      texture.magFilter = NearestFilter;
      texture.generateMipmaps = false;
      return texture;
    },
    width: 128
  };
};

/** Loads the profiles. Each number page first joins the scene's texture stream when its event occurs. */
// spec: docs/research/damage-counters.md#profiles-and-motion
export const loadCombatFeedbackAtlas = async (
  textures?: Pick<WorldTextures, 'loadTexture'>
): Promise<CombatFeedbackAtlas> => {
  const [damage, heal, item] = await Promise.all([
    numberFace('Pixel_EX_20', 'white', textures),
    numberFace('Pixel_EX_Green_20', '#66ff66', textures),
    import.meta.env.DEV ? itemSheet() : undefined
  ]);
  return {
    faces: [damage, heal, canvasFace(item ?? fallback('white', 28, true))]
  };
};
