// spec: docs/specs/ui/storybook.md#story-files
import { Display, type DisplayFace } from '@botzin/ui/display';
import { Text } from '@botzin/ui/text';
import { For } from 'solid-js';

import preview from '#storybook/preview';

import { Gallery, Row } from '../../support.tsx';

/** Every face the design system defines (`display.recipe.ts`). */
const FACES: readonly DisplayFace[] = [
  'default',
  'active',
  'bright',
  'deep',
  'input',
  'light',
  'lobby',
  'meter',
  'meter-light',
  'soft',
  'tab'
];

const meta = preview.meta({
  args: { class: 'h-23 w-58 p-2', face: 'default' },
  argTypes: {
    face: { control: 'select', options: [...FACES] }
  },
  component: Display,
  /** Draws the display with a value on it. */
  render: (args) => (
    <Display {...args}>
      <Text role="hud-value">12</Text>
    </Display>
  ),
  title: 'Blocks/Display'
});

/** The blue screen set into the metal, with its three inset rings and the indigo glow. Pick a face in Controls. */
export const Default = meta.story({});

/** The lime face of a mounted slot: the face and the rings both change. */
export const Active = meta.story({ args: { face: 'active' } });

/** Every face side by side, as each HUD display uses one; compare them before choosing a face for a new element. */
export const Faces = meta.story({
  /** Draws one row per face. */
  render: (args) => (
    <Gallery>
      <For each={FACES}>
        {(face) => (
          <Row label={face}>
            <Display {...args} face={face}>
              <Text role="hud-value">12</Text>
            </Display>
          </Row>
        )}
      </For>
    </Gallery>
  )
});
