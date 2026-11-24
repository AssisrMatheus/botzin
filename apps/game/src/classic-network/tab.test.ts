import { expect, test } from 'bun:test';

import { membershipKey } from './tab.ts';

test('a new browsing context with a copied session store cannot adopt the existing seat', () => {
  const first = { name: '' };
  const key = membershipKey(first);
  const copied = new Map([[key, 'existing admission']]);
  expect(copied.get(membershipKey({ name: '' }))).toBeUndefined();
  expect(copied.get(membershipKey(first))).toBe('existing admission');
});
