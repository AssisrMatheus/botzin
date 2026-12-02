// spec: docs/specs/ui/classic-menu.md#control-layout
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { PointerHint } from './PointerHint.tsx';

test('keyboard focus exposes the description on the button', async () => {
  const view = renderGame(() => (
    <PointerHint hint="Range 25m">Assault rifle</PointerHint>
  ));
  const user = setupUser();
  await user.tab();
  const tooltip = await view.findByRole('tooltip');
  expect(tooltip.textContent).toBe('Range 25m');
  expect(view.getByRole('button').getAttribute('aria-describedby')).toBe(
    tooltip.id
  );
  await checkAccessibility(view.container);
});

test('both hint states render on the server and mount to the same markup', async () => {
  expect(
    await checkServerRendering(
      new URL('PointerHint.cases.tsx', import.meta.url)
    )
  ).toEqual(['described', 'plain']);
});
