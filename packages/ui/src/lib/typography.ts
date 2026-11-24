// spec: docs/specs/ui/components.md#tokens
// The typography roles of the design system (`--game-typo-<role>-*`, utility `typo-<role>`, ADR 0036), as a typed
// list: the `Text` block's `role` variant and the class merger read it. `typography.test.ts` keeps it equal to the
// `@utility typo-*` rules of `@botzin/design-system/theme.css`.

/** Every typography role the design system defines, in the order `theme.css` declares them. */
export const TYPOGRAPHY_ROLES = [
  'body',
  'chat',
  'digital',
  'heading',
  'hud-clock',
  'hud-clock-unit',
  'hud-label',
  'hud-label-strong',
  'hud-score',
  'hud-value',
  'hud-weapon-name',
  'hud-wind',
  'hud-wind-unit',
  'menu-value',
  'menu-value-lg',
  'motd',
  'print',
  'results-row'
] as const;

/** A typography role name, such as `hud-label`. */
export type TypographyRole = (typeof TYPOGRAPHY_ROLES)[number];

const ROLE_SET: ReadonlySet<string> = new Set(TYPOGRAPHY_ROLES);

/**
 * Whether a name is a typography role.
 * @param name the candidate, such as `hud-label`
 * @returns true for a role of `TYPOGRAPHY_ROLES`
 */
export const isTypographyRole = (name: string): name is TypographyRole =>
  ROLE_SET.has(name);
