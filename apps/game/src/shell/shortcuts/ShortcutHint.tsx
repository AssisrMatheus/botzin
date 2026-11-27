// spec: docs/specs/ui/hud.md#keyboard-shortcuts
import { getHotkeyManager, getKeyStateTracker } from '@tanstack/hotkeys';
import { isHotkeyHintVisible } from '@tanstack/hotkeys/adapter';
import { createSignal, For, onSettled, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { shortcutStore } from './bindings.ts';
import { bindingLabel, commandLabel } from './shortcut-labels.ts';

/** Props of `ShortcutHint`. */
export type ShortcutHintProps = {
  /** Optional extra classes on the outer hint container (e.g. positioning overrides). */
  readonly class?: string;
};

/** One active modifier shortcut shown in the HUD hint bar. */
type HintItem = {
  readonly id: string;
  readonly key: string;
  readonly label: string;
};

/** Tracks active modifier-gated shortcuts across key state, scope and profile changes. */
const useHotkeyHintItems = () => {
  const [items, setItems] = createSignal<readonly HintItem[]>([]);
  onSettled(() => {
    const tracker = getKeyStateTracker();
    /** Rebuilds the visible modifier hints when held keys, scopes or bindings change. */
    const update = () => {
      const keys = tracker.getHeldKeys();
      setItems(
        Object.values(shortcutStore.appHotkeys)
          .filter((action) =>
            isHotkeyHintVisible(action, keys, {}, shortcutStore)
          )
          .map((action) => ({
            id: action.id,
            key: bindingLabel(action),
            label: commandLabel(action)
          }))
      );
    };
    update();
    const keySub = tracker.store.subscribe(update);
    const scopeSub = getHotkeyManager().scopes.subscribe(update);
    const storeSub = shortcutStore.store.subscribe(update);
    return () => {
      keySub.unsubscribe();
      scopeSub.unsubscribe();
      storeSub.unsubscribe();
    };
  });
  return items;
};

/** Styled HUD bar showing available shortcuts while a modifier key (Ctrl/Cmd/Alt) is held. */
export const ShortcutHint = (props: ShortcutHintProps) => {
  const items = useHotkeyHintItems();
  return (
    <Show when={items().length > 0}>
      <aside
        aria-label={m.port_shortcut_hint_label()}
        aria-live="polite"
        class={[
          'pointer-events-none absolute top-44 left-1/2 z-(--game-z-hud-overlay) max-w-460 -translate-x-1/2 select-none',
          'border-(length:--game-border-width-hairline) border-solid border-game-frame-line bg-game-bg-scrim px-8 py-5',
          'shadow-[0_2px_8px_rgba(0,0,0,0.45)]',
          props.class
        ]}
        data-testid="shortcut-hint"
      >
        <ul class="m-0 flex list-none flex-wrap items-center justify-center gap-x-10 gap-y-4 p-0">
          <For each={items()} keyed={(item) => item.id}>
            {(item) => (
              <li class="inline-flex items-center gap-4">
                <kbd class="inline-flex items-center rounded-[2px] border border-game-frame-line/65 bg-game-bg-backdrop-deep/90 px-4 py-1 font-game-body text-[11px] leading-none font-bold text-game-fg-chat shadow-[inset_0_-1px_0_var(--game-color-rule)]">
                  {item().key}
                </kbd>
                <span class="font-game-body text-[11px] leading-none text-game-fg-inverse">
                  {item().label}
                </span>
              </li>
            )}
          </For>
        </ul>
      </aside>
    </Show>
  );
};
