// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Slot` (`Slot.test.tsx`).
import { Slot } from './Slot.tsx';

export default {
  /** An idle slot with content. */
  idle: () => <Slot>icon</Slot>,
  /** A mounted slot, every variant set. */
  mounted: () => (
    <Slot class="size-12" mounted preset="classic" theme="original" />
  )
};
