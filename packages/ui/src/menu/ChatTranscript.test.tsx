// spec: docs/specs/ui/classic-menu.md#control-layout
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { formatted, sample } from './ChatTranscript.cases.tsx';
import { ChatTranscript } from './ChatTranscript.tsx';

test('renders the ChatTranscript and its supplied content on both client and server', async () => {
  const view = render(() => <ChatTranscript {...sample} />);
  expect(view.getByRole('log')).toBeInTheDocument();
  expect(
    await checkServerRendering(
      new URL('ChatTranscript.cases.tsx', import.meta.url)
    )
  ).toEqual(['formatted', 'initial']);
});

// spec: docs/specs/ui/classic-menu.md#chat-markup
test('markup is opt-in: a transcript shows the text as typed unless its container turns it on; nicknames stay plain', () => {
  const lines = [{ id: 1, nickname: '**Host**', text: '**gg**' }];
  const plain = render(() => <ChatTranscript lines={lines} />);
  expect(plain.getByRole('log').textContent).toBe('**Host**: **gg**');
  expect(plain.getByRole('log').querySelector('strong')).toBeNull();
  plain.unmount();
  const view = render(() => <ChatTranscript {...formatted} />);
  const log = view.getByRole('log');
  expect(log.querySelectorAll('strong')).toHaveLength(1);
  expect(view.getByText('gg').tagName).toBe('STRONG');
  expect(log.textContent).toContain('**Host**: gg see replays');
  expect(view.getByRole('link', { name: 'replays' }).getAttribute('href')).toBe(
    'https://botzin.net/'
  );
});
