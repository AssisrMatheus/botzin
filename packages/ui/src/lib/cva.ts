// spec: docs/specs/ui/components.md#class-names-cva-and-tailwind-merge
// The one `cva` configuration every component recipe uses (owner, T-403: `cva@beta` with tailwind-merge and cva's own
// clsx). cva's `cx` joins the authored values the clsx way; `mergeGameClasses` then resolves conflicts, so a class a
// caller passes wins over the recipe's class for the same property.
import { type ClassValue, cx as join } from 'cva';
import { defineConfig } from 'cva/config';

import { mergeGameClasses } from './merge.ts';

/**
 * Joins class values (strings, arrays, `{ class: condition }` objects) and merges conflicting Tailwind utilities, the
 * last one winning.
 * @param inputs the class values, in order of precedence
 * @returns one class string
 */
export const cn = (...inputs: ClassValue[]): string =>
  mergeGameClasses(join(...inputs));

/** `cva` and `cx` bound to `cn`: the recipe factory and the joiner every component uses. */
export const { cva, cx } = defineConfig({ cx: cn });

export type { ClassValue, VariantProps } from 'cva';
