// The original's GUI bitmap font (T-115): a Torque `GOldFont` `.gft` (`base/client/ui/cache/Arial_14.gft`), converted
// by `tooling/gft-convert` into one PNG sheet and a metrics JSON (`work/converted/client/ui/cache`, local only,
// INV-ORIGINALS-002; layout in `docs/research/gft-fonts.md`). Text is laid out and placed glyph by glyph as stock
// `dglDrawText` does it: the pen advances by each glyph's `xIncrement`, and a glyph's quad sits at
// `x + xOrigin`, `y + baseline - yOrigin`, `width` x `height` texels of the sheet.
// The font's pure metrics and layout are in `shell/hud/gui-font-metrics.ts` (the DOM HUD reads them too).

import { CanvasTexture, NearestFilter } from 'three/webgpu';

import type { GuiFontMetrics } from '../../../shell/hud/gui-font-metrics.ts';

import {
  fetchDevBytes,
  fetchDevText
} from '../../../engine/assets/dev-assets.ts';
import { parseGuiFontMetrics } from '../../../shell/hud/gui-font-metrics.ts';

/** The loaded font, shared by all glyph batches and owned by the match engine. */
export type GuiFont = {
  /** Frees the atlas and decoded sheet. */
  readonly dispose: () => void;
  readonly height: number;
  readonly metrics: GuiFontMetrics;
  readonly texture: CanvasTexture;
  readonly width: number;
};

/** Builds the one coverage atlas; grey as alpha is a HYPOTHESIS from the stock Torque PNG path. */
export const createGuiFont = (
  metrics: GuiFontMetrics,
  sheet: ImageBitmap
): GuiFont => {
  const canvas = document.createElement('canvas');
  canvas.width = sheet.width;
  canvas.height = sheet.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('2D canvas is unavailable');
  context.drawImage(sheet, 0, 0);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let at = 0; at < image.data.length; at += 4) {
    image.data[at + 3] = image.data[at] ?? 0;
    image.data[at] = 255;
    image.data[at + 1] = 255;
    image.data[at + 2] = 255;
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.generateMipmaps = false;
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  return {
    /** Releases all font resources after the nameplate layer is disposed. */
    dispose: () => {
      texture.dispose();
      canvas.width = 0;
      canvas.height = 0;
      sheet.close();
    },
    height: canvas.height,
    metrics,
    texture,
    width: canvas.width
  };
};

/** The route of the converted GUI font under the dev server's `/__dev` (`apps/game/astro.config.mjs`). */
const FONT_ROUTE = '/gui-font/Arial_14';

/** Loads `Arial_14` (the nameplate profile's face, `script:base/client/ui/defaultProfiles.cs:17`). */
export const loadGuiFont = async () => {
  const [json, png] = await Promise.all([
    fetchDevText(`${FONT_ROUTE}.json`),
    fetchDevBytes(`${FONT_ROUTE}.png`)
  ]);

  if (json instanceof Error) {
    return json;
  }

  if (png instanceof Error) {
    return png;
  }

  const metrics = parseGuiFontMetrics(json);

  if (metrics instanceof Error) {
    return metrics;
  }

  const bitmap = await createImageBitmap(new Blob([png]), {
    colorSpaceConversion: 'none'
  });

  return createGuiFont(metrics, bitmap);
};
