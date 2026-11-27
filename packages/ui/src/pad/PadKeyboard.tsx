// spec: docs/specs/ui/gamepad.md#on-screen-keyboard
// The small on-screen keyboard a pad types with (design section 4, "Text fields"): a steel panel with the field's value
// on a blue display echo line, a 10 x 4 grid of the menus' silver keys and a row of special keys. It is a modal scope
// (`data-pad-scope`), so the pad navigation moves among its keys with the same spatial rule as the menus. Pure: the
// container owns the field, the shift and symbol states, and the pad buttons that act as keys (X delete, Y space, L3
// shift, LT symbols, Start done, B close). No instruction text: key caps only.
import type { JSX } from '@solidjs/web';

import { For, omit, useContext } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { Button } from '../button/Button.tsx';
import { Display } from '../display/Display.tsx';
import { MessagesContext, resolveText } from '../lib/messages.ts';
import { Panel } from '../panel/Panel.tsx';
import { FitLabel } from '../text/FitLabel.tsx';
import { padKeyboardParts, padKeyboardRecipe } from './pad.recipe.ts';

/** The letter rows: digits, then three QWERTY rows with the punctuation a nickname or a chat line needs. */
export const PAD_KEYBOARD_LETTERS = [
  '1234567890',
  'qwertyuiop',
  "asdfghjkl'",
  'zxcvbnm,.?'
] as const;

/** The symbol rows: punctuation and the Portuguese accented letters (`áàâãéêíóôõúç`). */
export const PAD_KEYBOARD_SYMBOLS = [
  '!@#$%&*()-',
  'áàâãéêíóôõ',
  'úüçñ_+=/:;',
  '"<>[]{}~^`'
] as const;

/** Props of `PadKeyboard`. */
export type PadKeyboardProps = Omit<ElementProps<'div'>, 'children'> &
  PresetThemeProps & {
    /** The accessible name of the keyboard; `pad_osk_label` when left out. */
    readonly label?: string;
    /** Echo the value as dots (a password field). */
    readonly masked?: boolean;
    /** Deletes the character before the caret. */
    readonly onDelete: () => void;
    /** Submits the field and closes the keyboard. */
    readonly onDone: () => void;
    /** Types one character (a key, or a space). */
    readonly onKey: (text: string) => void;
    /** Toggles upper case. */
    readonly onShift: () => void;
    /** Toggles the symbol rows. */
    readonly onSymbols: () => void;
    /** Upper case on. */
    readonly shift?: boolean;
    /** The symbol rows on. */
    readonly symbols?: boolean;
    /** The field's current value. */
    readonly value: string;
  };

/** Which special key: the names the container finds them by (`data-pad-key`). */
export type PadKeyboardSpecial =
  'delete' | 'done' | 'shift' | 'space' | 'symbols';

/** Shift's arrow, drawn in the key's text colour. */
const ShiftIcon = () => (
  <svg aria-hidden="true" class={padKeyboardParts.icon} viewBox="0 0 12 12">
    <path
      d="M6 1.5 1.5 6.5H4V10.5H8V6.5H10.5Z"
      fill="none"
      stroke="currentColor"
      stroke-linejoin="round"
      stroke-width="1.2"
    />
  </svg>
);

/** Delete's left-pointing tag with a cross, drawn in the key's text colour. */
const DeleteIcon = () => (
  <svg aria-hidden="true" class={padKeyboardParts.icon} viewBox="0 0 16 12">
    <path
      d="M5 1.5H14.5V10.5H5L1 6Z M8 4 11.5 8 M11.5 4 8 8"
      fill="none"
      stroke="currentColor"
      stroke-linejoin="round"
      stroke-width="1.2"
    />
  </svg>
);

/** The space bar's bracket, drawn in the key's text colour. */
const SpaceIcon = () => (
  <svg aria-hidden="true" class={padKeyboardParts.icon} viewBox="0 0 24 12">
    <path
      d="M2 5V9H22V5"
      fill="none"
      stroke="currentColor"
      stroke-linejoin="round"
      stroke-width="1.2"
    />
  </svg>
);

