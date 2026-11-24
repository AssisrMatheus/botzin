// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { sample } from './ChatTranscript.cases.tsx';
import { ChatTranscript } from './ChatTranscript.tsx';

test('renders the ChatTranscript and its supplied content on both client and server', async () => {
  const view = render(() => <ChatTranscript {...sample} />);
  expect(view.getByRole('log')).toBeInTheDocument();
  expect(
    await checkServerRendering(
      new URL('ChatTranscript.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
