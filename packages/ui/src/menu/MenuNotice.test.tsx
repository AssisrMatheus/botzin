// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { sample } from './MenuNotice.cases.tsx';
import { MenuNotice } from './MenuNotice.tsx';

test('renders the MenuNotice and its supplied content on both client and server', async () => {
  const view = render(() => <MenuNotice {...sample} />);
  expect(view.getByRole('dialog', { name: 'Leave room?' })).toBeInTheDocument();
  expect(
    await checkServerRendering(new URL('MenuNotice.cases.tsx', import.meta.url))
  ).toEqual(['initial']);
});
