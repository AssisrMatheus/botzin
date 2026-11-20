// spec: docs/specs/ui/storybook.md#toolbar-globals
// The toolbar's globals: the design system's two base variants (`theme`, `preset`), the locale, the UI scale and the
// team-colour overrides. Pure data: `decorators.tsx` reads the values, `.storybook/preview.tsx` registers them.
import { clampUserScale, userScaleRange } from '@botzin/ui-behaviours/scale';
import {
  GAME_PRESETS,
  GAME_THEMES,
  type GamePreset,
  type GameTheme,
  IMPLEMENTED_PRESETS
} from '@botzin/ui/variants';

import { STORY_LOCALES } from './locale.ts';

/** A toolbar entry: the value the global takes and the label it shows. */
type ToolbarItem = { readonly title: string; readonly value: string };

/** Labels of the locales, in their own language. */
const LOCALE_TITLES: Readonly<Record<string, string>> = {
  en: 'English',
  'pt-BR': 'Português (Brasil)'
};

/**
 * The team-colour overrides the toolbar offers (ADR 0036, `--game-override-color-team-1` and `-2`): `original` sets
 * none, so the tokens' red and white show; the others stand in for a player's choice.
 */
export const TEAM_COLOURS: Readonly<Record<string, string | undefined>> = {
  blue: '#2f6fd0',
  gold: '#d9a521',
  green: '#3fa34d',
  original: undefined
};

/** The user scale multipliers, from the behaviours' range (0.5 to 2 by 0.25). */
export const SCALE_STEPS: readonly number[] = Array.from(
  {
    length:
      Math.round(
        (userScaleRange.max - userScaleRange.min) / userScaleRange.step
      ) + 1
  },
  (_, index) => userScaleRange.min + index * userScaleRange.step
);

/** The values every story starts with. */
export const INITIAL_GLOBALS = {
  glyphs: 'original',
  locale: 'en',
  preset: 'classic',
  scale: '1',
  team1: 'original',
  team2: 'original',
  theme: 'original'
} as const;

/**
 * A preset's toolbar label; a reserved preset says it renders as Classic until it is designed.
 * @param preset the preset
 * @returns the label
 */
const presetTitle = (preset: GamePreset): string =>
  IMPLEMENTED_PRESETS.includes(preset)
    ? preset
    : `${preset} (reserved, renders classic)`;

/**
 * One toolbar global.
 * @param title the toolbar label
 * @param icon a Storybook icon name, kept as its literal type
 * @param items the values
 * @returns the global type
 */
const toolbar = <const Icon extends string>(
  title: string,
  icon: Icon,
  items: readonly ToolbarItem[]
) => ({
  description: title,
  toolbar: { dynamicTitle: true, icon, items: [...items], title }
});

/** The team colour items. */
const teamItems: readonly ToolbarItem[] = Object.keys(TEAM_COLOURS).map(
  (name) => ({ title: name, value: name })
);

/** The globals the toolbar shows. */
export const GLOBAL_TYPES = {
  // T-422, T-424, T-427: `original` (the default) draws HUD digits from the original's bitmap fonts where a story offers
  // it, read from the released assets the app's `public/assets/` holds (`asset-pack push`; `assets-base.ts`); without
  // them, and with `vector`, the digits are vector text.
  glyphs: toolbar('Digit glyphs', 'eye', [
    { title: "original's bitmap fonts (public/assets)", value: 'original' },
    { title: 'vector', value: 'vector' }
  ]),
  locale: toolbar(
    'Locale',
    'globe',
    STORY_LOCALES.map((locale) => ({
      title: LOCALE_TITLES[locale] ?? locale,
      value: locale
    }))
  ),
  preset: toolbar(
    'Preset',
    'component',
    GAME_PRESETS.map((preset) => ({
      title: presetTitle(preset),
      value: preset
    }))
  ),
  scale: toolbar(
    'UI scale',
    'zoom',
    SCALE_STEPS.map((step) => ({
      title: `${String(step)}x`,
      value: String(step)
    }))
  ),
  team1: toolbar('Team 1 colour', 'paintbrush', teamItems),
  team2: toolbar('Team 2 colour', 'paintbrush', teamItems),
  theme: toolbar(
    'Theme',
    'mirror',
    GAME_THEMES.map((theme) => ({ title: theme, value: theme }))
  )
};

/**
 * The preset a toolbar value selects; anything unknown selects Classic.
 * @param value the `preset` global
 * @returns the preset
 */
export const presetOf = (value: unknown): GamePreset =>
  GAME_PRESETS.find((preset) => preset === value) ?? 'classic';

/**
 * The theme a toolbar value selects; anything unknown selects the original theme.
 * @param value the `theme` global
 * @returns the theme
 */
export const themeOf = (value: unknown): GameTheme =>
  GAME_THEMES.find((theme) => theme === value) ?? 'original';

/**
 * The user scale multiplier a toolbar value selects, clamped onto the behaviours' range.
 * @param value the `scale` global
 * @returns the multiplier
 */
export const userScaleOf = (value: unknown): number =>
  clampUserScale(typeof value === 'string' ? Number(value) : value);

/**
 * The override colour a team toolbar value selects, or undefined to keep the tokens' colour.
 * @param value the `team1` or `team2` global
 * @returns the colour
 */
export const teamColourOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? TEAM_COLOURS[value] : undefined;
