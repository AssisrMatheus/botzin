// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `InventorySlot` (`InventorySlot.test.tsx`).
import { InventorySlot } from './InventorySlot.tsx';

export default {
  /** An empty slot of the bar. */
  empty: () => <InventorySlot />,
  /** Slot 1, idle, 100 rounds. */
  idle: () => (
    <InventorySlot
      ammo={100}
      item="singlecannon"
      label="G1 SINGLE CANNON"
      number="1"
    />
  ),
  /** Slot 2, mounted, every variant set. */
  mounted: () => (
    <InventorySlot
      ammo={5}
      item="singlecannon"
      mounted
      number="2"
      preset="classic"
      theme="original"
    />
  )
};
