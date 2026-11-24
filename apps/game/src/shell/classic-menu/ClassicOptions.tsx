// spec: docs/specs/ui/classic-menu.md#control-layout
import { Button } from '@botzin/ui/button';
import { menuPart, SettingsGroups } from '@botzin/ui/menu';
import { FitLabel } from '@botzin/ui/text';
import { createMemo, createSignal, Show } from 'solid-js';

import type { OptionLeverControl, optionLeverGroups } from './option-levers.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';
import { MenuControls } from './MenuControls.tsx';
import { SettingField } from './SettingField.tsx';

type LeverValue = OptionLeverControl['value'];

/** Adds the configured groups to the same Options screen used by the menu and match overlay. */
export function ClassicOptions(props: {
  readonly artRoot: Parameters<typeof MenuControls>[0]['artRoot'];
  readonly bindings: Parameters<typeof MenuControls>[0]['bindings'];
  readonly layouts: Parameters<typeof MenuControls>[0]['layouts'];
  readonly readLevers: typeof optionLeverGroups;
  readonly tab: number;
  readonly writeLever: (
    id: string,
    value: LeverValue
  ) => boolean | Promise<boolean>;
}) {
  const [showLevers, setShowLevers] = createSignal(false);
  const [revision, setRevision] = createSignal(0);
  const [rejectedTab, setRejectedTab] = createSignal<number>();
  const groups = createMemo(() => {
    revision();
    return props
      .readLevers(props.tab)
      .filter((group) => group.controls.length > 0);
  });
  /** Empty tabs always display their original controls. */
  const expanded = () => showLevers() && groups().length > 0;
  const bindings = createMemo(
    () =>
      ({
        ...props.bindings,
        /** Keeps the tab navigation and footer available while the second view occupies the blue display. */
        shown(control, tree) {
          // The authored header ends at y=228. The display's content starts below its title at y=272.
          return (
            props.bindings.shown(control, tree) &&
            (!expanded() || control.top < 272 || control.top >= 569)
          );
        }
      }) satisfies typeof props.bindings
  );
  /** Reads the whole tab after a write, since a setting can change another setting's value or choices. */
  const apply = async (id: string, value: LeverValue) => {
    const tab = props.tab;
    setRejectedTab(undefined);
    try {
      if (!(await props.writeLever(id, value))) setRejectedTab(tab);
    } catch {
      setRejectedTab(tab);
    } finally {
      setRevision((previous) => previous + 1);
    }
  };
  /** Starts the asynchronous write from a native field event. */
  const write = (id: string, value: LeverValue) => {
    void apply(id, value);
  };
  return (
    <>
      <MenuControls
        artRoot={props.artRoot}
        bindings={bindings()}
        file="optionsMenuGui.gui"
        layouts={props.layouts}
      />
      <Show when={groups().length > 0}>
        <div class={menuPart({ part: 'optionSwitch' })}>
          <Button
            class={menuPart({ part: 'button' })}
            aria-pressed={expanded() ? 'true' : 'false'}
            onClick={() => {
              setRevision((previous) => previous + 1);
              setRejectedTab(undefined);
              setShowLevers(!showLevers());
            }}
          >
            <FitLabel text={m.menu_options_additional()} />
          </Button>
        </div>
      </Show>
      <Show when={expanded()}>
        <HotkeysProvider exclusive scope="classic-options">
          <Show when={props.tab + 1} keyed>
            <SettingsGroups
              label={m.menu_options_additional()}
              message={rejectedTab() === props.tab ? m.menu_error() : undefined}
              groups={groups()}
              Field={(field) => (
                <SettingField control={field.row} write={write} />
              )}
            />
          </Show>
        </HotkeysProvider>
      </Show>
    </>
  );
}
