// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { sample } from './ResultsTable.cases.tsx';
import { ResultsTable } from './ResultsTable.tsx';

test('renders the localized ResultsTable on both client and server', async () => {
  const view = render(() => <ResultsTable {...sample} />);
  expect(view.getByRole('dialog', { name: 'Results' })).toBeInTheDocument();
  expect(
    await checkServerRendering(
      new URL('ResultsTable.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
