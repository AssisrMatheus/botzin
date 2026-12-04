// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { sample } from './RoomCard.cases.tsx';
import { RoomCard } from './RoomCard.tsx';

test('renders the localized RoomCard on both client and server', async () => {
  const view = render(() => <RoomCard {...sample} />);
  expect(
    view.getByRole('button', { name: 'Training room' })
  ).toBeInTheDocument();
  expect(
    await checkServerRendering(new URL('RoomCard.cases.tsx', import.meta.url))
  ).toEqual(['initial', 'locked']);
});
