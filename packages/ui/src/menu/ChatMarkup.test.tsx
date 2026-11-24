// spec: docs/specs/ui/classic-menu.md#chat-markup
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { sample } from './ChatMarkup.cases.tsx';
import { ChatMarkup } from './ChatMarkup.tsx';

/** Renders one line inside a paragraph and returns the paragraph. */
const line = (text: string) => {
  const view = render(() => (
    <p data-testid="line">
      <ChatMarkup text={text} />
    </p>
  ));
  return view.getByTestId('line');
};

test('renders strong, emphasis, strike, code, colour and links as elements, nested, on client and server', async () => {
  const view = render(() => <ChatMarkup {...sample} />);
  expect(view.getByText('Ready').tagName).toBe('STRONG');
  expect(view.getByText('now').tagName).toBe('EM');
  expect(view.getByText('old').tagName).toBe('DEL');
  const code = view.getByText('aim *45*');
  expect(code.tagName).toBe('CODE');
  expect(code.children).toHaveLength(0);
  const orange = view.getByText('orange');
  expect(orange.tagName).toBe('STRONG');
  const coloured = orange.parentElement;
  expect(coloured?.tagName).toBe('SPAN');
  expect(coloured?.style.getPropertyValue('--chat-color')).toBe('#ff8800');
  const map = view.getByRole('link', { name: 'map' });
  expect(map.getAttribute('href')).toBe('https://botzin.net/maps?id=1');
  expect(map.getAttribute('target')).toBe('_blank');
  expect(map.getAttribute('rel')).toBe('noopener noreferrer nofollow');
  expect(
    view.getByRole('link', { name: 'https://example.com' }).getAttribute('href')
  ).toBe('https://example.com/');
  expect(view.getAllByRole('link')).toHaveLength(2);
  expect(
    await checkServerRendering(new URL('ChatMarkup.cases.tsx', import.meta.url))
  ).toEqual(['initial', 'plain']);
});

test('unsafe links, raw HTML and malformed markup stay the literal text, with no element injected', () => {
  const text =
    '[x](javascript:alert(1)) <img src=x onerror=alert(1)> <a href="https://evil.test">a</a> [rel](/admin) **open';
  const paragraph = line(text);
  expect(paragraph.textContent).toBe(text);
  expect(paragraph.querySelectorAll('*')).toHaveLength(0);
});

test('plain text, escapes and code keep what the sender typed', () => {
  expect(line('Hello! 2 * 3 = 6').textContent).toBe('Hello! 2 * 3 = 6');
  const escaped = line('\\*not italic\\* \\[color=#ff0000]plain[/color]');
  expect(escaped.textContent).toBe('*not italic* [color=#ff0000]plain[/color]');
  expect(escaped.querySelectorAll('*')).toHaveLength(0);
  const code = line('`**[color=#fff]x[/color]** <b>`');
  expect(code.querySelector('code')?.textContent).toBe(
    '**[color=#fff]x[/color]** <b>'
  );
  expect(code.querySelectorAll('strong, span, b')).toHaveLength(0);
});
