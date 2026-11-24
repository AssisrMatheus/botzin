import { SettingsGroups, type SettingsGroupsProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';
const meta = preview.meta({
  args: {
    /** Shows the identifier for the sample display setting. */
    Field: (props: { readonly row: { id: string } }) => (
      <span>{props.row.id}</span>
    ),
    groups: [{ controls: [{ id: 'targetFps' }], name: 'Display' }],
    label: 'More settings'
  },
  component: SettingsGroups,
  /** Shows the component with localized sample data. */
  render: (args: SettingsGroupsProps<{ id: string }>) => (
    <div class="relative h-600 w-800">
      <SettingsGroups {...args} />
    </div>
  ),
  title: 'Blocks/SettingsGroups'
});
/** The default screen state. */
export const Default = meta.story({});
