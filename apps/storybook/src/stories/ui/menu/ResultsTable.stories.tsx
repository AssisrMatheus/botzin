import { ResultsTable, type ResultsTableProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    columns: ['Player', 'Points', 'Enemies', 'Bonus', 'Credits'],
    label: 'Results',
    rows: [{ id: 1, name: 'Guest', values: [4, 2, 0, 0] }],
    title: 'Game over'
  } as const,
  component: ResultsTable,
  /** The original channel reserves a fixed slot for the portrait. */
  render: (args: ResultsTableProps) => <ResultsTable {...args} />,
  title: 'Blocks/ResultsTable'
});
/** Default presentation. */
export const Default = meta.story({});
/** An alternative state of the same control. */
export const Empty = meta.story({ args: { rows: [] } });
