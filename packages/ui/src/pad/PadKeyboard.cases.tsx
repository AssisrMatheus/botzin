// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `PadKeyboard` (`PadKeyboard.test.tsx`).
import { PadKeyboard } from './PadKeyboard.tsx';

/** Does nothing: the cases only render. */
const none = () => undefined;

/** The handlers every case passes. */
const handlers = {
  onDelete: none,
  onDone: none,
  onKey: none,
  onShift: none,
  onSymbols: none
};

export default {
  /** Letters, lower case, echoing a room name. */
  letters: () => <PadKeyboard {...handlers} value="Sala do Bot" />,
  /** A password field: the echo shows dots. */
  masked: () => <PadKeyboard {...handlers} masked value="segredo" />,
  /** Symbols with shift on, every variant set. */
  symbols: () => (
    <PadKeyboard
      {...handlers}
      preset="classic"
      shift
      symbols
      theme="original"
      value=""
    />
  )
};
