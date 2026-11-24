// spec: docs/specs/ui/classic-menu.md#control-layout
import { render, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { roomButton } from './MenuLayer.cases.tsx';
import { MenuLayer } from './MenuLayer.tsx';

test('places a named room-list control at its source coordinate', () => {
  render(() => (
    <MenuLayer
      controls={[roomButton]}
      renderControl={() => <button type="button">Create</button>}
    />
  ));
  const parent = screen.getByRole('button', { name: 'Create' }).parentElement;
  expect(parent?.style.left).toBe('574px');
  expect(parent?.style.top).toBe('446px');
});

test('renders the same control tree on the server', async () => {
  expect(
    await checkServerRendering(new URL('MenuLayer.cases.tsx', import.meta.url))
  ).toEqual(['room']);
});
