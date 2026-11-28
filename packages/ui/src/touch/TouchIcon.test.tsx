// spec: docs/specs/ui/touch.md#art-and-motion
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
// spec: docs/specs/ui/testing.md#rendering-tests
import { For } from 'solid-js';

import { renderGame } from '../test-support.tsx';
import { TOUCH_ICONS, TouchIcon, type TouchIconName } from './TouchIcon.tsx';

describe('TouchIcon', () => {
  test('each icon is the stored Kenney SVG: same view box, same path, filled with currentColor', () => {
    for (const art of Object.values(TOUCH_ICONS)) {
      const svg = readFileSync(
        new URL(`icons/${art.file}`, import.meta.url),
        'utf8'
      );
      expect(svg).toContain(`viewBox="${art.viewBox}"`);
      expect(svg).toContain(`fill="currentColor" d="${art.d}"`);
      expect(svg).not.toMatch(/#[0-9a-f]{3,8}\b/iu);
    }
    expect(
      readFileSync(new URL('icons/LICENSE-kenney.txt', import.meta.url), 'utf8')
    ).toContain('Creative Commons Zero, CC0');
  });

  test('draws hidden from assistive technology, in the ink colour', async () => {
    const names = Object.keys(TOUCH_ICONS) as TouchIconName[];
    const view = renderGame(() => (
      <div>
        <For each={names}>{(name) => <TouchIcon name={name} />}</For>
      </div>
    ));
    for (const name of names) {
      const svg = view.container.querySelector(`[data-touch-icon="${name}"]`);
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
      expect(svg?.querySelector('path')?.getAttribute('fill')).toBe(
        'currentColor'
      );
    }
    await checkAccessibility(view.container);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('TouchIcon.cases.tsx', import.meta.url)
      )
    ).toEqual(['cancel', 'fire', 'menu', 'rotate', 'stickBase', 'stickKnob']);
  });
});
