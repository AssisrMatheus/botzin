import { describe, expect, test } from 'bun:test';

import { cn, cva } from './cva.ts';
import { themeNames } from './theme-source.ts';
import { isTypographyRole } from './typography.ts';

// spec: docs/specs/ui/components.md#class-names-cva-and-tailwind-merge
describe('cn', () => {
  test('keeps a font size and a colour that share the text- prefix', () => {
    expect(cn('text-game-hud-label', 'text-game-score-team-1-fg')).toBe(
      'text-game-hud-label text-game-score-team-1-fg'
    );
  });

  test('the later of two colours, sizes, fonts, shadows, radii and eases wins', () => {
    expect(cn('text-game-fg-accent', 'text-game-fg-chat')).toBe(
      'text-game-fg-chat'
    );
    expect(cn('text-game-hud-label', 'text-game-chat')).toBe('text-game-chat');
    expect(cn('font-game-hud-label', 'font-game-chat')).toBe('font-game-chat');
    expect(cn('shadow-game-display', 'shadow-game-display-active')).toBe(
      'shadow-game-display-active'
    );
    expect(cn('rounded-game-panel', 'rounded-game-none')).toBe(
      'rounded-game-none'
    );
    expect(cn('ease-game-linear', 'ease-pui-out-quad')).toBe(
      'ease-pui-out-quad'
    );
    expect(cn('bg-game-metal', 'bg-game-slot')).toBe('bg-game-slot');
  });

  test('a typography bundle and the font utilities override each other in order', () => {
    expect(cn('typo-hud-label', 'text-game-chat')).toBe(
      'typo-hud-label text-game-chat'
    );
    expect(cn('text-game-chat', 'typo-hud-label')).toBe('typo-hud-label');
  });

  test('joins arrays and conditional objects the clsx way', () => {
    expect(cn(['p-1', { hidden: false, 'p-2': true }], undefined, 'm-1')).toBe(
      'p-2 m-1'
    );
  });

  test('every colour of the bridge reads as a colour, every size as a size', () => {
    for (const colour of themeNames('color')) {
      expect(isTypographyRole(colour.slice('game-'.length))).toBe(false);
      expect(cn(`text-${colour}`, 'text-game-fg-default')).toBe(
        'text-game-fg-default'
      );
      expect(cn(`text-${colour}`, 'text-game-hud-label')).toBe(
        `text-${colour} text-game-hud-label`
      );
    }
    for (const size of themeNames('text')) {
      expect(cn(`text-${size}`, 'text-game-body')).toBe('text-game-body');
      expect(cn(`text-${size}`, 'text-game-fg-default')).toBe(
        `text-${size} text-game-fg-default`
      );
    }
    for (const font of themeNames('font')) {
      expect(cn(`font-${font}`, 'font-game-body')).toBe('font-game-body');
    }
    for (const shadow of themeNames('shadow')) {
      expect(cn(`shadow-${shadow}`, 'shadow-game-display')).toBe(
        'shadow-game-display'
      );
    }
    for (const radius of themeNames('radius')) {
      expect(cn(`rounded-${radius}`, 'rounded-game-none')).toBe(
        'rounded-game-none'
      );
    }
    for (const ease of themeNames('ease')) {
      expect(cn(`ease-${ease}`, 'ease-game-linear')).toBe('ease-game-linear');
    }
  });
});

describe('cva', () => {
  const recipe = cva({
    base: 'p-1 text-game-fg-default',
    defaultVariants: { tone: 'plain' },
    variants: { tone: { accent: 'text-game-fg-accent', plain: '' } }
  });

  test('a variant overrides the base, and a caller class overrides both', () => {
    expect(recipe()).toBe('p-1 text-game-fg-default');
    expect(recipe({ tone: 'accent' })).toBe('p-1 text-game-fg-accent');
    expect(recipe({ class: 'p-2 text-game-fg-chat', tone: 'accent' })).toBe(
      'p-2 text-game-fg-chat'
    );
  });
});
