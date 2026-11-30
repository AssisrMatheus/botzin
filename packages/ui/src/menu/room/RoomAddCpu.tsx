// spec: docs/specs/game/cpu-players.md#room-screen
// Pure presentational Add CPU card under a team's players: an empty player slot that, when chosen, becomes the three
// difficulty rows inside its own rectangle. Only which of the two it shows is kept here.
import { createSignal, For, Show, untrack } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { FitLabel } from '../../text/FitLabel.tsx';
import {
  roomAddCpuBgRecipe,
  roomAddCpuLabelRecipe,
  roomAddCpuRecipe,
  roomAddCpuTriggerRecipe,
  roomCpuMenuItemRecipe,
  roomCpuMenuRecipe
} from './room.recipe.ts';

/** One difficulty the Add CPU card offers. */
export type RoomAddCpuOption = {
  /** Localized difficulty name shown on its row. */
  readonly label: string;
  /** The value `onSelect` receives. */
  readonly value: string;
};

/** Props of `RoomAddCpu`. */
export type RoomAddCpuProps = PresetThemeProps & {
  /** Team card background artwork URL, shown dimmed as an empty slot. */
  readonly cardArtSrc: string;
  /** Extra classes for the card. */
  readonly class?: ClassValue;
  /** Shows the difficulty rows from the start, without taking the focus (stories and server rendering). */
  readonly defaultOpen?: boolean;
  /** Localized caption of the card (`Add CPU`). */
  readonly label: string;
  /** Called with the chosen option's value. */
  readonly onSelect: (value: string) => void;
  /** The difficulties, in row order. */
  readonly options: readonly RoomAddCpuOption[];
};

/** Focuses `node` once it is in the document (a ref runs before the node is attached). */
const focusSoon = (node: HTMLElement) => {
  queueMicrotask(() => {
    node.focus();
  });
};

/** The row to move to from `from` for a key, or undefined when the key moves nowhere. */
const rowFor = (key: string, from: number, count: number) => {
  switch (key) {
    case 'ArrowDown': {
      return (from + 1) % count;
    }
    case 'ArrowUp': {
      return (from - 1 + count) % count;
    }
    case 'End': {
      return count - 1;
    }
    case 'Home': {
      return 0;
    }
    default: {
      return undefined;
    }
  }
};

/**
 * Renders the Add CPU card: its caption, or the difficulty rows in the same rectangle.
 * @param props the card props
 * @returns the card
 */
export function RoomAddCpu(props: RoomAddCpuProps) {
  const [open, setOpen] = createSignal(
    untrack(() => props.defaultOpen === true)
  );
  /** The first row takes the focus only when a person opened the rows. */
  let focusRows = false;
  /** The caption button takes the focus back after the rows close from the keyboard. */
  let refocus = false;
  let rows: HTMLDivElement | undefined;

  /** Closes the rows; `focus` returns the focus to the caption button. */
  const close = (focus: boolean) => {
    refocus = focus;
    setOpen(false);
  };

  /** Moves the focus between rows, or closes on Escape. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);

      return;
    }
    const items = [...(rows?.querySelectorAll('button') ?? [])];
    const next = rowFor(
      event.key,
      items.indexOf(document.activeElement as HTMLButtonElement),
      items.length
    );

    if (next !== undefined) {
      event.preventDefault();
      items[next]?.focus();
    }
  };

  return (
    <div
      class={roomAddCpuRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-open={open() ? '' : undefined}
    >
      <img
        alt=""
        class={roomAddCpuBgRecipe({
          open: open(),
          preset: props.preset,
          theme: props.theme
        })}
        draggable="false"
        src={props.cardArtSrc}
      />
      <Show
        fallback={
          <button
            aria-expanded="false"
            aria-haspopup="menu"
            class={roomAddCpuTriggerRecipe({
              preset: props.preset,
              theme: props.theme
            })}
            onClick={() => {
              focusRows = true;
              setOpen(true);
            }}
            ref={(node) => {
              if (refocus) focusSoon(node);
              refocus = false;
            }}
            type="button"
          >
            <span
              class={roomAddCpuLabelRecipe({
                preset: props.preset,
                theme: props.theme
              })}
            >
              <FitLabel align="left" text={props.label} />
            </span>
          </button>
        }
        when={open()}
      >
        <div
          aria-label={props.label}
          class={roomCpuMenuRecipe({
            preset: props.preset,
            theme: props.theme
          })}
          onFocusOut={(event) => {
            // Leaving the rows (a click elsewhere, Tab) puts the caption back; moving between rows does not, nor does
            // the rows' own removal after a choice.
            if (
              open() &&
              !event.currentTarget.contains(event.relatedTarget as Node | null)
            )
              close(false);
          }}
          onKeyDown={onKeyDown}
          ref={(node) => {
            rows = node;
            // The first row takes the focus as the rows appear, so the keyboard continues from where it opened them.
            if (!focusRows) return;
            focusRows = false;
            queueMicrotask(() => {
              node.querySelector('button')?.focus();
            });
          }}
          role="menu"
        >
          <For each={props.options} keyed={false}>
            {(option) => (
              <button
                class={roomCpuMenuItemRecipe({
                  preset: props.preset,
                  theme: props.theme
                })}
                onClick={() => {
                  const { value } = option();

                  close(true);
                  props.onSelect(value);
                }}
                // One lit row for the pointer and the keyboard: hovering a row focuses it.
                onPointerEnter={(event) => {
                  event.currentTarget.focus();
                }}
                role="menuitem"
                tabindex={-1}
                type="button"
              >
                {option().label}
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
