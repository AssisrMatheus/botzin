// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CSS = readFileSync(join(import.meta.dir, 'touch.css'), 'utf8');

/** Splits a selector list on its top-level commas (not those inside `:is(...)`). */
const topLevelSelectors = (list: string) => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index += 1) {
    const char = list[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(list.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map((part) => part.replaceAll(/\s+/gu, ' ').trim());
};

/** Every rule's selectors, comments removed. */
const selectors = [
  ...CSS.replaceAll(/\/\*[\s\S]*?\*\//gu, '').matchAll(/([^{}]+)\{[^{}]*\}/gu)
].flatMap((match) => topLevelSelectors(match[1] ?? ''));

test('touch.css has rules', () => {
  expect(selectors.length).toBeGreaterThan(0);
});

// Desktop unchanged (owner rule): no rule can match a page without `data-touch-only` on the root element.
test.each(selectors)(
  'the selector %p is scoped under html[data-touch-only]',
  (selector) => {
    expect(selector.startsWith('html[data-touch-only]')).toBe(true);
  }
);
