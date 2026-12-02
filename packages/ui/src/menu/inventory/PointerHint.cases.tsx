// spec: docs/specs/ui/classic-menu.md#control-layout
import { PointerHint } from './PointerHint.tsx';

export default {
  /** Button with a keyboard and pointer description. */
  described: () => <PointerHint hint="Range 25m">Assault rifle</PointerHint>,
  /** The same control with no documented description. */
  plain: () => <PointerHint>Teleport gun</PointerHint>
};
