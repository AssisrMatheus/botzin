// The match's activation and viewport sync (T-385, T-393): the cap is re-applied before the size is taken, `activate`
// takes the size once more after the HUD activates, and the first UI state is published last.
// spec: docs/specs/game/engine/scene-management.md#the-scene-lifecycle
import { describe, expect, test } from 'bun:test';

import type { RendererPort } from '../../renderer/renderer-binding.ts';
import type { Viewport } from '../../shell/game-bus.ts';
import type { ActivationDeps } from './activation.ts';

import { createActivation } from './activation.ts';
import { type MatchCells } from './frame.ts';

const SIZED: Viewport = {
  cssHeight: 1,
  cssWidth: 1,
  deviceHeight: 4,
  deviceWidth: 6,
  dpr: 1.5
};

/** An activation over fakes that log into one list. */
const make = (measured: Viewport = SIZED) => {
  const calls: string[] = [];
  const cells = { paused: false, viewport: SIZED } as unknown as MatchCells;
  let port: RendererPort | undefined;
  let resize: (() => void) | undefined;
  const deps = {
    /** Keeps the port. */
    bind: (bound: RendererPort) => {
      port = bound;
      calls.push('bind');

      return () => {
        calls.push('unbind');
      };
    },
    cap: {
      /** Logs. */
      apply: () => {
        calls.push('cap.apply');
      }
    },
    cells,
    controls: {
      /** Logs. */
      attach: () => {
        calls.push('controls.attach');

        return () => {
          calls.push('controls.detach');
        };
      }
    },
    /** Logs. */
    dispatchReady: () => {
      calls.push('ready');
    },
    hud: {
      /** Logs. */
      activate: () => {
        calls.push('hud.activate');
      },
      /** Logs. */
      setLabelsVisible: (visible: boolean) => {
        calls.push(`labels ${String(visible)}`);
      },
      /** Logs. */
      setPixelRatio: (dpr: number) => {
        calls.push(`dpr ${String(dpr)}`);
      }
    },
    /** The measured size. */
    measure: () => {
      calls.push('measure');

      return measured;
    },
    /** Logs. */
    reset: () => {
      calls.push('reset');
    },
    rig: {
      /** Logs. */
      fit: () => {
        calls.push('rig.fit');
      }
    },
    /** Keeps the listener. */
    subscribe: (listener: () => void) => {
      resize = listener;
      calls.push('subscribe');

      return () => {
        calls.push('unsubscribe');
      };
    }
  } as unknown as ActivationDeps;

  return {
    activation: createActivation(deps),
    calls,
    cells,
    /** The port handler of this fake or option. */
    port: () => port,
    /** The resize handler of this fake or option. */
    resize: () => resize
  };
};

describe('applyViewport', () => {
  test('re-applies the cap first, then takes the size, then fits the rig and the label ratio', () => {
    const { activation, calls, cells } = make();

    activation.applyViewport();

    expect(calls).toEqual(['cap.apply', 'measure', 'rig.fit', 'dpr 1.5']);
    expect(cells.viewport).toBe(SIZED);
  });

  test('a zero-sized viewport is taken but fits nothing', () => {
    const empty = { ...SIZED, deviceWidth: 0 };
    const { activation, calls, cells } = make(empty);

    activation.applyViewport();

    expect(calls).toEqual(['cap.apply', 'measure']);
    expect(cells.viewport).toBe(empty);
  });
});

describe('activate', () => {
  test('binds the bus, follows the viewport, attaches the controls, activates the HUD, takes the size again, then publishes ready', () => {
    const { activation, calls } = make();

    activation.activate();

    expect(calls).toEqual([
      'bind',
      'subscribe',
      'controls.attach',
      'hud.activate',
      'cap.apply',
      'measure',
      'rig.fit',
      'dpr 1.5',
      'ready'
    ]);
  });

  test('the bus port pauses the clock, shows the labels and restarts through the scene reset', () => {
    const { activation, calls, cells, port } = make();

    activation.activate();
    calls.length = 0;
    port()?.setPaused(true);
    port()?.setLabelsVisible(false);
    port()?.reset();

    expect(cells.paused).toBe(true);
    expect(calls).toEqual(['labels false', 'reset']);
  });

  test('a viewport change takes the size and the label ratio, without the cap', () => {
    const { activation, calls, resize } = make();

    activation.activate();
    calls.length = 0;
    resize()?.();

    expect(calls).toEqual(['measure', 'dpr 1.5']);
  });

  test('detach removes the listeners, then the viewport subscription, then the bus bindings', () => {
    const { activation, calls } = make();

    activation.activate();
    calls.length = 0;
    activation.detach();

    expect(calls).toEqual(['controls.detach', 'unsubscribe', 'unbind']);
  });

  test('detach before activate removes nothing and does not throw', () => {
    const { activation, calls } = make();

    activation.detach();

    expect(calls).toEqual([]);
  });
});
