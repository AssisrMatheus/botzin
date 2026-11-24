// spec: docs/specs/ui/classic-menu.md#options-access
import { Checkbox } from '@botzin/ui/checkbox';
import { menuPart } from '@botzin/ui/menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue
} from '@botzin/ui/select';
import { ClassicSlider } from '@botzin/ui/slider';
import { TextField } from '@botzin/ui/text-field';
import { createMemo, createSignal, For, Show } from 'solid-js';

import type { OptionLeverControl } from './option-levers.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
type LeverValue = OptionLeverControl['value'];
const qualityLabels: Readonly<Partial<Record<string, () => string>>> = {
  classic: m.menu_quality_classic,
  high: m.menu_quality_high,
  low: m.menu_quality_low,
  medium: m.menu_quality_medium,
  ultra: m.menu_quality_ultra
};

/** Uses the field type and bounds declared by the setting. */
export function SettingField(props: {
  readonly control: OptionLeverControl;
  readonly write: (id: string, value: LeverValue) => void;
}) {
  return (
    <Show
      when={
        props.control.kind === 'number' &&
        props.control.min !== undefined &&
        props.control.max !== undefined
      }
      fallback={<LeverField {...props} />}
    >
      <BoundedSetting {...props} />
    </Show>
  );
}

/** Displays the live reading while dragging, and writes once at the end of an interaction. */
function BoundedSetting(props: {
  readonly control: OptionLeverControl;
  readonly write: (id: string, value: LeverValue) => void;
}) {
  const [draft, setDraft] = createSignal<number>();
  return (
    <div class={menuPart({ part: 'optionField' })} title={props.control.id}>
      <span>{props.control.label}</span>
      <ClassicSlider<number>
        label={props.control.label}
        min={Number(props.control.min)}
        max={Number(props.control.max)}
        step={props.control.step ?? 1}
        value={draft() ?? Number(props.control.value)}
        onValueChange={setDraft}
        onValueCommit={(value) => {
          setDraft(undefined);
          props.write(props.control.id, value);
        }}
      />
    </div>
  );
}

/** A native field keeps keyboard behavior independent of the underlying lever registry. */
function LeverField(props: {
  readonly control: OptionLeverControl;
  readonly write: (id: string, value: LeverValue) => void;
}) {
  /** Commits valid typed values and restores the last reading until the adapter reports back. */
  const commitInput = (event: Event & { currentTarget: HTMLInputElement }) => {
    const input = event.currentTarget;
    const next = input.type === 'number' ? input.valueAsNumber : input.value;
    const valid =
      input.validity.valid &&
      (typeof next !== 'number' || Number.isFinite(next));
    input.value = String(props.control.value);
    if (valid) props.write(props.control.id, next);
  };
  const enumItems = createMemo(() =>
    (props.control.choices ?? []).map((choice) => ({
      label: Object.hasOwn(qualityLabels, choice)
        ? (qualityLabels[choice]?.() ?? choice)
        : choice,
      value: choice
    }))
  );
  return (
    <div class={menuPart({ part: 'optionField' })} title={props.control.id}>
      <span>{props.control.label}</span>
      <Show
        when={props.control.kind === 'enum'}
        fallback={
          <Show
            when={props.control.kind === 'boolean'}
            fallback={
              <TextField
                aria-label={props.control.label}
                class="w-full"
                max={props.control.max}
                min={props.control.min}
                size="sm"
                step={
                  props.control.kind === 'number'
                    ? (props.control.step ?? 'any')
                    : undefined
                }
                surface="inset"
                type={props.control.kind}
                value={String(props.control.value)}
                onChange={commitInput}
              />
            }
          >
            <Checkbox
              aria-label={props.control.label}
              checked={props.control.value === true}
              onCheckedChange={(next) => {
                props.write(props.control.id, next === true);
              }}
            />
          </Show>
        }
      >
        <Select
          items={enumItems()}
          value={String(props.control.value)}
          onValueChange={(next) => {
            if (next !== null) props.write(props.control.id, next);
          }}
        >
          <SelectTrigger aria-label={props.control.label} size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <For each={enumItems()} keyed={(item) => item.value}>
              {(item) => (
                <SelectItem value={item().value}>
                  {item().label}
                  <SelectItemIndicator />
                </SelectItem>
              )}
            </For>
          </SelectContent>
        </Select>
      </Show>
    </div>
  );
}
