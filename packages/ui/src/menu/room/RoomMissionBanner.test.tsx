// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { roomMissionArt } from './room-fixtures.ts';
import { RoomMissionBanner } from './RoomMissionBanner.tsx';
test('RoomMissionBanner renders its original room state', async () => {
  const view = renderGame(() => (
    <RoomMissionBanner
      alt="Brave River"
      src={roomMissionArt}
      title="Marksmanship is essential here"
    />
  ));
  expect(view.getByRole('img', { name: 'Brave River' })).toHaveAttribute(
    'title',
    'Marksmanship is essential here'
  );
  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(
      new URL('RoomMissionBanner.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
