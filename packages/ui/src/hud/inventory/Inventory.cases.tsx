// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Inventory` (`Inventory.test.tsx`).
import { Inventory } from './Inventory.tsx';

export default {
  /** The tray hidden: the bar's ten empty slots. */
  hidden: () => (
    <Inventory
      items={[{ ammo: 100, item: 'singlecannon', mounted: true }]}
      shown={false}
    />
  ),
  /** Two weapons, the second mounted, its name showing, every variant set. */
  mounted: () => (
    <Inventory
      items={[
        {
          ammo: 100,
          item: 'singlecannon',
          label: 'G1 SINGLE CANNON',
          mounted: false
        },
        {
          ammo: 5,
          item: 'singlecannon',
          label: 'G1 SINGLE CANNON',
          mounted: true
        }
      ]}
      preset="classic"
      theme="original"
      weaponName={{ holdMs: 2000, text: 'G1 SINGLE CANNON' }}
    />
  )
};
