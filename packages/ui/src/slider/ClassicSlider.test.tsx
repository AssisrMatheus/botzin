// spec: docs/specs/ui/classic-menu.md#options-access
import { render, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { ClassicSlider } from './ClassicSlider.tsx';

test('adjusts a single bound by its declared increment', async () => {
  const user = setupUser();
  let committed = 0;
  const view = render(() => (
    <ClassicSlider
      label="Scale"
      min={0}
      max={2}
      step={0.25}
      defaultValue={1}
      onValueCommit={(value: number) => {
        committed = value;
      }}
    />
  ));
  const field = view.getByRole('slider', { name: 'Scale' });
  field.focus();
  await user.keyboard('{ArrowRight}');
  expect(committed).toBe(1.25);
});

test('moves either named endpoint while keeping the endpoints in order', async () => {
  const user = setupUser();
  let committed: number[] = [];
  const view = render(() => (
    <ClassicSlider
      label="Limits"
      min={0}
      max={100}
      step={5}
      defaultValue={[20, 80]}
      rangeLabels={['Minimum', 'Maximum']}
      onValueCommit={(value: number[]) => {
        committed = value;
      }}
    />
  ));
  view.getByRole('slider', { name: 'Minimum' }).focus();
  await user.keyboard('{ArrowRight}');
  expect(committed).toEqual([25, 80]);
  view.getByRole('slider', { name: 'Maximum' }).focus();
  await user.keyboard('{ArrowLeft}');
  expect(committed).toEqual([25, 75]);
  await user.keyboard('{Home}');
  expect(committed).toEqual([25, 25]);
});

test('renders single and paired handles on the server', async () => {
  expect(
    (
      await checkServerRendering(
        new URL('ClassicSlider.cases.tsx', import.meta.url)
      )
    ).toSorted()
  ).toEqual(['interval', 'scalar']);
});
