// spec: docs/specs/ui/classic-menu.md#control-layout
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createSignal } from 'solid-js';

import {
  defaultPreferences,
  devicePreferences,
  writePreferences
} from '../../engine/device-preferences.ts';
import { createAuxiliary } from './auxiliary.tsx';
import { type MenuLayouts } from './layout.ts';
import { type MenuBindings, MenuControls } from './MenuControls.tsx';
import { controlShown } from './visible.ts';

/** The original Misc panel and its Sensitivity row, as declared at optionsMenuGui.gui:652-720. */
const layouts: MenuLayouts = {
  'optionsMenuGui.gui': [
    {
      fields: { extent: '800 372', position: '0 228' },
      line: 652,
      name: 'Miscpanel',
      parent: null,
      type: 'GuiControl'
    },
    {
      fields: {
        bitmap: './menu/options/dec',
        command: 'OptMiscSetMouse(0);',
        extent: '20 20',
        position: '404 69'
      },
      line: 675,
      name: '',
      parent: 0,
      type: 'GuiBitmapButtonCtrl'
    },
    {
      fields: {
        extent: '302 16',
        position: '429 71',
        profile: 'GuiGLProgressProfile'
      },
      line: 709,
      name: 'smouse',
      parent: 0,
      type: 'GuiProgressCtrl'
    }
  ]
};

test('the Precision row steps and clamps precision and shows on the Misc panel only', async () => {
  const module = await loadClassicMenuWasm(
    readFileSync(
      new URL(
        '../../../../../packages/classic-menu/dist/botzin_classic_menu.wasm',
        import.meta.url
      )
    )
  );
  if (!('ok' in module)) throw module;
  const [tab, setTab] = createSignal(3);
  let aux!: ReturnType<typeof createAuxiliary>;
  const view = render(() => {
    aux = createAuxiliary({
      /** No edit fields. */
      field: () => '',
      module,
      /** A fixed guest. */
      nick: () => 'Guest 1',
      /** No dialogs. */
      report: () => undefined,
      tab
    });
    const bindings: MenuBindings = {
      /** Routes a press through the production handler. */
      activate: (c) => {
        void aux.activate(c);
      },
      /** Every control is enabled. */
      active: () => true,
      /** No text fields here. */
      change: () => undefined,
      /** No toggles here. */
      checked: () => false,
      /** No shell contents here. */
      content: () => null,
      /** Only the selected tab's controls show. */
      shown: (c, tree) => controlShown(c, tree, tab(), 0),
      /** Meters read the stored preference. */
      text: (c) => aux.text(c) ?? ''
    };
    return (
      <MenuControls
        artRoot="/menu"
        bindings={bindings}
        file="optionsMenuGui.gui"
        layouts={layouts}
      />
    );
  });
  try {
    /** Clicks one arrow of the Precision row. */
    const press = (art: 'dec' | 'inc') => {
      view.container
        .querySelector<HTMLElement>(
          `[data-control$="precision-Precision${art === 'dec' ? 'Dec' : 'Inc'}"] button`
        )
        ?.click();
      flush();
    };
    /** The Precision meter's reading. */
    const reading = () =>
      view.container
        .querySelector('[role="meter"][aria-label="Precision"]')
        ?.getAttribute('aria-valuenow');
    expect(reading()).toBe('50');
    expect(
      view.container.querySelector('[data-menu-value="PrecisionLabel"]')
        ?.textContent
    ).toBe('Precision');
    // The Precision row sits 40 units below the Sensitivity row.
    /** The CSS top of one control of the row. */
    const row = (name: string) =>
      view.container
        .querySelector<HTMLElement>(`[data-control$="${name}"]`)
        ?.style.getPropertyValue('top');
    expect(row('precision-PrecisionDec')).toBe('337px');
    press('dec');
    expect(devicePreferences().precision).toBe(40);
    expect(devicePreferences().sensitivity).toBe(100);
    expect(reading()).toBe('40');
    press('inc');
    press('inc');
    press('inc');
    press('inc');
    press('inc');
    press('inc');
    expect(devicePreferences().precision).toBe(100);
    for (let i = 0; i < 12; i += 1) press('dec');
    expect(devicePreferences().precision).toBe(10);
    writePreferences({ precision: 20 });
    flush();
    expect(reading()).toBe('20');
    setTab(0);
    flush();
    expect(view.container.querySelector('[aria-label="Precision"]')).toBe(null);
    expect(view.container.querySelector('[data-menu-value]')).toBe(null);
  } finally {
    view.unmount();
    writePreferences(defaultPreferences);
  }
});
