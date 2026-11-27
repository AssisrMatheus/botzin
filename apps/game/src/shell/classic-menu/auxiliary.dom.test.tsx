// spec: docs/specs/ui/classic-menu.md#control-layout
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuControl } from './layout.ts';

import {
  defaultPreferences,
  devicePreferences,
  writePreferences
} from '../../engine/device-preferences.ts';
import { createAuxiliary } from './auxiliary.tsx';

/** Minimal declared control passed through the production menu bindings. */
const control = (name: string, command = ''): MenuControl => ({
  fields: { command },
  height: 10,
  id: name,
  left: 0,
  line: 1,
  name,
  parent: null,
  top: 0,
  type: 'GuiControl',
  visible: true,
  width: 10
});

test('original controls update the device profile through WASM, expose keyboard editing', async () => {
  const module = await loadClassicMenuWasm(
    readFileSync(
      new URL(
        '../../../../../packages/classic-menu/dist/botzin_classic_menu.wasm',
        import.meta.url
      )
    )
  );
  if (!('ok' in module)) throw module;
  let aux!: ReturnType<typeof createAuxiliary>;
  let appliedResolution = 0;
  const view = render(() => {
    aux = createAuxiliary({
      /** The search fields start empty. */
      field: () => '',
      module,
      /** Identify this test guest. */
      nick: () => 'Guest 1',
      /** Observe the saved preference when the match dialog closes. */
      onGraphicsApplied: () => {
        appliedResolution = devicePreferences().resolution;
      },
      /** The test needs no notification dialog. */
      report: () => undefined,
      /** Select the keyboard panel. */
      tab: () => 2
    });
    return <main>{aux.content(control('OptRemapList'))}</main>;
  });
  try {
    await aux.activate(control('', 'OptionVolumeChange(1, 0);'));
    flush();
    expect(devicePreferences().music).toBe(15);
    expect(aux.text(control('ivolume'))).toBe('15');
    await aux.activate(control('', 'OptMiscSetMouse(0);'));
    expect(devicePreferences().sensitivity).toBe(90);
    await aux.activate(control('', 'OptionVideoChange($resolution, 1, 1);'));
    expect(devicePreferences().resolution).toBe(100);
    await aux.activate(control('', 'OptionsMenuGui.applyGraphics();'));
    expect(appliedResolution).toBe(50);
    expect(
      aux.active(control('', 'OptionVideoChange($bit_depth, 2, 0);'))
    ).toBe(false);
    expect(aux.checked(control('Teclasbtn'))).toBe(true);
    expect(
      view.container.querySelector('button[aria-label="Next Bot"]')
    ).toBeTruthy();
  } finally {
    view.unmount();
    writePreferences(defaultPreferences);
  }
});
