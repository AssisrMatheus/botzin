// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { FitLabel } from './FitLabel.tsx';

test('the complete caption renders on both client and server', async () => {
  const view = render(() => <FitLabel text="Lança granadas" />);
  expect(view.getByText('Lança granadas')).toBeInTheDocument();
  expect(
    await checkServerRendering(new URL('FitLabel.cases.tsx', import.meta.url))
  ).toEqual(['initial']);
});
