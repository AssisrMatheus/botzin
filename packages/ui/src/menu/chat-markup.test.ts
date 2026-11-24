// spec: docs/specs/ui/classic-menu.md#chat-markup
import { describe, expect, test } from 'bun:test';

import { type ChatInline, parseChatMarkup } from './chat-markup.ts';

/** A text piece. */
const t = (text: string): ChatInline => ({ kind: 'text', text });

describe('chat markup', () => {
  test('plain text is one text piece, as typed', () => {
    expect(parseChatMarkup('Oi! 2 * 3 = 6 :)')).toEqual([
      t('Oi! 2 * 3 = 6 :)')
    ]);
  });

  test('strong, emphasis, strike and code; emphasis with underscores; strike needs two tildes', () => {
    expect(parseChatMarkup('**a** *b* _c_ ~~d~~ ~e~ `f`')).toEqual([
      { children: [t('a')], kind: 'strong' },
      t(' '),
      { children: [t('b')], kind: 'emphasis' },
      t(' '),
      { children: [t('c')], kind: 'emphasis' },
      t(' '),
      { children: [t('d')], kind: 'delete' },
      t(' ~e~ '),
      { kind: 'code', text: 'f' }
    ]);
  });

  test('pieces nest, and colour wraps formatted pieces', () => {
    expect(
      parseChatMarkup('[color=#F80]**a *b* ~~c~~** [x](https://a.test)[/color]')
    ).toEqual([
      {
        children: [
          {
            children: [
              t('a '),
              { children: [t('b')], kind: 'emphasis' },
              t(' '),
              { children: [t('c')], kind: 'delete' }
            ],
            kind: 'strong'
          },
          t(' '),
          { children: [t('x')], href: 'https://a.test/', kind: 'link' }
        ],
        color: '#f80',
        kind: 'color'
      }
    ]);
    expect(
      parseChatMarkup(
        '**[color=#00ff00]in[/color]** [color=#111111][color=#222222]x[/color][/color]'
      )
    ).toEqual([
      {
        children: [{ children: [t('in')], color: '#00ff00', kind: 'color' }],
        kind: 'strong'
      },
      t(' '),
      {
        children: [{ children: [t('x')], color: '#222222', kind: 'color' }],
        color: '#111111',
        kind: 'color'
      }
    ]);
  });

  test('links: labelled, angle and bare autolinks; trailing punctuation stays text', () => {
    expect(
      parseChatMarkup(
        '[**site**](https://a.test/p?q=1) <http://b.test> https://c.test. www.d.test'
      )
    ).toEqual([
      {
        children: [{ children: [t('site')], kind: 'strong' }],
        href: 'https://a.test/p?q=1',
        kind: 'link'
      },
      t(' '),
      { children: [t('http://b.test')], href: 'http://b.test/', kind: 'link' },
      t(' '),
      {
        children: [t('https://c.test')],
        href: 'https://c.test/',
        kind: 'link'
      },
      t('. '),
      { children: [t('www.d.test')], href: 'http://www.d.test/', kind: 'link' }
    ]);
  });

  test('only absolute http(s) links: every other target is the literal text', () => {
    for (const text of [
      '[x](javascript:alert(1))',
      '[x](JaVaScRiPt:alert(1))',
      '[x](data:text/html,<b>x</b>)',
      '[x](vbscript:msgbox)',
      '[x](/relative)',
      '[x](//proto-relative.test)',
      '[x](ftp://files.test)',
      '<javascript:alert(1)>',
      '<mailto:a@b.test>',
      'a@b.test'
    ])
      expect(parseChatMarkup(text)).toEqual([t(text)]);
  });

  test('block syntax, raw HTML, images and unmatched delimiters stay literal', () => {
    for (const text of [
      '# not a heading',
      '- not a list',
      '> not a quote',
      '1. not a list',
      '<b>raw</b> <script>x</script>',
      '![img](https://a.test/i.png)',
      '**open',
      '`open'
    ])
      expect(parseChatMarkup(text)).toEqual([t(text)]);
    // An unclosed link keeps its label and brackets as text; the bare URL inside is still an autolink.
    expect(parseChatMarkup('[label](https://a.test')).toEqual([
      t('[label]('),
      { children: [t('https://a.test')], href: 'https://a.test/', kind: 'link' }
    ]);
  });

  test('code and escapes keep their markup and tags literal', () => {
    expect(parseChatMarkup('`**b** [color=#fff]x[/color]`')).toEqual([
      { kind: 'code', text: '**b** [color=#fff]x[/color]' }
    ]);
    expect(parseChatMarkup('\\*a\\* \\[color=#fff]x[/color]')).toEqual([
      t('*a* [color=#fff]x[/color]')
    ]);
  });

  test('colour tags: unsupported values, empty, unclosed, stray and crossing tags stay literal', () => {
    /** The text a piece shows, with each strong piece marked by `**` around it. */
    const shown = (pieces: readonly ChatInline[]): string =>
      pieces
        .map((piece) =>
          piece.kind === 'text' || piece.kind === 'code'
            ? piece.text
            : piece.kind === 'strong'
              ? `**${shown(piece.children)}**`
              : `<${piece.kind}>${shown(piece.children)}`
        )
        .join('');
    for (const text of [
      '[color=red]x[/color]',
      '[color=#ffff]x[/color]',
      '[color=#ff0000][/color]',
      '[color=#ff0000]unclosed',
      'stray[/color]',
      '[color=#f00]**a[/color]**'
    ])
      expect(shown(parseChatMarkup(text))).toBe(text);
  });

  test('a private-use character in the line cannot forge a colour tag', () => {
    const text = '\ue000x\ue800 [color=#ff0000]y[/color]';
    expect(parseChatMarkup(text)).toEqual([t(text)]);
  });
});
