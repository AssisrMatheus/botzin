// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, mock, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { RoomShareButton } from './RoomShareButton.tsx';
test('RoomShareButton renders its original room state', async () => {
  const onClick = mock(() => undefined);
  const view = renderGame(() => (
    <RoomShareButton label="Share" onClick={onClick} />
  ));
  const button = view.getByRole('button', { name: 'Share' });
  expect(button).toHaveAttribute('title', 'Share');
  expect(button).toHaveAttribute('data-share-lobby');
  button.click();
  expect(onClick).toHaveBeenCalledTimes(1);
  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(
      new URL('RoomShareButton.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});

test('RoomShareButton ignores clicks while disabled', () => {
  const onClick = mock(() => undefined);
  const view = renderGame(() => (
    <RoomShareButton disabled label="Share" onClick={onClick} />
  ));
  const button = view.getByRole('button', { name: 'Share' });
  expect(button).toBeDisabled();
  button.click();
  expect(onClick).not.toHaveBeenCalled();
});
