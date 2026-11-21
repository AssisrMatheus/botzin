// Shared by the imperative input device and Solid HUD. TanStack's published Solid adapter targets Solid 1.
import {
  type AppHotkey,
  AppHotkeysStore,
  type CustomHotkeys,
  getHotkeyManager,
  type HotkeyCallback,
  type Target
} from '@tanstack/hotkeys';

import { appHotkeys, type CommandId } from './app-hotkeys.ts';

/** Browser profile key for the binding overrides. */
const STORAGE_KEY = 'botzin.keyboard.v1';

/** Reads saved overrides. The store validates individual entries against the declarations. */
export const loadCustomHotkeys = (): CustomHotkeys => {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? '{}'
    );
    return typeof saved === 'object' && saved !== null && !Array.isArray(saved)
      ? saved
      : {};
  } catch {
    return {};
  }
};

/** Persists successful changes when storage is available. */
export const saveCustomHotkeys = (custom: CustomHotkeys) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(custom));
  } catch {
    // Storage can be unavailable in private browsing. The in-memory profile still works.
  }
};

/** One profile shared by the match's input device and its binding editor. */
export const shortcutStore = new AppHotkeysStore<typeof appHotkeys>(
  appHotkeys,
  {
    customHotkeys: loadCustomHotkeys(),
    onCustomHotkeysChange: saveCustomHotkeys
  }
);

/** Registers a command on its effective chord or sequence and follows user rebindings until detach. */
export const useHotkey = (
  id: CommandId,
  callback: HotkeyCallback,
  target: Target,
  eventType: 'keydown' | 'keyup' = 'keydown'
) => {
  const manager = getHotkeyManager();
  let previous: unknown;
  let unregister: (() => void) | undefined;
  /** Replaces this registration only when its binding changes. */
  const sync = () => {
    const action: AppHotkey = shortcutStore.appHotkeys[id];
    const binding = action.hotkey;
    if (binding === previous) return;
    previous = binding;
    unregister?.();
    unregister =
      binding === null
        ? undefined
        : manager.register(
            binding,
            (event, context) => {
              if (!event.repeat) callback(event, context);
            },
            {
              appHotkeyId: id,
              eventType,
              ignoreInputs: true,
              scope: action.scope ?? 'global',
              target
            }
          ).unregister;
  };
  sync();
  const sub = shortcutStore.store.subscribe(sync);
  return () => {
    sub.unsubscribe();
    unregister?.();
  };
};
