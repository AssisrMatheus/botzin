// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/gamepad.md#on-screen-keyboard
import { PadKeyboard, type PadKeyboardProps } from '@botzin/ui/pad';
import { createSignal } from 'solid-js';
import { fn } from 'storybook/test';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    masked: false,
    onDelete: fn(),
    onDone: fn(),
    onKey: fn(),
    onShift: fn(),
    onSymbols: fn(),
    shift: false,
    symbols: false,
    value: 'Sala do Bot'
  },
  argTypes: {
    masked: { control: 'boolean' },
    shift: { control: 'boolean' },
    symbols: { control: 'boolean' },
    value: { control: 'text' }
  },
  component: PadKeyboard,
  /** A working keyboard: the keys edit the echoed value; shift and symbols toggle. */
  render: (args: PadKeyboardProps) => {
    const [value, setValue] = createSignal(args.value);
    const [shift, setShift] = createSignal(args.shift ?? false);
    const [symbols, setSymbols] = createSignal(args.symbols ?? false);
    return (
      <PadKeyboard
        {...args}
        onDelete={() => {
          setValue((text) => Array.from(text).slice(0, -1).join(''));
          args.onDelete();
        }}
        onKey={(text) => {
          setValue((current) => current + text);
          args.onKey(text);
        }}
        onShift={() => {
          setShift((on) => !on);
          args.onShift();
        }}
        onSymbols={() => {
          setSymbols((on) => !on);
          args.onSymbols();
        }}
        shift={shift()}
        symbols={symbols()}
        value={value()}
      />
    );
  },
  title: 'Pad/PadKeyboard'
});

/** Letters in lower case, echoing a room name. */
export const Letters = meta.story({});

/** Shift on: the rows in upper case. */
export const Shift = meta.story({ args: { shift: true } });

/** The symbol rows with the Portuguese accented letters. */
export const Symbols = meta.story({ args: { symbols: true } });

/** A password field: the echo line shows one dot per character. */
export const Password = meta.story({
  args: { masked: true, value: 'segredo' }
});
