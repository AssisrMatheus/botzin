import { MenuNotice, type MenuNoticeProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';
const meta = preview.meta({
  args: {
    closeLabel: 'Close',
    label: 'Leave room?',
    /** Leaves the example mounted after confirmation. */
    onAccept: () => undefined,
    primary: 'Leave',
    secondary: 'Cancel'
  },
  component: MenuNotice,
  /** Shows the component with localized sample data. */
  render: (args: MenuNoticeProps) => (
    <div class="relative h-600 w-800">
      <MenuNotice {...args} />
    </div>
  ),
  title: 'Blocks/MenuNotice'
});
/** The default screen state. */
export const Default = meta.story({});
