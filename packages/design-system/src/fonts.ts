// spec: docs/specs/ui/design-system.md#fonts
// The fonts the design system's typography roles name. The files stay in `@botzin/fonts`; this map tells the app
// which file to declare in `@font-face` for each family the tokens use. Declaring them is the app's decision, after
// the licence check `packages/fonts/README.md` asks for (several originals forbid redistribution).

/** One font family a typography role names. */
export type GameFont = {
  /** The open-licence alternative the token's fallback names, or `undefined` (`docs/fonts/sources.md`). */
  readonly alternative:
    undefined | { readonly family: string; readonly file: string };
  /** The family name the tokens use (`--game-primitive-font-*`) and the app's `@font-face` must declare. */
  readonly family: string;
  /** The profile `fontType` the original names (`customProfiles.cs`, `docs/fonts/usage.md`). */
  readonly fontType: string;
  /** The original file, as an `@botzin/fonts` import specifier, or `undefined` when the package holds none. */
  readonly original: string | undefined;
};

/** Every family the typography roles use, keyed like the primitive (`--game-primitive-font-<key>`). */
export const GAME_FONTS = {
  '04b-03': {
    alternative: {
      family: 'Tiny5',
      file: '@botzin/fonts/alternatives/tiny5/Tiny5[BLED,JITT,ROND,wdth,wght].ttf'
    },
    family: '04b03',
    fontType: '04B_03',
    original: '@botzin/fonts/original/04b03/04B_03__.TTF'
  },
  arial: {
    alternative: {
      family: 'Arimo',
      file: '@botzin/fonts/alternatives/arimo/Arimo[wght].ttf'
    },
    family: 'Arial',
    fontType: 'Arial',
    original: '@botzin/fonts/original/ms-corefonts/Arial.TTF'
  },
  'ds-digital': {
    alternative: {
      family: 'DSEG7 Classic',
      file: '@botzin/fonts/alternatives/dseg/DSEG7Classic-Regular.ttf'
    },
    family: 'DS-Digital',
    fontType: 'DS-Digital',
    original: '@botzin/fonts/original/ds-digital/DS-DIGI.TTF'
  },
  'fff-galaxy': {
    alternative: {
      family: 'Silkscreen',
      file: '@botzin/fonts/alternatives/silkscreen/Silkscreen-Bold.ttf'
    },
    family: 'FFF Galaxy',
    fontType: 'FFF Galaxy Bold',
    original: '@botzin/fonts/original/fff-galaxy/FFFGALAX.TTF'
  },
  impact: {
    alternative: {
      family: 'Anton',
      file: '@botzin/fonts/alternatives/anton/Anton-Regular.ttf'
    },
    family: 'Impact',
    fontType: 'Impact',
    original: '@botzin/fonts/original/ms-corefonts/Impact.TTF'
  },
  'lucida-console': {
    alternative: undefined,
    family: 'Lucida Console',
    fontType: 'Lucida Console',
    original: '@botzin/fonts/original/ms-lucida/lucon.ttf'
  },
  ozone: {
    alternative: {
      family: 'Doto',
      file: '@botzin/fonts/alternatives/doto/Doto[ROND,wght].ttf'
    },
    family: 'Ozone',
    fontType: 'Ozone',
    original: '@botzin/fonts/original/ozone/Ozone.ttf'
  },
  'pixel-ex': {
    alternative: {
      family: 'Pixelify Sans',
      file: '@botzin/fonts/alternatives/pixelifysans/PixelifySans[wght].ttf'
    },
    family: 'Pixel Ex New',
    fontType: 'Pixel Ex New',
    original: '@botzin/fonts/original/pixel-ex/PixelEx.ttf'
  },
  tahoma: {
    alternative: undefined,
    family: 'Tahoma',
    fontType: 'Tahoma',
    original: '@botzin/fonts/original/ms-tahoma/tahoma.ttf'
  }
} as const satisfies Record<string, GameFont>;

/** A key of {@link GAME_FONTS}. */
export type GameFontKey = keyof typeof GAME_FONTS;
