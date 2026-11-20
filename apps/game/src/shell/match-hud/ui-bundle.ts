// spec: docs/specs/ui/hud.md#icons
// spec: docs/specs/ui/hud.md#digit-glyphs
// ADR 0042
// The released `ui/atlases` bundle as the HUD reads it in a production build (T-424): the index of the assets version
// this build pins (`<assets base>/<version>/index.json`, INV-RELEASE-002) names the bundle's manifest, the manifest
// lists the icon atlases (`general`, `weapons`) and the glyph atlas (`glyphs`, the original's HUD glyphs the owner ships),
// and each file is read relative to the manifest, as the asset runtime reads a bundle
// (`docs/specs/game/engine/asset-bundles.md#cdn-layout`). Every delivered JSON is checked against its schema's shape and
// its manifest size before a field is read; a missing or malformed piece leaves that atlas out, never a crash. The
// development server keeps its own routes (`atlases.ts`, `glyph-fonts.ts`); the match's own bundles (T-402) are not
// read here.
import type { AtlasManifest } from '@botzin/design-system/atlases';
import type { AtlasSource } from '@botzin/ui/atlases';

import { type GlyphFont, parseGlyphAtlas } from '@botzin/ui/text';

import {
  parseAssetsIndex,
  parseBundleManifest
} from '../../engine/assets/manifest.ts';
import {
  ASSETS_BASE,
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
    glyphs: fonts === undefined || fonts instanceof Error ? new Map() : fonts,
    weapons
  };
};

/** The page's one load of the bundle. */
let released: Promise<UiBundle | undefined> | undefined;

/**
 * The bundle of the assets version this build pins, loaded once per page: undefined in the development server (it
 * serves its own routes) and when the release has no such bundle.
 * @returns the bundle
 */
// spec: docs/specs/ui/hud.md#icons
export const releasedUiBundle = (): Promise<UiBundle | undefined> => {
  if (import.meta.env.DEV) return Promise.resolve(undefined);
  released ??= loadUiBundle({
    base: new URL(ASSETS_BASE, document.baseURI).href,
    /**
     * Reads through the page's fetch.
     * @param url the file
     * @returns the response
     */
    fetch: (url) => fetch(url),
    version: BUILD_RELEASE.assets
  })
    .then((bundle) => (bundle instanceof Error ? undefined : bundle))
    .catch(() => undefined);
  return released;
};
