// spec: docs/specs/ui/components.md#checks
// Test support: the design system's Tailwind bridge as text, so the tests can hold this package's copies (roles, merge
// groups, easings) equal to it. Read only from tests.
import { readFileSync } from 'node:fs';

/** `@botzin/design-system/theme.css`, read once. */
export const THEME_CSS = readFileSync(
  Bun.resolveSync('@botzin/design-system/theme.css', import.meta.dir),
  'utf8'
);

/** `@botzin/design-system/primitive.css`, read once. */
export const PRIMITIVE_CSS = readFileSync(
  Bun.resolveSync('@botzin/design-system/primitive.css', import.meta.dir),
  'utf8'
);

/** `@botzin/design-system/semantic.css`, read once. */
export const SEMANTIC_CSS = readFileSync(
  Bun.resolveSync('@botzin/design-system/semantic.css', import.meta.dir),
  'utf8'
);

/** `@botzin/design-system/synthetic.css`, read once. */
export const SYNTHETIC_CSS = readFileSync(
  Bun.resolveSync('@botzin/design-system/synthetic.css', import.meta.dir),
  'utf8'
);

/**
 * The names a theme namespace of the bridge declares, without the namespace: `--color-game-metal` gives `game-metal`.
 * @param namespace the Tailwind namespace, such as `color` or `text`
 * @returns the names in declaration order
 */
export const themeNames = (namespace: string): readonly string[] =>
  [
    ...THEME_CSS.matchAll(
      new RegExp(`^\\s*--${namespace}-(game-[a-z0-9-]+):`, 'gmu')
    )
  ].map((match) => match[1] ?? '');