/**
 * The on-screen keyboard.
 * @param props the keyboard's props
 * @returns the modal keyboard element
 */
export function PadKeyboard(props: PadKeyboardProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'label',
    'masked',
    'onDelete',
    'onDone',
    'onKey',
    'onShift',
    'onSymbols',
    'preset',
    'shift',
    'symbols',
    'theme',
    'value'
  );
  /**
   * The characters of the current rows, upper-cased while shift is on.
   * @returns four strings of ten characters
   */
  const rows = () => {
    const source = props.symbols ? PAD_KEYBOARD_SYMBOLS : PAD_KEYBOARD_LETTERS;
    return props.shift ? source.map((row) => row.toUpperCase()) : source;
  };
  /**
   * Every key of the grid in reading order.
   * @returns forty characters
   */
  const keys = () => rows().flatMap((row) => Array.from(row));
  /**
   * What the echo line shows.
   * @returns the value, or one dot per character for a password
   */
  const echo = () =>
    props.masked ? '•'.repeat(Array.from(props.value).length) : props.value;
  /**
   * One special key.
   * @param name the key's name
   * @param label its accessible name
   * @param onClick what it does
   * @param body its cap
   * @param pressed its toggle state, when it is a toggle
   * @returns the key
   */
  const special = (
    name: PadKeyboardSpecial,
    label: string,
    onClick: () => void,
    body: JSX.Element,
    pressed?: boolean
  ) => (
    <Button
      // A text cap that is not the key's name (`#&ç`) is hidden from the name; the name is then the hidden text.
      aria-label={name === 'symbols' ? undefined : label}
      aria-pressed={
        pressed === undefined ? undefined : pressed ? 'true' : 'false'
      }
      class={
        name === 'space'
          ? padKeyboardParts.space
          : name === 'done'
            ? padKeyboardParts.done
            : padKeyboardParts.special
      }
      data-pad-key={name}
      onClick={onClick}
      size="sm"
    >
      {body}
      {name === 'symbols' ? <span class="sr-only">{label}</span> : null}
    </Button>
  );
  return (
    <Panel
      {...rest}
      aria-label={resolveText(messages, 'pad_osk_label', {}, props.label)}
      aria-modal="true"
      class={padKeyboardRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-pad-keyboard=""
      data-pad-scope=""
      role="dialog"
    >
      <Display class={padKeyboardParts.echo} data-pad-echo="">
        {echo()}
        <span aria-hidden="true" class={padKeyboardParts.caret} />
      </Display>
      <div class={padKeyboardParts.keys}>
        <For each={keys()} keyed={false}>
          {(key) => (
            <Button
              class={padKeyboardParts.key}
              data-pad-key={key()}
              onClick={() => {
                props.onKey(key());
              }}
              size="sm"
            >
              {key()}
            </Button>
          )}
        </For>
      </div>
      <div class={padKeyboardParts.specials}>
        {special(
          'shift',
          resolveText(messages, 'pad_osk_shift', {}),
          props.onShift,
          <ShiftIcon />,
          Boolean(props.shift)
        )}
        {special(
          'symbols',
          resolveText(messages, 'pad_osk_symbols', {}),
          props.onSymbols,
          <span aria-hidden="true">{props.symbols ? 'abc' : '#&ç'}</span>,
          Boolean(props.symbols)
        )}
        {special(
          'space',
          resolveText(messages, 'pad_osk_space', {}),
          () => {
            props.onKey(' ');
          },
          <SpaceIcon />
        )}
        {special(
          'delete',
          resolveText(messages, 'pad_osk_delete', {}),
          props.onDelete,
          <DeleteIcon />
        )}
        {special(
          'done',
          resolveText(messages, 'pad_osk_done', {}),
          props.onDone,
          <FitLabel text={resolveText(messages, 'pad_osk_done', {})} />
        )}
      </div>
    </Panel>
  );
}
