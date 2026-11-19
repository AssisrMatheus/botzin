// spec: docs/specs/ui/storybook.md#story-files
import { Display } from '@botzin/ui/display';
import { GameRoot } from '@botzin/ui/root';
import { Text } from '@botzin/ui/text';
import { GAME_PRESETS, GAME_THEMES } from '@botzin/ui/variants';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { preset: 'classic', theme: 'original' },
  argTypes: {
    preset: { control: 'inline-radio', options: [...GAME_PRESETS] },
    theme: { control: 'inline-radio', options: [...GAME_THEMES] }
  },
  component: GameRoot,
  /** Draws a root holding a display, so the theme, preset and unit grid show. */
  render: (args) => (
    <GameRoot {...args}>
      <Display class="h-17 w-40 p-2">
        <Text role="hud-value">17</Text>
      </Display>
    </GameRoot>
  ),
  title: 'Blocks/GameRoot'
});

/**
 * The root every screen of components sits in: it carries the theme and preset the tokens key on, and makes one
 * spacing step one unit of the 800x600 frame, so `h-17` above is 17 units.
 */
export const Classic = meta.story({});

/** `modern` is reserved: it is accepted everywhere and renders as Classic until the Modern preset is designed. */
export const ModernReserved = meta.story({ args: { preset: 'modern' } });
