// spec: docs/specs/ui/design-system.md#icon-atlases
// Pictorial art (icons, weapon pictures) is the one thing the port draws from the original's images, packed into
// one atlas per context (owner, T-403). Surfaces, frames and labels never come from an atlas. `atlases.json` is the
// data the asset pipeline reads to build each atlas; this module types it and turns a built manifest into the CSS
// that shows one icon on a real element, sized in layer units so the Classic scale layer scales it (ADR 0035).

import atlasData from './atlases.json' with { type: 'json' };

/** One cropped member of an atlas. */
export type AtlasMember = {
  /** Colour to key out to transparency (the surface the icon sat on), or `null` to keep the pixels as they are. */
  readonly keyOut: null | string;
  /** The icon's name in the manifest. */
  readonly name: string;
  /** The crop in the source image. */
  readonly rect: Rect;
  /** The source image, relative to the install root (`originals/game/`). */
  readonly source: string;
  /** The component that shows it. */
  readonly usedBy: string;
};

/** A per-item crop rule: `{item}` in `source` is replaced by each item. */
export type AtlasPattern = {
  readonly keyOut: null | string;
  readonly rect: Rect;
  readonly source: string;
};

/** The atlas specs as the asset pipeline reads them. */
export type AtlasSpecs = {
  readonly general: { readonly members: readonly AtlasMember[] };
  readonly weapons: {
    /** Each item of `base/client/ui/weapons/` and the states the install has a picture for. */
    readonly items: Readonly<Record<string, readonly WeaponState[]>>;
    readonly pattern: Readonly<Record<WeaponState, AtlasPattern>>;
    readonly usedBy: string;
  };
};

/** `[x, y, width, height]` in source or atlas pixels. */
export type Rect = readonly [number, number, number, number];

/** A weapon picture's state: the tray's idle (`_n`) and mounted (`_d`) pictures, and the crosshair (`_ch`). */
export type WeaponState = 'crosshair' | 'idle' | 'mounted';

/** Checks that a JSON rect holds four numbers. */
const toRect = (value: readonly number[]): Rect => {
  const [x, y, width, height] = value;
  if (
    value.length !== 4 ||
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined
  ) {
    throw new Error(
      `atlases.json: a rect needs four numbers, got [${value.join(', ')}]`
    );
  }
  return [x, y, width, height];
};

/** Checks a weapon state name from the JSON. */
const toState = (value: string): WeaponState => {
  if (value === 'idle' || value === 'mounted' || value === 'crosshair')
    return value;
  throw new Error(`atlases.json: unknown weapon state ${value}`);
};

/** Types one per-item crop rule from the JSON. */
const toPattern = (value: {
  keyOut: null | string;
  rect: readonly number[];
  source: string;
}): AtlasPattern => ({
  keyOut: value.keyOut,
  rect: toRect(value.rect),
  source: value.source
});

/** The atlas specs (`atlases.json`), with every rect checked to hold four numbers. */
export const GAME_ATLASES: AtlasSpecs = {
  general: {
    members: atlasData.atlases.general.members.map((member) => ({
      ...member,
      rect: toRect(member.rect)
    }))
  },
  weapons: {
    items: Object.fromEntries(
      Object.entries(atlasData.atlases.weapons.items).map(([item, states]) => [
        item,
        states.map(toState)
      ])
    ),
    pattern: {
      crosshair: toPattern(atlasData.atlases.weapons.pattern.crosshair),
      idle: toPattern(atlasData.atlases.weapons.pattern.idle),
      mounted: toPattern(atlasData.atlases.weapons.pattern.mounted)
    },
    usedBy: atlasData.atlases.weapons.usedBy
  }
};

/** What the pipeline writes next to each atlas image: the image's size and each icon's rectangle in it. */
export type AtlasManifest = {
  /** Icon name to its rectangle in the atlas image. Weapon icons are named `<item>-<state>`. */
  readonly cells: Readonly<Record<string, Rect>>;
  /** The atlas image's size in pixels. */
  readonly size: readonly [number, number];
};

/** The manifest name of a weapon icon. */
export const weaponIconName = (item: string, state: WeaponState): string =>
  `${item.toLowerCase()}-${state}`;

/** Every icon a built atlas must hold, in spec order (the pipeline's checklist and the tests' oracle). */
export const atlasMemberNames = (
  atlas: keyof AtlasSpecs
): readonly string[] => {
  if (atlas === 'general')
    return GAME_ATLASES.general.members.map((member) => member.name);
  return Object.entries(GAME_ATLASES.weapons.items).flatMap(([item, states]) =>
    states.map((state) => weaponIconName(item, state))
  );
};

/** A length in layer units (authored pixels of the 800x600 frame). */
const units = (pixels: number): string =>
  `calc(${String(pixels)} * var(--game-space-unit))`;

/**
 * The CSS for one icon on a real element: its box, the atlas as a background, and the offset of its cell, all in
 * layer units. Returns `undefined` when the manifest has no such icon.
 */
export const atlasIconStyle = (
  manifest: AtlasManifest,
  url: string,
  name: string
): Readonly<Record<string, string>> | undefined => {
  const cell = manifest.cells[name];
  if (cell === undefined) return undefined;
  const [x, y, width, height] = cell;
  return {
    'background-image': `url(${JSON.stringify(url)})`,
    'background-position': `${units(-x)} ${units(-y)}`,
    'background-repeat': 'no-repeat',
    'background-size': `${units(manifest.size[0])} ${units(manifest.size[1])}`,
    height: units(height),
    'image-rendering': 'var(--game-rendering-icon)',
    width: units(width)
  };
};
