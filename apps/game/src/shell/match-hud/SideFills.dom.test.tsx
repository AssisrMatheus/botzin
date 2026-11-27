// spec: docs/specs/ui/hud.md#layout
import { render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { SideFills } from './SideFills.tsx';

test('the widescreen fill includes the chat strip and its horizontal rule on both sides', () => {
  const view = render(() => <SideFills spectator={false} />);
  const fills = [
    ...view.container.querySelectorAll<HTMLElement>('[data-side-fill]')
  ];
  expect(fills).toHaveLength(8);
  for (const fill of fills) {
    expect(fill.style.width).toBe('var(--classic-side-extension, 0px)');
    expect(fill.style.pointerEvents).toBe('none');
  }
  for (const side of ['left', 'right']) {
    const rule = view.container.querySelector<HTMLElement>(
      `[data-side-fill="ChatInput-rule-${side}"]`
    );
    expect(rule?.style.bottom).toBe('53px');
    expect(rule?.style.height).toBe('1px');
  }
  view.unmount();
});
