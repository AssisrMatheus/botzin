// spec: docs/specs/ui/testing.md#server-rendering
import { describe, expect, test } from 'bun:test';

import { markupDifference, normalizeMarkup } from './markup.ts';

describe('normalizeMarkup', () => {
  test('attribute and class order, style spacing and whitespace-only text do not matter', () => {
    expect(
      normalizeMarkup(
        '<div class="b a" id="x" style="width: 1px;height:0">\n  <span>hi</span>\n</div>'
      )
    ).toBe(
      normalizeMarkup(
        '<div style="height: 0px; width:1px" id="y" class="a b"><span>hi</span></div>'
      )
    );
  });

  test('generated ids compare by shape: a reference must point at the same element', () => {
    const server = '<label id="s-1">A</label><div aria-labelledby="s-1"></div>';
    expect(normalizeMarkup(server)).toBe(
      normalizeMarkup(
        '<label id="c-9">A</label><div aria-labelledby="c-9"></div>'
      )
    );
    expect(normalizeMarkup(server)).not.toBe(
      normalizeMarkup(
        '<label id="c-9">A</label><div aria-labelledby="c-8"></div>'
      )
    );
  });

  test('hydration keys and comments are dropped; aria-disabled beside a native disabled is dropped', () => {
    expect(
      normalizeMarkup(
        '<button _hk="1" data-hk="2" disabled aria-disabled="true"><!--x-->OK</button>'
      )
    ).toBe(normalizeMarkup('<button disabled>OK</button>'));
    expect(
      normalizeMarkup('<button aria-disabled="true">OK</button>')
    ).not.toBe(normalizeMarkup('<button>OK</button>'));
  });

  test('a class, text, element or style value that differs is a difference', () => {
    const base = normalizeMarkup(
      '<div class="a" style="width:1px"><b>x</b></div>'
    );
    for (const other of [
      '<div class="a b" style="width:1px"><b>x</b></div>',
      '<div class="a" style="width:2px"><b>x</b></div>',
      '<div class="a" style="width:1px"><i>x</i></div>',
      '<div class="a" style="width:1px"><b>y</b></div>'
    ]) {
      expect(normalizeMarkup(other)).not.toBe(base);
    }
  });

  test('a style the DOM cannot parse is still compared, as written', () => {
    expect(normalizeMarkup('<i style="nonsense: 1"></i>')).toBe(
      '<i style="(unparsed) nonsense:1">'
    );
    expect(
      normalizeMarkup('<i style="background-image: url(&quot;a;b&quot;)"></i>')
    ).toContain('url(');
  });
});

describe('markupDifference', () => {
  test('names the first differing line, or nothing for equal markup', () => {
    expect(markupDifference('a\nb', 'a\nb')).toBeUndefined();
    expect(markupDifference('a\nb', 'a\nc')).toBe(
      'first difference at line 2:\n  server: b\n  client: c'
    );
  });
});
