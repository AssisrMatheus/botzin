// spec: docs/specs/ui/hud.md#keyboard-shortcuts
import { type AppHotkey, formatForDisplay } from '@tanstack/hotkeys';
import { getHotkeyRegistrationViews } from '@tanstack/hotkeys/adapter';
import { createSignal, onCleanup } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { shortcutStore } from './bindings.ts';

/** Subscribes to the declared list, including actions that have not registered yet. */
export const useAppHotkeyList = () => {
  /** Reads effective bindings from the profile. */
  const rows = () => shortcutStore.getList(getHotkeyRegistrationViews());
  const [list, setList] = createSignal(rows());
  const subscription = shortcutStore.store.subscribe(() => setList(rows()));
  onCleanup(() => {
    subscription.unsubscribe();
  });
  return list;
};

/** Localizes the action, including the number of an inventory slot or gesture. */
export const commandLabel = (action: AppHotkey) => {
  const messages: Readonly<Record<string, unknown>> = m;
  const message = messages[action.meta?.name ?? ''];
  const number = /^(?:Digit|gesture)(\d)$/u.exec(action.id)?.[1];
  const label =
    typeof message === 'function' ? (message as () => string)() : action.id;
  return number === undefined
    ? label
    : label + ' ' + (action.id === 'gesture0' ? '10' : number);
};

/** The effective shortcut's platform label, also used after an action is unbound. */
export const bindingLabel = (action: AppHotkey) =>
  action.hotkey ? formatForDisplay(action.hotkey) : '—';

/** Uppercase binding label for the F1 help list (`strupr(%mapString)` in `helpList.gui:110`). */
export const helpBindingLabel = (action: AppHotkey) =>
  action.hotkey === 'Space' || action.hotkey === 'Tab'
    ? action.hotkey.toUpperCase()
    : bindingLabel(action).toUpperCase();
