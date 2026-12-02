// spec: docs/specs/ui/storybook.md#story-files
import { PointerHint, type PointerHintProps } from '@botzin/ui/menu/inventory';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { hint: 'Attack 30 · Range 25m · Weight 1' },
  component: PointerHint,
  /** Hover or focus the weapon name to read the hint. */
  render: (args: PointerHintProps) => (
    <PointerHint {...args}>Assault rifle</PointerHint>
  ),
  title: 'Blocks/PointerHint'
});

/** The hint tracks the pointer over the control. */
export const Default = meta.story({});
