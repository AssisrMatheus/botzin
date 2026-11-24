// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { sample } from './SettingsGroups.cases.tsx';
import { SettingsGroups } from './SettingsGroups.tsx';

test('renders the SettingsGroups and its supplied content on both client and server', async () => {
  const view = render(() => <SettingsGroups {...sample} />);
  expect(view.getByRole('group', { name: 'Display' })).toBeInTheDocument();
  expect(
    await checkServerRendering(
      new URL('SettingsGroups.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
