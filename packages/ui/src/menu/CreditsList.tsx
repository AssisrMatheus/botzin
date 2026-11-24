// spec: docs/specs/ui/classic-menu.md#credits
import { createSignal, For, onSettled } from 'solid-js';

import type { PresetThemeProps } from '../lib/variants.ts';

import { tweenValue } from '../motion/tween.ts';
import { menuPart } from './menu.recipe.ts';

/** Props of `CreditsList`. */
export type CreditsListProps = PresetThemeProps & {
  /** The list's accessible name. */
  readonly label: string;
  /** The rows in order, as the original adds them (padding and blank rows included). */
  readonly rows: readonly string[];
  /** The automatic scroll; left out, the list stays at the top (a still story, a test). */
  readonly scroll?: CreditsScroll;
};

/** How the list scrolls: from the top up by `distance` pixels, linearly, then again from the top for ever. */
export type CreditsScroll = {
  /** How far the list moves up in one pass, in pixels. */
  readonly distance: number;
  /** The first pass's length, in milliseconds. */
  readonly firstMs: number;
  /** Every later pass's length, in milliseconds. */
  readonly loopMs: number;
};

/**
 * The Credits screen's text list (`GuiTextListCtrl creditslist`): one 16-unit row per entry, text inset 4 units, the
 * row under the pointer in the list hover colour, a clicked or arrow-selected row filled, and the whole list scrolled
 * up linearly and restarted from the top when a pass ends.
 * @param props the list's props
 * @returns the clipped, scrolling list
 */
export function CreditsList(props: CreditsListProps) {
  const [selected, setSelected] = createSignal(-1);
  let list: HTMLUListElement | undefined;

  onSettled(() => {
    const scroll = props.scroll;
    const target = list;
    if (scroll === undefined || target === undefined) return;
    let stopped = false;
    let running: ReturnType<typeof tweenValue> | undefined;
    /**
     * Runs one pass from the top; when it reaches its end the list is put back at the top and the next pass starts
     * (`creditslist::ScrollUpdate`).
     * @param duration the pass's length in milliseconds
     */
    const pass = (duration: number) => {
      let ended = false;
      running = tweenValue(
        { duration, from: 0, to: -scroll.distance },
        (value) => {
          target.style.translate = `0 ${String(value)}px`;
          if (value !== -scroll.distance || ended || stopped) return;
          ended = true;
          queueMicrotask(() => {
            if (stopped) return;
            target.style.translate = '0 0';
            pass(scroll.loopMs);
          });
        }
      );
    };
    pass(scroll.firstMs);
    return () => {
      stopped = true;
      running?.cancel();
    };
  });

  /**
   * Moves the selection with the arrow keys, as the original list does when it has the keyboard.
   * @param event the key event
   */
  const onKeyDown = (event: KeyboardEvent) => {
    const step =
      event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const last = props.rows.length - 1;
    setSelected((index) => Math.min(last, Math.max(0, index + step)));
  };

  return (
    <div
      aria-activedescendant={
        (props.rows[selected()] ?? '') === ''
          ? undefined
          : `credits-row-${String(selected())}`
      }
      aria-label={props.label}
      class={menuPart({
        part: 'credits',
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      onKeyDown={onKeyDown}
      role="listbox"
      tabindex="0"
    >
      <ul
        class={menuPart({ part: 'creditsList' })}
        ref={(element) => {
          list = element;
        }}
        role="presentation"
      >
        <For each={props.rows} keyed={false}>
          {(row, index) => (
            <li
              class={menuPart({ part: 'creditsRow' })}
              data-selected={selected() === index ? '' : undefined}
              id={`credits-row-${String(index)}`}
              onClick={() => setSelected(index)}
              // A blank row is spacing: it still takes a click, as in the original, but is no option to a reader.
              {...(row() === ''
                ? { 'aria-hidden': 'true' as const, role: 'none' }
                : {
                    'aria-selected': selected() === index ? 'true' : 'false',
                    role: 'option'
                  })}
            >
              {row()}
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
