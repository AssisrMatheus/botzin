// spec: docs/specs/ui/storybook.md#story-files
import { Button } from '@botzin/ui/button';

import preview from '#storybook/preview';

import { hoverPreview } from '../../support.tsx';

const meta = preview.meta({
  args: { children: 'OK', disabled: false, size: 'md' },
  argTypes: {
    disabled: { control: 'boolean' },
    size: { control: 'inline-radio', options: ['md', 'sm'] }
  },
  component: Button,
  /** Draws the button. */
  render: (args) => <Button {...args} />,
  title: 'Blocks/Button'
});

/** The menus' silver button, 22 units high: the default action button. */
export const Default = meta.story({});

/** The 19-unit button, for steppers and tight rows. */
export const Small = meta.story({ args: { size: 'sm' } });

/** The hover face (blue text), forced with the same utility the button applies on hover. */
export const Hover = meta.story({ args: { class: hoverPreview } });

/** Inactive: grey text, and it stays focusable so its name can still be read. */
export const Disabled = meta.story({ args: { disabled: true } });
