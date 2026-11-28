// spec: docs/specs/ui/classic-menu.md#login-screen
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { GuestIcon } from './GuestIcon.tsx';

test('names the glyph when labelled and hides it otherwise', async () => {
  const named = render(() => <GuestIcon label="Guest" />);
  expect(named.getByRole('img', { name: 'Guest' })).toBeInTheDocument();
  const plain = render(() => <GuestIcon />);
  expect(plain.queryByRole('img')).toBeNull();
  expect(
    await checkServerRendering(new URL('GuestIcon.cases.tsx', import.meta.url))
  ).toEqual(['initial']);
});
