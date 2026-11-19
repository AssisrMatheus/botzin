// spec: docs/specs/ui/components.md#variants-preset-and-theme
// The two base variants (owner, T-403): `preset` on most components ("classic" implemented, "modern" typed and
// reserved) and `theme` on all ("original"). The design system keys its tokens on `data-game-preset` and
// `data-game-theme` roots (ADR 0036): a component only re-roots the tokens when its caller sets the prop; otherwise it
// inherits the nearest root (`GameRoot`), so a screen of components does not re-declare every token on every node:
// each component writes `data-game-preset={props.preset}` and `data-game-theme={props.theme}`, which Solid omits when
// undefined.

/** Every preset name. Only `classic` is implemented; `modern` is reserved so components can carry it before it exists. */
export const GAME_PRESETS = ['classic', 'modern'] as const;

/** Every theme name. */
export const GAME_THEMES = ['original'] as const;

/** A preset name. */
export type GamePreset = (typeof GAME_PRESETS)[number];

/** A theme name. */
export type GameTheme = (typeof GAME_THEMES)[number];

/** The presets with tokens and recipes today. */
export const IMPLEMENTED_PRESETS: readonly GamePreset[] = ['classic'];

/** What the tokens resolve to with no attribute set: the design system's base block. */
export const DEFAULT_PRESET: GamePreset = 'classic';

/** The theme the tokens resolve to with no attribute set. */
export const DEFAULT_THEME: GameTheme = 'original';

/** The variant props of a component that has both. */
export type PresetThemeProps = {
  /** The preset; inherited from the nearest root when left out. `modern` is reserved and renders as `classic` today. */
  readonly preset?: GamePreset;
  /** The theme; inherited from the nearest root when left out. */
  readonly theme?: GameTheme;
};

/** The variant props of a component that has only a theme (one that looks the same in every preset). */
export type ThemeProps = Pick<PresetThemeProps, 'theme'>;

/**
 * The preset to style for: a reserved preset falls back to the base until its tokens and recipes exist.
 * @param preset the preset asked for, or undefined to inherit
 * @returns the implemented preset whose classes apply
 */
export const effectivePreset = (preset: GamePreset | undefined): GamePreset =>
  preset !== undefined && IMPLEMENTED_PRESETS.includes(preset)
    ? preset
    : DEFAULT_PRESET;

/**
 * The `preset` and `theme` entries every recipe spreads into its `variants`. The Classic look is the recipe's `base`;
 * a preset's entry holds only what differs from it, so both are empty until Modern is designed.
 */
export const baseVariants = {
  preset: { classic: '', modern: '' },
  theme: { original: '' }
} as const satisfies {
  readonly preset: Readonly<Record<GamePreset, string>>;
  readonly theme: Readonly<Record<GameTheme, string>>;
};
