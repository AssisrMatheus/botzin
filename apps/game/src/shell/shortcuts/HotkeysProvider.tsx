import type { JSX } from '@solidjs/web';

import { type CustomHotkeys, getHotkeyManager } from '@tanstack/hotkeys';
import { onSettled } from 'solid-js';

import { shortcutStore } from './bindings.ts';

/** Mounts a scoped keyboard owner and connects the shared match profile to browser storage. */
export const HotkeysProvider = (props: {
  readonly appHotkeys?: typeof shortcutStore.appHotkeys;
  readonly children: JSX.Element;
  readonly customHotkeys?: CustomHotkeys;
  readonly exclusive?: boolean;
  readonly onCustomHotkeysChange?: (custom: CustomHotkeys) => void;
  readonly scope: string;
}) => {
  onSettled(() => {
    if (props.appHotkeys) {
      shortcutStore.setAppHotkeys(props.appHotkeys);
      shortcutStore.setOptions({
        customHotkeys: props.customHotkeys ?? {},
        ...(props.onCustomHotkeysChange
          ? { onCustomHotkeysChange: props.onCustomHotkeysChange }
          : {})
      });
    }
    return getHotkeyManager().activateScope(props.scope, {
      exclusive: props.exclusive ?? false
    });
  });
  return <>{props.children}</>;
};
