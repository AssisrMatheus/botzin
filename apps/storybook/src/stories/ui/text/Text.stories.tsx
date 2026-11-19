// spec: docs/specs/ui/storybook.md#story-files
import { Bar } from '@botzin/ui/bar';
import { Display } from '@botzin/ui/display';
import { Text, type TextTone } from '@botzin/ui/text';
import { TYPOGRAPHY_ROLES } from '@botzin/ui/typography';
import { For } from 'solid-js';

import preview from '#storybook/preview';

import { Gallery, Row } from '../../support.tsx';

/** Every foreground tone (`text.recipe.ts`). */
const TONES: readonly TextTone[] = [
  'inherit',
  'default',
  'accent',
  'accent-strong',
  'chat',
  'display',
  'display-dim',
  'inverse',
  'label',
  'message',
  'muted',
  'team-1',
  'team-2'
];

const meta = preview.meta({
  args: {
    as: 'span',
    children: 'red team 12',
    effect: 'none',
    role: 'body',
    tone: 'default',
    trim: false
  },
  argTypes: {
    as: { control: 'inline-radio', options: ['span', 'p', 'div'] },
    effect: { control: 'inline-radio', options: ['none', 'drop', 'emboss'] },
    role: { control: 'select', options: [...TYPOGRAPHY_ROLES] },
    tone: { control: 'select', options: [...TONES] },
    trim: { control: 'boolean' }
  },
  component: Text,
  /** Draws the text on a top bar section. */
  render: (args) => (
    <Bar class="flex h-40 w-200 items-center px-4">
      <Text {...args} />
    </Bar>
  ),
  title: 'Blocks/Text'
});

/** Live, localized text in one typography role: never text baked into an image. Pick a role and tone in Controls. */
export const Default = meta.story({});

/** Every typography role the design system measured from the original, in order. */
export const Roles = meta.story({
  /** Draws one row per typography role. */
  render: (args) => (
    <Gallery>
      <For each={TYPOGRAPHY_ROLES}>
        {(role) => (
          <Row label={role}>
            <Text {...args} role={role} />
          </Row>
        )}
      </For>
    </Gallery>
  )
});

/** Every foreground tone, on a display so the light tones show. */
export const Tones = meta.story({
  /** Draws one row per tone on a display. */
  render: (args) => (
    <Display class="grid gap-2 p-4">
      <For each={TONES}>
        {(tone) => (
          <Row label={tone}>
            <Text {...args} tone={tone} />
          </Row>
        )}
      </For>
    </Display>
  )
});

/** The engraved emboss of the labels on metal. */
export const Emboss = meta.story({
  args: { effect: 'emboss', role: 'hud-label', tone: 'label' }
});

/** The 1-unit black drop shadow some profiles ask for. */
export const Drop = meta.story({ args: { effect: 'drop', role: 'hud-score' } });

/** The line box trimmed to the ink, to place a label by its measured ink box. */
export const Trim = meta.story({ args: { role: 'hud-label', trim: true } });
