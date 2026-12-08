// spec: docs/specs/ui/hud.md#keyboard-shortcuts
import { MenuAction } from '@botzin/classic-menu/classic-menu-wasm';
import { MenuNotice } from '@botzin/ui/menu';
import { createSignal, onCleanup, Show, untrack } from 'solid-js';

import type { BenchmarkResult } from '../classic-menu/GraphicsBenchmark.tsx';
import type { MenuControl } from '../classic-menu/layout.ts';
import type { MenuData } from '../classic-menu/model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { guestNickname } from '../../classic-network/player-profile.ts';
import { gameLink } from '../../pages/_release-query.ts';
import { createAuxiliary } from '../classic-menu/auxiliary.tsx';
import { ClassicOptions } from '../classic-menu/ClassicOptions.tsx';
import { menuAction } from '../classic-menu/commands.ts';
import {
  type MenuBindings,
  MenuControls
} from '../classic-menu/MenuControls.tsx';
import {
  optionLeverGroups,
  optionsClassicOnly,
  setOptionLever
} from '../classic-menu/option-levers.ts';
import { controlShown } from '../classic-menu/visible.ts';
import { assignLocation, replaceLocation } from '../leave-guard.ts';

/** Uses the same ingameDlg.gui, Options and contact controls as a room-launched match. */
export function DirectMatchMenu(props: {
  readonly close: () => void;
  readonly data: MenuData;
  readonly onResults: (result: BenchmarkResult) => void;
  readonly spectator?: boolean;
}) {
  const data = untrack(() => props.data);
  const controller = data.module.createMenu();
  onCleanup(controller.dispose);
  const [file, setFile] = createSignal('ingameDlg.gui');
  const [fields, setFields] = createSignal<Record<string, string>>({});
  const [tab, setTab] = createSignal(0);
  const [message, setMessage] = createSignal('');
  const [departure, setDeparture] = createSignal<'mission' | 'quit'>();
  const auxiliary = createAuxiliary({
    /** Reads the current value of a contact field. */
    field: (name) => fields()[name] ?? '',
    module: data.module,
    /** Resolves the local player name for contacts. */
    nick: () => guestNickname(window, m.menu_guest()),
    /** Closes the menu once graphics settings apply; reads the current `close` prop at that moment. */
    onGraphicsApplied: () => {
      props.close();
    },
    report: setMessage,
    tab
  });

  /** Dispatches the original GUI commands against this direct match's local navigation. */
  const activate = async (control: MenuControl) => {
    if (await auxiliary.activate(control)) return;
    const command = control.fields.command ?? '';
    switch (command) {
      case 'Canvas.popDialog(BuddyListDlg);':
        setFile('ingameDlg.gui');
        return;
      case 'Canvas.popDialog(FindContactsDlg);':
      case 'OpenBuddyList();':
        setFile('buddyListDlg.gui');
        return;
      case 'Canvas.popDialog(InGameDlg);':
      case 'closeOptionsMenu();':
        props.close();
        return;
      case 'escapeFromGame();':
        setDeparture('mission');
        return;
      case 'inGameQuit();':
        setDeparture('quit');
        return;
    }
    if (command === 'Canvas.pushDialog(FindContactsDlg);') {
      setFile('findContactsDlg.gui');
      return;
    }
    const action = menuAction(command);
    if (action) {
      controller.dispatch(...action);
      setTab(controller.snapshot().optionsTab);
      if (action[0] === MenuAction.OpenOptions) setFile('optionsMenuGui.gui');
    }
  };
  const bindings: MenuBindings = {
    /** Interactive failures stay in the match and use the Classic message box. */
    activate(control) {
      void activate(control).catch(() => setMessage(m.menu_error()));
    },
    /** Disables unavailable contact actions. */
    active: (control) => auxiliary.active(control) ?? true,
    /** Keeps edits while navigating between contact panels. */
    change: (name, value) => setFields((old) => ({ ...old, [name]: value })),
    /** Reads the selected state of an auxiliary control. */
    checked: (control) => auxiliary.checked(control) ?? false,
    content: auxiliary.content,
    /** Selects controls for the active options tab. */
    shown: (control, tree) => controlShown(control, tree, tab(), 0),
    /** Displays edited or localized text before the GUI default. */
    text: (control) =>
      fields()[control.name] ??
      auxiliary.text(control) ??
      control.fields.text ??
      ''
  };
  /** Either direct-match departure returns to this release's menu when the browser keeps the tab open. */
  const leave = () => {
    if (props.spectator) {
      replaceLocation(gameLink(window.location.href).href);
      return;
    }
    if (departure() === 'quit') window.close();
    if (!window.closed) assignLocation(gameLink(window.location.href).href);
  };
  return (
    <>
      <div inert={Boolean(departure() ?? message())}>
        <Show
          when={file() === 'optionsMenuGui.gui'}
          fallback={
            <MenuControls
              artRoot={data.artRoot}
              layouts={data.layouts}
              file={file()}
              bindings={bindings}
            />
          }
        >
          <ClassicOptions
            artRoot={data.artRoot}
            layouts={data.layouts}
            bindings={bindings}
            onResults={props.onResults}
            classicOnly={optionsClassicOnly()}
            readLevers={optionLeverGroups}
            writeLever={setOptionLever}
            tab={tab()}
          />
        </Show>
      </div>
      <Show when={departure() ?? message()}>
        <MenuNotice
          artRoot={data.artRoot}
          closeLabel={m.menu_close()}
          role="alertdialog"
          label={
            departure()
              ? departure() === 'quit'
                ? m.MsgInGameQuitMsg()
                : m.MsgEndMissionMsg()
              : message()
          }
          primary={departure() ? m.menu_yes() : m.menu_ok()}
          secondary={departure() ? m.menu_no() : undefined}
          onAccept={() => {
            if (departure()) leave();
            else setMessage('');
          }}
          onCancel={() => {
            setDeparture(undefined);
            setMessage('');
          }}
        />
      </Show>
    </>
  );
}
