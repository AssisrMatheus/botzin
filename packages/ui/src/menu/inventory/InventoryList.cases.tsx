// spec: docs/specs/ui/testing.md#server-rendering
import { type InventoryItem, InventoryList } from './InventoryList.tsx';

/** Deterministic placeholder icon SVG for server and story fixtures. */
const PLACEHOLDER_ICON =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#182230"/><rect x="6" y="6" width="28" height="28" fill="#4f8cc9"/></svg>'
  );

/** Fixture items spanning equipped, idle, and generation-mismatched rows. */
export const inventoryFixtureItems: readonly InventoryItem[] = [
  {
    categoryLabel: 'Weapon',
    dx: 0,
    equipped: true,
    ht: 0,
    iconSrc: PLACEHOLDER_ICON,
    id: 1,
    iq: 0,
    label: 'G1 ASSAULT RIFLE',
    payload: 1,
    priceText: 'Free',
    selected: true,
    st: 30,
    tooltip:
      'Attack 30 · Range 25m · Weight 1\nA basic rifle with little wind drift.'
  },
  {
    categoryLabel: 'Engineering',
    dx: 0,
    equipped: false,
    genMismatch: true,
    ht: 0,
    iconSrc: PLACEHOLDER_ICON,
    id: 11,
    iq: 0,
    label: 'G2 TELEPORT GUN',
    payload: 2,
    priceText: '$420000/0',
    selected: false,
    st: 0
  }
];

export default {
  /** Avatar inventory grid rendered on the server. */
  avatar: () => (
    <InventoryList
      activeStripText="active"
      items={inventoryFixtureItems}
      mode="avatar"
    />
  ),
  /** Vertical room lobby inventory list rendered on the server. */
  lobby: () => (
    <InventoryList
      activeStripText="ativado"
      items={inventoryFixtureItems}
      mode="lobby"
    />
  ),
  /** Three-column shop grid rendered on the server. */
  shop: () => <InventoryList items={inventoryFixtureItems} mode="shop" />
};
