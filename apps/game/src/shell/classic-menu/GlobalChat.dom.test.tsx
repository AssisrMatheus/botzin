// spec: docs/specs/ui/classic-menu.md#chat-markup
import type { ChatLine } from '@botzin/transport/classic-room';

import { render, setupUser } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { GlobalChat } from './GlobalChat.tsx';

test('global chat sends what was typed, unchanged, and shows the sent line with its inline Markdown', async () => {
  const user = setupUser();
  const typed =
    '**gg** [color=#33cc66]ok[/color] [site](https://botzin.net) [x](javascript:alert(1)) <b>raw</b>';
  const history: ChatLine[] = [];
  const sent: string[] = [];
  const ui = render(() => (
    <GlobalChat
      read={() => Promise.resolve([...history])}
      send={(text) => {
        sent.push(text);
        history.push({
          id: String(history.length),
          nickname: '**Guest**',
          text
        });
        return Promise.resolve([...history]);
      }}
    />
  ));
  try {
    await user.click(ui.getByRole('button', { name: 'Global chat' }));
    // The field is plain text: no toolbar, no preview, the draft is what the field holds.
    const field = ui.getByRole('textbox', { name: 'Global chat' });
    await user.type(field, typed.replaceAll('[', '[['));
    expect((field as HTMLInputElement).value).toBe(typed);
    await user.click(ui.getByRole('button', { name: 'Send' }));
    expect(sent).toEqual([typed]);
    const log = await ui.findByRole('log');
    expect((await ui.findByText('gg')).tagName).toBe('STRONG');
    expect(ui.getByText('ok').style.getPropertyValue('--chat-color')).toBe(
      '#33cc66'
    );
    expect(ui.getByRole('link', { name: 'site' }).getAttribute('href')).toBe(
      'https://botzin.net/'
    );
    expect(ui.getAllByRole('link')).toHaveLength(1);
    expect(log.querySelector('b')).toBeNull();
    expect(log.textContent).toBe(
      '**Guest**: gg ok site [x](javascript:alert(1)) <b>raw</b>'
    );
  } finally {
    ui.unmount();
  }
});
