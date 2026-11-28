// spec: docs/specs/ui/hud.md#icons
// spec: docs/specs/ui/hud.md#digit-glyphs
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// ADR 0042
// ADR 0043
// The `ui/atlases` bundle as the HUD reads it (T-424, T-427): the index of the assets version this page reads
// (`<assets base>/<version>/index.json`) names the bundle's manifest, the manifest lists the icon atlases (`general`,
// `weapons`) and the glyph atlas (`glyphs`, the original's HUD glyphs the owner ships), and each file is read relative
// to the manifest, as the asset runtime reads a bundle (`docs/specs/game/engine/asset-bundles.md#cdn-layout`). A release
// build reads the version it pins (INV-RELEASE-002); the dev server and a build without versions read `dev`, the
// development pointer `asset-pack push` writes into the app's `public/assets/` (ADR 0043). The base comes from the one
// seam, `build-versions.ts` (`ASSETS_BASE`, `assetsFolderUrl`). Every delivered JSON is checked against its schema's
// shape and its manifest size before a field is read; a missing or malformed piece leaves that atlas out, never a
// crash. The match's own bundles (T-402) are not read here.
import type { AtlasManifest } from '@botzin/design-system/atlases';
import type { AtlasSource } from '@botzin/ui/atlases';

import { type GlyphFont, parseGlyphAtlas } from '@botzin/ui/text';

import {
  parseAssetsIndex,
  parseBundleManifest
} from '../../engine/assets/manifest.ts';
import {
  ASSETS_BASE,
  assetsFolderUrl,
  BUILD_RELEASE
} from '../../engine/versions/build-versions.ts';

/** The bundle's logical name (`tooling/asset-pack/src/bundles.rs`). */
export const UI_BUNDLE = 'ui/atlases';

/** Where the atlases sit inside the bundle (`UI_ATLAS_DIR`). */
const ATLAS_DIR = 'client/ui/atlas/';

/** What the HUD draws from the bundle. */
export type UiBundle = {
  readonly general: AtlasSource | undefined;
  /** The cached fonts by stem (`Ozone_24`); empty when the bundle has no glyph atlas. */
  readonly glyphs: ReadonlyMap<string, GlyphFont>;
  readonly weapons: AtlasSource | undefined;
};

/** What the loader reads through: injected, so a test runs with a fake fetch. */
export type UiBundleIo = {
  /** The assets base as an absolute URL (the folder holding one folder per assets version). */
  readonly base: string;
  readonly fetch: (url: string) => Promise<Response>;
  /**
   * Rewrites a glyph sheet into an alpha mask and returns its new URL (the page's `alphaMaskUrl`); a test leaves it out
   * and keeps the sheets' own URLs.
   */
  readonly maskSheet?: (url: string) => Promise<string>;
  /** The assets version the build pins. */
  readonly version: string;
};

/**
 * Whether a parsed manifest has the shape `asset-pack atlas` writes.
 * @param value the parsed JSON
 * @returns true for a manifest
 */
export const isAtlasManifest = (value: unknown): value is AtlasManifest =>
  typeof value === 'object' &&
  value !== null &&
  'cells' in value &&
  'size' in value;

/**
 * Fetches a file as text, checked against the size its manifest lists.
 * @param io the fetch
 * @param url the file's URL
 * @param bytes the listed size, or undefined for the index (which no manifest lists)
 * @returns the text, or an Error
 */
const fetchText = async (
  io: UiBundleIo,
  url: string,
  bytes?: number
): Promise<Error | string> => {
  const response = await io.fetch(url);
  if (!response.ok) {
    return new Error(`${url} answered ${String(response.status)}`);
  }
  const body = new Uint8Array(await response.arrayBuffer());
  if (bytes !== undefined && body.byteLength !== bytes) {
    return new Error(
      `${url} is ${String(body.byteLength)} bytes, its manifest says ${String(bytes)}`
    );
  }
  return new TextDecoder().decode(body);
};

/**
 * Parses JSON text, an Error for anything that does not parse.
 * @param text the text
 * @returns the value
 */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
};

/**
 * Loads the bundle through the pinned version's index and its manifest.
 * @param io where and how to read
 * @returns the atlases and fonts, or the Error that stopped the index or the manifest
 */
