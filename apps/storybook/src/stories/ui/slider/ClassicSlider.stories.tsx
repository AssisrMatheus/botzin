import { ClassicSlider, type ClassicSliderProps } from '@botzin/ui/slider';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

const meta = preview.meta({
  args: { defaultValue: 60, label: 'Target FPS', max: 240, min: 30, step: 1 },
  component: ClassicSlider,
  /** Keeps the original-sized track and value readout together. */
  render: (args: ClassicSliderProps) => (
    <div class="w-156">
      <ClassicSlider {...args} />
    </div>
  ),
  title: 'Blocks/ClassicSlider'
});

/** A scalar setting with its current reading. */
export const Single = meta.story({});
/** A pair of adjustable bounds. */
export const Interval = meta.story({
  args: {
    defaultValue: [45, 90],
    label: 'Limits',
    rangeLabels: ['Minimum', 'Maximum']
  }
});
/** A locked setting. */
export const Disabled = meta.story({ args: { disabled: true } });
