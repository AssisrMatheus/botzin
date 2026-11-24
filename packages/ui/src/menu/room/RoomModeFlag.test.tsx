// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { RoomModeFlag } from './RoomModeFlag.tsx';
test('RoomModeFlag renders its original room state', async () => {
  const view = renderGame(() => (
    <RoomModeFlag label="Sandbox mode" mode="sandbox" />
  ));
  expect(view.getByRole('status')).toHaveTextContent('Sandbox mode');
  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(
      new URL('RoomModeFlag.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
