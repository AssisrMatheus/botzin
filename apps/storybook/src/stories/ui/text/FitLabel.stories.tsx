// spec: docs/specs/ui/storybook.md#story-files
import { Button } from '@botzin/ui/button';
import { FitLabel, type FitLabelProps } from '@botzin/ui/text';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { text: 'Ready' },
  component: FitLabel,
  /** Match the width of a classic menu tab. */
  render: (args: FitLabelProps) => (
    <Button class="w-69">
      <FitLabel {...args} />
    </Button>
  ),
  title: 'Blocks/FitLabel'
});
/** A short caption retains the original font size. */
export const Default = meta.story({});
/** A long localized caption shares the same slot. */
export const LongCaption = meta.story({
  args: { text: 'Equipamentos de engenharia' }
});
