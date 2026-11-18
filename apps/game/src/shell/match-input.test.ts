import { expect, test } from 'bun:test';

import { matchInputOf } from './match-input.ts';

// spec: docs/specs/game/scenes/match.md#params
test('the match input is the page query and fragment, untouched, in the URL form', () => {
  const page = {
    hash: '#r=abc&s=def',
    href: 'https://example.test/?match&map=iceland#r=abc&s=def',
    search: '?match&map=iceland&seed=x'
  };

  expect(matchInputOf(page)).toEqual({
    url: { hash: '#r=abc&s=def', search: '?match&map=iceland&seed=x' }
  });
  expect(JSON.parse(JSON.stringify(matchInputOf(page)))).toEqual(
    matchInputOf(page)
  );
});
