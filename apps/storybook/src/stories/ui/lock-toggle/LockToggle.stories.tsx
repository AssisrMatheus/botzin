// spec: docs/specs/ui/storybook.md#story-files
import { LockToggle } from '@botzin/ui/lock-toggle';

import preview from '#storybook/preview';

import { Gallery, Row } from '../../support.tsx';

const meta = preview.meta({
  args: { 'aria-label': 'Password', disabled: false },
  argTypes: { disabled: { control: 'boolean' } },
  component: LockToggle,
  /** Draws the lock toggle. */
  render: (args) => <LockToggle {...args} />,
  title: 'Blocks/LockToggle'
});

/** Off: the open grey padlock (`menu/common/popup/b03_n.png`). Hovering it draws the closed gold padlock (`b03_h.png`). */
export const Unset = meta.story({});

/** Pressed or on: the closed gold padlock (`b03_d.png`, identical to `_h`); shown here through `aria-pressed`. */
export const Set = meta.story({ args: { 'aria-pressed': 'true' } });

/** Inactive: the original has no `_i` art, so it keeps the open grey padlock and ignores presses. */
export const Disabled = meta.story({ args: { disabled: true } });

/** Rest and set side by side; hover and press draw the set art. */
export const States = meta.story({
  /** Draws each state. */
  render: () => (
    <Gallery>
      <Row label="unset">
        <LockToggle aria-label="Password off" />
      </Row>
      <Row label="set (also hover and press)">
        <LockToggle aria-label="Password on" aria-pressed="true" />
      </Row>
      <Row label="disabled">
        <LockToggle aria-label="Password inactive" disabled />
      </Row>
    </Gallery>
  )
});
