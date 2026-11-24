// spec: docs/specs/ui/storybook.md#story-files
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectLabel,
  type SelectProps,
  type SelectSize,
  type SelectSurface,
  SelectTrigger,
  SelectValue
} from '@botzin/ui/select';
import { For } from 'solid-js';

import preview from '#storybook/preview';

const QUALITY_OPTIONS = [
  { label: 'Classic', value: 'classic' },
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' },
  { label: 'Ultra', value: 'ultra' }
];

/** Renders the quality dropdown for one combination of root and trigger props. */
const renderSelect = (props: {
  readonly defaultValue?: null | string;
  readonly disabled?: boolean;
  readonly size?: SelectSize;
  readonly surface?: SelectSurface;
}) => (
  <div class="w-160">
    <Select
      defaultValue={props.defaultValue}
      disabled={props.disabled}
      items={QUALITY_OPTIONS}
      placeholder="Choose quality"
    >
      <SelectLabel>Quality</SelectLabel>
      <SelectTrigger size={props.size} surface={props.surface}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <For each={QUALITY_OPTIONS}>
          {(option) => (
            <SelectItem value={option.value}>
              {option.label}
              <SelectItemIndicator />
            </SelectItem>
          )}
        </For>
      </SelectContent>
    </Select>
  </div>
);

const meta = preview.meta({
  args: {
    defaultValue: 'high',
    disabled: false
  },
  component: Select,
  /** Draws the select dropdown with its label, trigger and options. */
  render: (args: SelectProps) =>
    renderSelect({
      defaultValue:
        typeof args.defaultValue === 'string' || args.defaultValue === null
          ? args.defaultValue
          : undefined,
      disabled: args.disabled
    }),
  subcomponents: {
    SelectContent,
    SelectItem,
    SelectItemIndicator,
    SelectLabel,
    SelectTrigger,
    SelectValue
  },
  title: 'Blocks/Select'
});

/** Raised silver bevel dropdown (`GuiPopUpMenuCtrl`), closed with a selected option. */
export const Default = meta.story({});

/** Compact 19-unit dropdown on the cyan display surface. */
export const DisplaySmall = meta.story({
  /** Draws the compact display-surface variant. */
  render: (args: SelectProps) =>
    renderSelect({
      defaultValue:
        typeof args.defaultValue === 'string' || args.defaultValue === null
          ? args.defaultValue
          : 'high',
      disabled: args.disabled,
      size: 'sm',
      surface: 'display'
    })
});

/** Empty selection showing placeholder text. */
export const Placeholder = meta.story({
  args: {
    defaultValue: null
  }
});

/** Inactive dropdown: grey text, cannot be opened. */
export const Disabled = meta.story({
  args: {
    disabled: true
  }
});
