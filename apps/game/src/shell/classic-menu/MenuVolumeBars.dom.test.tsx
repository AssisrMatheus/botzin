// spec: docs/specs/ui/classic-menu.md#control-layout
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import {
  defaultPreferences,
  devicePreferences,
  loadDevicePreferences,
  writePreferences
} from '../../engine/device-preferences.ts';
import { createAuxiliary } from './auxiliary.tsx';
import { type MenuControl, type MenuLayouts } from './layout.ts';
import { type MenuBindings, MenuControls } from './MenuControls.tsx';

/** A progress control declared like the original options menu's bars. */
const bar = (name: string, top: number, profile = 'GuiGLProgressProfile') => ({
  fields: { extent: '302 16', position: '429 ' + String(top), profile },
  line: top,
  name,
  parent: null,
  type: 'GuiProgressCtrl'
});
const layouts: MenuLayouts = {
  'bars.gui': [
    bar('mvolume', 129),
    bar('ivolume', 158),
    bar('smouse', 71),
    bar('GameLobbyCargoProgress', 353, 'GuiGLBulkProgressProfile'),
    bar('HTValProgress', 474, 'GuiGLAvatarProgressProfile')
  ]
};

test('fresh device preferences start every volume at 25%', () => {
  expect(defaultPreferences).toMatchObject({ master: 25, music: 25, sim: 25 });
});

test('saved device volumes win over the 25% defaults', () => {
  const previous = devicePreferences();
  writePreferences({ master: 80, music: 0, sim: 100 });
  try {
    loadDevicePreferences();
    expect(devicePreferences()).toMatchObject({
      master: 80,
      music: 0,
      sim: 100
    });
  } finally {
    writePreferences(previous);
  }
});

test('clicking any position on a volume bar sets that percentage and other meters stay inert', () => {
  const set: [string, number][] = [];
  const bindings: MenuBindings = {
    /** Unused: the bars are passive until clicked. */
    activate: () => undefined,
    /** Every control is enabled. */
    active: () => true,
    /** No text fields here. */
    change: () => undefined,
    /** No checkable controls here. */
    checked: () => false,
    /** No shell contents here. */
    content: () => null,
    /** Records the percentage a click chose. */
    setMeter: (control: MenuControl, percent: number) => {
      set.push([control.name, percent]);
    },
    /** Every fixture control shows. */
    shown: () => true,
    /** The meters read 25. */
    text: () => '25'
  };
  const view = render(() => (
    <MenuControls
      artRoot="/menu"
      bindings={bindings}
      file="bars.gui"
      layouts={layouts}
    />
  ));
  try {
    const master = view.container.querySelector<HTMLElement>(
      '[data-menu-meter="mvolume"]'
    );
    expect(master).toBeTruthy();
    expect(view.container.querySelector('[data-menu-meter="smouse"]')).toBe(
      null
    );
    for (const [name, fill] of [
      ['GameLobbyCargoProgress', '--game-mask-cargo-cells'],
      ['HTValProgress', '--game-pattern-avatar-fill'],
      ['mvolume', '--game-mask-meter-stripes']
    ] as const) {
      const meter = view.container.querySelector(
        `[role="meter"][aria-label="${name}"]`
      );
      expect(meter?.getAttribute('aria-valuenow')).toBe('25');
      expect(meter?.querySelector('span[aria-hidden]')?.className).toContain(
        fill
      );
    }
    if (!master) return;
    /** A 200 px bar starting at x 100. */
    master.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect;
    /** The test dispatches events without a real pointer. */
    master.setPointerCapture = () => undefined;
    /** Always dragging. */
    master.hasPointerCapture = () => true;
    for (const [type, x] of [
      ['pointerdown', 100],
      ['pointerdown', 150],
      ['pointerdown', 300],
      ['pointermove', 250]
    ] as const) {
      const event = new Event(type, { bubbles: true }) as PointerEvent;
      Object.assign(event, { clientX: x, pointerId: 1 });
      master.dispatchEvent(event);
    }
    expect(set).toEqual([
      ['mvolume', 0],
      ['mvolume', 25],
      ['mvolume', 100],
      ['mvolume', 75]
    ]);
  } finally {
    view.unmount();
  }
});

test('the auxiliary maps each volume bar to its device preference and keeps the saved value', () => {
  const previous = devicePreferences();
  writePreferences({ master: 25, music: 25, sim: 25 });
  let aux!: ReturnType<typeof createAuxiliary>;
  const view = render(() => {
    aux = createAuxiliary({
      /** No search fields. */
      field: () => '',
      module: {
        /** Arrows are not used here. */
        stepOption: (_kind, value) => value
      },
      /** A test guest. */
      nick: () => 'Guest 1',
      /** No dialogs here. */
      report: () => undefined,
      /** The audio tab. */
      tab: () => 1
    });
    return <main />;
  });
  /** A volume bar control. */
  const control = (name: string): MenuControl => ({
    fields: {},
    height: 16,
    id: name,
    left: 0,
    line: 1,
    name,
    parent: null,
    top: 0,
    type: 'GuiProgressCtrl',
    visible: true,
    width: 302
  });
  try {
    aux.setMeter(control('mvolume'), 80);
    aux.setMeter(control('ivolume'), 0);
    aux.setMeter(control('gvolume'), 100);
    aux.setMeter(control('smouse'), 50);
    expect(devicePreferences()).toMatchObject({
      master: 80,
      music: 0,
      sensitivity: previous.sensitivity,
      sim: 100
    });
    flush();
    expect(aux.text(control('mvolume'))).toBe('80');
  } finally {
    view.unmount();
    writePreferences(previous);
  }
});