// spec: docs/specs/ui/hud.md#icons
export const loadUiBundle = async (
  io: UiBundleIo
): Promise<Error | UiBundle> => {
  const base = io.base.endsWith('/') ? io.base : `${io.base}/`;
  const indexUrl = new URL(`${io.version}/index.json`, base).href;
  const indexText = await fetchText(io, indexUrl);
  if (indexText instanceof Error) return indexText;
  const index = parseAssetsIndex(parseJson(indexText));
  if (index instanceof Error) return index;
  if (index.assets !== io.version) {
    return new Error(
      `index names assets ${index.assets}, this build pins ${io.version}`
    );
  }
  const relative = index.bundles[UI_BUNDLE];
  if (relative === undefined) {
    return new Error(`assets ${io.version} has no ${UI_BUNDLE} bundle`);
  }
  const manifestUrl = new URL(relative, indexUrl).href;
  const manifestText = await fetchText(io, manifestUrl);
  if (manifestText instanceof Error) return manifestText;
  const manifest = parseBundleManifest(parseJson(manifestText), UI_BUNDLE);
  if (manifest instanceof Error) return manifest;

  /** One listed JSON file of the bundle, parsed, or undefined. */
  const json = async (name: string): Promise<string | undefined> => {
    const path = `${ATLAS_DIR}${name}.json`;
    const file = manifest.files[path];
    if (
      file === undefined ||
      manifest.files[`${ATLAS_DIR}${name}.webp`] === undefined
    ) {
      return undefined;
    }
    const text = await fetchText(
      io,
      new URL(path, manifestUrl).href,
      file.bytes
    );
    return text instanceof Error ? undefined : text;
  };

  /** One icon atlas, or undefined. */
  const atlas = async (name: string): Promise<AtlasSource | undefined> => {
    const text = await json(name);
    const value = text === undefined ? undefined : parseJson(text);
    return isAtlasManifest(value)
      ? {
          manifest: value,
          url: new URL(`${ATLAS_DIR}${name}.webp`, manifestUrl).href
        }
      : undefined;
  };

  const [general, weapons, glyphText] = await Promise.all([
    atlas('general'),
    atlas('weapons'),
    json('glyphs')
  ]);
  const fonts =
    glyphText === undefined
      ? undefined
      : parseGlyphAtlas(glyphText, new URL(ATLAS_DIR, manifestUrl).href);
  return {
    general,
    glyphs:
      fonts === undefined || fonts instanceof Error
        ? new Map()
        : await maskedFonts(fonts, io.maskSheet),
    weapons
  };
};

/**
 * The fonts with each sheet rewritten once by `mask` (fonts of one atlas share its image).
 * @param fonts the parsed fonts
 * @param mask the rewrite, or undefined to keep the sheets
 * @returns the fonts
 */
const maskedFonts = async (
  fonts: ReadonlyMap<string, GlyphFont>,
  mask: ((url: string) => Promise<string>) | undefined
): Promise<ReadonlyMap<string, GlyphFont>> => {
  if (mask === undefined) return fonts;
  const urls = new Map<string, Promise<string>>();
  const out = new Map<string, GlyphFont>();
  for (const [stem, font] of fonts) {
    const sheets = await Promise.all(
      font.sheets.map(async (sheet) => {
        let pending = urls.get(sheet.url);
        if (pending === undefined) {
          pending = mask(sheet.url);
          urls.set(sheet.url, pending);
        }
        return { ...sheet, url: await pending };
      })
    );
    out.set(stem, { metrics: font.metrics, sheets });
  }
  return out;
};

// spec: docs/specs/ui/hud.md#digit-glyphs
/**
 * Rewrites a glyph sheet (white glyphs on an opaque black cell) as white with the glyph's luminance in its alpha, and
 * returns an object URL of the result. GlyphText masks with `mask-mode: luminance`, which WebKit (every iOS browser)
 * ignores: it masks by alpha, and the opaque cells painted as solid boxes. The rewritten sheet masks the same in both
 * modes (a luminance mask is luminance times alpha). Runs once per sheet at load; any failure keeps the original URL.
 * @param url the sheet's URL
 * @returns the rewritten sheet's object URL, or `url`
 */
export const alphaMaskUrl = async (url: string): Promise<string> => {
  try {
    const response = await fetch(url);
    if (!response.ok) return url;
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) return url;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const { data } = image;
    for (let at = 0; at < data.length; at += 4) {
      const luminance =
        0.2126 * (data[at] ?? 0) +
        0.7152 * (data[at + 1] ?? 0) +
        0.0722 * (data[at + 2] ?? 0);
      data[at] = 255;
      data[at + 1] = 255;
      data[at + 2] = 255;
      data[at + 3] = Math.round((luminance * (data[at + 3] ?? 0)) / 255);
    }
    context.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png');
    });
    return blob === null ? url : URL.createObjectURL(blob);
  } catch {
    return url;
  }
};

/** The page's one load of the bundle. */
let loaded: Promise<UiBundle | undefined> | undefined;

/**
 * Where and how this page reads the bundle: the configured assets base resolved against the page, and the version this
 * build reads (`dev` in development and in a build without versions, else the pinned one).
 * @param pageUrl the page's base URL (`document.baseURI`)
 * @returns the loader's inputs, with the page's fetch
 */
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
export const pageUiBundleIo = (pageUrl: string): UiBundleIo => ({
  base: assetsFolderUrl(ASSETS_BASE, pageUrl),
  /**
   * Reads through the page's fetch.
   * @param url the file
   * @returns the response
   */
  fetch: (url) => fetch(url),
  maskSheet: alphaMaskUrl,
  version: BUILD_RELEASE.assets
});

/**
 * The bundle this page reads, loaded once per page: undefined when the assets base has no such bundle (an empty
 * `public/assets/`, a base that points nowhere), and the HUD then draws vector digits and no icons.
 * @returns the bundle
 */
// spec: docs/specs/ui/hud.md#icons
export const pageUiBundle = (): Promise<UiBundle | undefined> => {
  loaded ??= loadUiBundle(pageUiBundleIo(document.baseURI))
    .then((bundle) => (bundle instanceof Error ? undefined : bundle))
    .catch(() => undefined);
  return loaded;
};
