// spec: docs/specs/networking/accounts.md#e-mail-verification
import { expect, test } from 'bun:test';

import { hasLinkFragment, linkToken } from './link-token.ts';

const GOOD = 'A'.repeat(20) + '-_' + 'b'.repeat(21);

test('a token is accepted only when it is exactly 43 base64url characters', () => {
  expect(GOOD).toHaveLength(43);
  expect(linkToken(`#verify=${GOOD}`, 'verify')).toBe(GOOD);
  expect(linkToken(`reset=${GOOD}`, 'reset')).toBe(GOOD);
  for (const bad of [
    '',
    GOOD.slice(1),
    `${GOOD}A`,
    `${GOOD.slice(1)}=`,
    `${GOOD.slice(1)}%0A`,
    `${GOOD.slice(1)}+`,
    `${GOOD.slice(1)}/`,
    `${GOOD.slice(1)}.`
  ])
    expect(linkToken(`#verify=${bad}`, 'verify')).toBeUndefined();
  expect(linkToken(`#reset=${GOOD}`, 'verify')).toBeUndefined();
});

test('the fragment is dropped when it carries a link key, well formed or not', () => {
  expect(hasLinkFragment('#verify=x')).toBe(true);
  expect(hasLinkFragment('#reset=x')).toBe(true);
  expect(hasLinkFragment('#r=room&s=secret')).toBe(false);
});
