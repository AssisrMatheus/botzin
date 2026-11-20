// spec: docs/specs/ui/storybook.md#original-glyphs
// spec: docs/specs/ui/storybook.md#placeholder-atlases
// ADR 0042
// ADR 0043
// T-427: Storybook's one read of the `ui/atlases` bundle, through the assets base (`assets-base.ts`): the development
// pointer `<base>/dev/index.json`, the bundle's manifest it names, then the icon atlases (`general`, `weapons`) and the
// glyph atlas (`glyphs`), each JSON read relative to the manifest, as the game's `shell/match-hud/ui-bundle.ts` reads
// it. Loaded once per page by the preview's loader (`.storybook/preview.tsx`), before any story renders, so a story
// reads the result synchronously: the bundle's atlases when the app's `public/assets/` holds them, else the generated
// placeholders (`fixtures/placeholder-atlas.ts`).
import type { AtlasSource } from '@botzin/ui/atlases';

import { type GlyphFont, parseGlyphAtlas } from '@botzin/ui/text';

import { placeholderAtlas } from '../fixtures/placeholder-atlas.ts';
import { STORY_ASSETS_BASE, storyAssetsIndexUrl } from './assets-base.ts';

/** The bundle and where its atlases sit inside it (`tooling/asset-pack/src/bundles.rs`). */
const BUNDLE = 'ui/atlases';
const ATLAS_DIR = 'client/ui/atlas/';

/** The icon atlases a story can draw from. */
export type StoryAtlasName = 'general' | 'weapons';

/** What the bundle gave: each icon atlas and the glyph fonts by stem, each undefined when absent. */
export type StoryUiBundle = {
  readonly general: AtlasSource | undefined;
  readonly glyphs: ReadonlyMap<string, GlyphFont> | undefined;
  readonly weapons: AtlasSource | undefined;
};

/** Nothing loaded: every story falls back to the placeholders and vector text. */
const NONE: StoryUiBundle = {
  general: undefined,
  glyphs: undefined,
  weapons: undefined
};

/** The page's one load, and its result once it settled. */
let pending: Promise<StoryUiBundle> | undefined;
let loaded: StoryUiBundle = NONE;

/**
 * Fetches JSON, or undefined for a failed response or a body that does not parse.
 * @param url the file
 * @returns the parsed value
 */
const fetchJson = async (url: string): Promise<unknown> => {
  const response = await fetch(url).catch(() => undefined);
  if (response?.ok !== true) return undefined;
  return response.json().catch(() => undefined) as Promise<unknown>;
};

/**
 * Whether a value has the shape `asset-pack atlas` writes for an icon atlas.
 * @param value the parsed JSON
 * @returns true for an atlas manifest
 */
const isAtlasManifest = (value: unknown): value is AtlasSource['manifest'] =>
  typeof value === 'object' &&
  value !== null &&
  'cells' in value &&
  'size' in value;

/**
 * Reads the bundle through the pointer and the manifest.
 * @param indexUrl the pointer's URL
 * @returns what the bundle holds
 */
const readBundle = async (indexUrl: string): Promise<StoryUiBundle> => {
  const index = await fetchJson(indexUrl);
  const relative =
    typeof index === 'object' && index !== null && 'bundles' in index
      ? (index.bundles as Readonly<Record<string, unknown>>)[BUNDLE]
      : undefined;
  if (typeof relative !== 'string') return NONE;
  const manifestUrl = new URL(relative, indexUrl).href;
  const manifest = await fetchJson(manifestUrl);
  const files =
    typeof manifest === 'object' && manifest !== null && 'files' in manifest
      ? (manifest.files as Readonly<Record<string, unknown>>)
      : {};
  /** One listed file's URL, or undefined when the manifest does not list it. */
  const listed = (name: string): string | undefined =>
    files[`${ATLAS_DIR}${name}`] === undefined
      ? undefined
      : new URL(`${ATLAS_DIR}${name}`, manifestUrl).href;
  /** One icon atlas, or undefined. */
  const atlas = async (
    name: StoryAtlasName
  ): Promise<AtlasSource | undefined> => {
    const json = listed(`${name}.json`);
    const url = listed(`${name}.webp`);
    if (json === undefined || url === undefined) return undefined;
    const value = await fetchJson(json);
    return isAtlasManifest(value) ? { manifest: value, url } : undefined;
  };
  /** The glyph fonts, or undefined. */
  const glyphs = async (): Promise<
    ReadonlyMap<string, GlyphFont> | undefined
  > => {
    const json = listed('glyphs.json');
    if (json === undefined) return undefined;
    const response = await fetch(json).catch(() => undefined);
    if (response?.ok !== true) return undefined;
    const fonts = parseGlyphAtlas(
      await response.text(),
      new URL(ATLAS_DIR, manifestUrl).href
    );
    return fonts instanceof Error ? undefined : fonts;
  };
  const [general, weapons, fonts] = await Promise.all([
    atlas('general'),
    atlas('weapons'),
    glyphs()
  ]);
  /** Decodes an image so the first paint already has it. */
  const decode = async (url: string | undefined): Promise<void> => {
    if (url === undefined) return;
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => undefined);
  };
  await Promise.all([decode(general?.url), decode(weapons?.url)]);
  return { general, glyphs: fonts, weapons };
};

/**
 * Loads the bundle once per page; never rejects (a missing folder or a base that points nowhere gives nothing).
 * @returns what the bundle holds
 */
export const loadStoryUiBundle = (): Promise<StoryUiBundle> => {
  pending ??= Promise.resolve()
    .then(() =>
      readBundle(storyAssetsIndexUrl(STORY_ASSETS_BASE, location.href))
    )
    .catch(() => NONE)
    .then((bundle) => {
      loaded = bundle;
      return bundle;
    });
  return pending;
};

/** The placeholders, generated once. */
const PLACEHOLDERS = {
  general: placeholderAtlas('general'),
  weapons: placeholderAtlas('weapons')
} as const;

/**
 * An icon atlas for a story: the bundle's once the preview's loader read it, else the generated placeholder.
 * @param name the atlas
 * @returns the atlas
 */
export const storyAtlas = (name: StoryAtlasName): AtlasSource =>
  loaded[name] ?? PLACEHOLDERS[name];
