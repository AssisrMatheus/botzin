// spec: docs/specs/ui/components.md#anatomy-of-a-component
// The props shape every block shares: an element's own props, with `class` typed as the class values `cn` takes.
import type { ComponentProps, JSX } from '@solidjs/web';

import type { ClassValue } from './cva.ts';

/** An intrinsic element's props with `class` as `cn`'s class values. */
export type ElementProps<Tag extends keyof JSX.IntrinsicElements> = Omit<
  ComponentProps<Tag>,
  'class'
> & {
  /** Extra classes; a utility here wins over the recipe's for the same property. */
  readonly class?: ClassValue;
};
