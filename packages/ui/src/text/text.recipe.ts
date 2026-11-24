// spec: docs/specs/ui/design-system.md#labels
// Text: live, localized text in one of the measured typography roles (never text baked into an image, owner T-403).
// `tone` picks a foreground token, `effect` the original's text effects (a 1-unit black drop shadow where a profile
// asks for one, the engraved emboss of the labels on metal). `trim` trims the line box to the ink (cap height to
// baseline), so a label placed by its measured ink box lands where the original's pixels are; browsers without
// `text-box` keep the full line box.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The text's classes. */
export const textRecipe = cva({
  base: 'm-0',
  defaultVariants: {
    effect: 'none',
    preset: 'classic',
    role: 'body',
    theme: 'original',
    tone: 'inherit',
    trim: false
  },
  variants: {
    ...baseVariants,
    effect: {
      drop: '[text-shadow:var(--game-text-shadow-drop)]',
      emboss: '[text-shadow:var(--game-text-shadow-emboss)]',
      none: '[text-shadow:var(--game-text-shadow-none)]'
    },
    role: {
      body: 'typo-body',
      chat: 'typo-chat',
      digital: 'typo-digital',
      heading: 'typo-heading',
      'hud-clock': 'typo-hud-clock',
      'hud-clock-unit': 'typo-hud-clock-unit',
      'hud-label': 'typo-hud-label',
      'hud-label-strong': 'typo-hud-label-strong',
      'hud-score': 'typo-hud-score',
      'hud-value': 'typo-hud-value',
      'hud-weapon-name': 'typo-hud-weapon-name',
      'hud-wind': 'typo-hud-wind',
      'hud-wind-unit': 'typo-hud-wind-unit',
      'menu-value': 'typo-menu-value',
      'menu-value-lg': 'typo-menu-value-lg',
      motd: 'typo-motd',
      print: 'typo-print',
      'results-row': 'typo-results-row'
    },
    tone: {
      accent: 'text-game-fg-accent',
      'accent-strong': 'text-game-fg-accent-strong',
      chat: 'text-game-fg-chat',
      default: 'text-game-fg-default',
      display: 'text-game-fg-display',
      'display-dim': 'text-game-fg-display-dim',
      inherit: '',
      inverse: 'text-game-fg-inverse',
      label: 'text-game-fg-label',
      message: 'text-game-fg-message',
      muted: 'text-game-fg-muted',
      'team-1': 'text-game-team-1',
      'team-2': 'text-game-team-2'
    },
    trim: {
      false: '',
      true: '[text-box:trim-both_cap_alphabetic]'
    }
  }
});
