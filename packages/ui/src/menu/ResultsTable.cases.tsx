// spec: docs/specs/ui/testing.md#server-rendering
import { ResultsTable, type ResultsTableProps } from './ResultsTable.tsx';

/** Localized sample passed in by the calling screen. */
export const sample = {
  columns: ['Player', 'Points', 'Enemies', 'Bonus', 'Credits'],
  label: 'Results',
  rows: [{ id: 1, name: 'Guest', values: [4, 2, 0, 0] }],
  title: 'Game over'
} as const satisfies ResultsTableProps;
export default {
  /** The initial appearance without client JavaScript. */
  initial: () => <ResultsTable {...sample} />
};
