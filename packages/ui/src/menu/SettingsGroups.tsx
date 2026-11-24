// spec: docs/specs/ui/classic-menu.md#options-access
import type { JSX } from '@solidjs/web';

import { For, Show } from 'solid-js';

import { menuPart } from './menu.recipe.ts';

/** A scrollable settings tab. Stable row keys preserve keyboard focus on updates. */
export type SettingsGroupsProps<Row extends { id: string }> = {
  readonly Field: (props: { readonly row: Row }) => JSX.Element;
  readonly groups: readonly {
    readonly controls: readonly Row[];
    readonly name: string;
  }[];
  readonly label: string;
  readonly message?: string;
};
/** Draws a named fieldset per group and lets the caller supply each control. */
export function SettingsGroups<Row extends { id: string }>(
  props: SettingsGroupsProps<Row>
) {
  return (
    <section
      aria-label={props.label}
      class={menuPart({ part: 'optionLevers' })}
      tabindex={0}
    >
      <Show when={props.message}>
        {(message) => <p role="status">{message()}</p>}
      </Show>
      <For each={props.groups} keyed={(group) => group.name}>
        {(group) => (
          <fieldset class={menuPart({ part: 'optionGroup' })}>
            <legend>{group().name}</legend>
            <For each={group().controls} keyed={(control) => control.id}>
              {(control) => <props.Field row={control()} />}
            </For>
          </fieldset>
        )}
      </For>
    </section>
  );
}
