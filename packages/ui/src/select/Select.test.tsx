// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal, untrack } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { selectTriggerRecipe } from './select.recipe.ts';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from './Select.tsx';

const QUALITY_ITEMS = [
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' }
];

describe('Select', () => {
  test('renders a combobox named by SelectLabel and is accessible closed and open', async () => {
    const user = setupUser();
    const view = renderGame(() => (
      <Select defaultValue="high" items={QUALITY_ITEMS}>
        <SelectLabel>Quality</SelectLabel>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="low">
            Low
            <SelectItemIndicator />
          </SelectItem>
          <SelectItem value="medium">
            Medium
            <SelectItemIndicator />
          </SelectItem>
          <SelectItem value="high">
            High
            <SelectItemIndicator />
          </SelectItem>
        </SelectContent>
      </Select>
    ));
    const trigger = screen.getByRole('combobox', { name: 'Quality' });
    expect(trigger).toHaveAttribute('data-slot', 'select-trigger');
    expect(trigger).toHaveTextContent('High');
    expect(trigger.className).toBe(selectTriggerRecipe({}));
    expectVariantAttributes(trigger);
    await checkAccessibility(view.container);

    await user.click(trigger);
    expect(trigger).toHaveAttribute('data-open', '');
    const listbox = screen.getByRole('listbox', { name: 'Quality' });
    expect(listbox).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /High/u })).toHaveAttribute(
      'data-selected',
      ''
    );
    await checkAccessibility(view.container);

    await user.click(screen.getByRole('option', { name: 'Low' }));
    expect(trigger).toHaveTextContent('Low');
    expect(trigger).not.toHaveAttribute('data-open');
  });

  test('supports keyboard navigation, disabled items, controlled updates and FormData submission', async () => {
    const user = setupUser();
    const [value, setValue] = createSignal<null | string>('low');
    const submitted: (FormDataEntryValue | null)[] = [];
    const items = [
      { label: 'Low', value: 'low' },
      { disabled: true, label: 'Medium', value: 'medium' },
      { label: 'High', value: 'high' }
    ];
    renderGame(() => (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted.push(new FormData(event.currentTarget).get('quality'));
        }}
      >
        <Select
          items={items}
          name="quality"
          required
          value={value()}
          onValueChange={(next) => setValue(next)}
        >
          <SelectLabel>Quality</SelectLabel>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="low">Low</SelectItem>
            <SelectItem disabled value="medium">
              Medium
            </SelectItem>
            <SelectItem value="high">High</SelectItem>
          </SelectContent>
        </Select>
        <button type="submit">Apply</button>
      </form>
    ));
    const trigger = screen.getByRole('combobox', { name: 'Quality' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(trigger).toHaveAttribute('data-open', '');
    // ArrowDown skips the disabled "Medium" option and highlights "High".
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    flush();
    expect(untrack(value)).toBe('high');
    expect(trigger).toHaveTextContent('High');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(submitted).toEqual(['high']);
  });

  test('disabled select sets data-disabled and cannot be opened', async () => {
    const user = setupUser();
    renderGame(() => (
      <Select defaultValue="low" disabled items={QUALITY_ITEMS}>
        <SelectTrigger aria-label="Locked" size="sm" surface="display">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="low">Low</SelectItem>
        </SelectContent>
      </Select>
    ));
    const trigger = screen.getByRole('combobox', { name: 'Locked' });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('data-disabled', '');
    await user.click(trigger);
    expect(trigger).not.toHaveAttribute('data-open');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Select.cases.tsx', import.meta.url))
    ).toEqual(['default', 'disabled', 'displaySmall', 'placeholder']);
  });
});
