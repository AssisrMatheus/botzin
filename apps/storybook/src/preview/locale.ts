// spec: docs/specs/ui/storybook.md#locale
// The stories' locale: the toolbar's `locale` global, held in one signal that Paraglide's `getLocale` reads. A message
// rendered in a tracking scope (a component's JSX, through `resolveText`) reads the signal, so switching the toolbar
// re-renders every visible string in place, with no reload and no remount. The game sets its locale once per page
// (ADR 0033); Storybook is the one place it changes at run time, and only here.
import { createSignal } from 'solid-js';

import {
  baseLocale,
  isLocale,
  type Locale,
  locales,
  overwriteGetLocale
} from '../../__generated__/paraglide/runtime.js';

/** Every locale the toolbar offers, base locale first. */
export const STORY_LOCALES: readonly Locale[] = locales;

const [storyLocale, setStoryLocale] = createSignal<Locale>(baseLocale);

overwriteGetLocale(() => storyLocale());

/** The locale the stories render in. */
export { storyLocale };

/**
 * Selects the stories' locale from an untrusted toolbar value; anything that is not a locale selects the base locale.
 * Call it from an effect's apply or a handler (Solid 2 forbids writes from a computation).
 * @param value the toolbar's `locale` global
 */
export const selectStoryLocale = (value: unknown): void => {
  setStoryLocale(isLocale(value) ? value : baseLocale);
};
