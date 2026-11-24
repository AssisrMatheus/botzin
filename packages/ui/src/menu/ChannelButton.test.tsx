// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { sample } from './ChannelButton.cases.tsx';
import { ChannelButton } from './ChannelButton.tsx';

test('renders the localized ChannelButton on both client and server', async () => {
  const view = render(() => <ChannelButton {...sample} />);
  expect(view.getByRole('button', { name: 'Novice' })).toBeInTheDocument();
  expect(
    await checkServerRendering(
      new URL('ChannelButton.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
