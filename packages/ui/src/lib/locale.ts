// spec: docs/specs/ui/hud.md#geometry
// ADR 0044: the language whose bars the HUD elements follow. Each build of the original draws its own bars and places
// its baked labels on them (English `lang/en-us/`, PT-BR `originals/game-pt-br/lang/pt-br/`), so an element reads the
// locale to pick that language's measured places (`@botzin/design-system/components` `locales`). The app provides the
// page's locale once, as it provides its messages; Storybook provides its toolbar locale. Without a provider: English.
import type { HudLocale } from '@botzin/design-system/components';

import { createContext } from 'solid-js';

/** A reader of the current locale: the game's is fixed per page, Storybook's follows its toolbar. */
export type LocaleReader = () => string;

/** The locale the elements below follow; a function, so a story's toolbar can switch it in place. */
export const LocaleContext = createContext<LocaleReader>(() => 'en');

/**
 * The bar edition of a locale: Portuguese for any `pt` locale, English otherwise.
 * @param locale a BCP 47 tag
 * @returns the HUD locale whose bars apply
 */
export const hudLocale = (locale: string): HudLocale =>
  locale.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
