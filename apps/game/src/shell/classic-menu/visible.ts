// spec: docs/specs/ui/classic-menu.md#control-layout
import type { MenuControl } from './layout.ts';

/** Original tab panels change visibility on selection; other controls inherit their parent's state. */
export function controlShown(
  control: MenuControl,
  tree: readonly MenuControl[],
  optionsTab: number,
  shopTab: number
): boolean {
  const panels = ['Videopanel', 'Audiopanel', 'Keyspanel', 'Miscpanel'];
  let current: MenuControl | undefined = control;
  while (current) {
    if (
      current.name === 'Recspanel' ||
      current.name === 'Recsbtn' ||
      current.name === 'ScreenShotType' ||
      current.fields.command?.includes('$sshot_type')
    )
      return false;
    const index = panels.indexOf(current.name);
    if (index >= 0) return index === optionsTab;
    if (current.name.startsWith('BuyItens_FrameC'))
      return current.name === `BuyItens_FrameC${String(shopTab + 1)}`;
    if (current.fields.visible === '0') return false;
    current = current.parent === null ? undefined : tree[current.parent];
  }
  return true;
}
