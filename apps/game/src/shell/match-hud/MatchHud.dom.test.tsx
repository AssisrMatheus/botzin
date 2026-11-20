// spec: docs/specs/ui/hud.md#layout
// The match HUD layer on a real bus: nothing before the match, then every element anchored in the Classic scale layer
// at its site; the zoom keys step the user's multiplier on the bus (ADR 0035 Decision 4, option B); unmounting gives
// the keys back.
import { captureConsole } from '@botzin/ui-testing/console';
import { flush, render } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { createGameBus } from '../game-bus.ts';
import { hudPlacement } from './hud-layout.ts';
import { matchAt } from './hud-test-support.tsx';
import { MatchHud } from './MatchHud.tsx';

/**
 * Presses a zoom chord on the window.
 * @param key the key
 */
const zoomKey = (key: string) => {
  window.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, key }));
};

describe('MatchHud', () => {
  test('the layer is empty outside a match; in a match the ten anchored elements sit at their sites', () => {
    const bus = createGameBus();
    const view = render(() => (
      <main>
        <MatchHud bus={bus} />
      </main>
    ));
    const layer = view.container.querySelector('[data-ui-scale-layer]');
    expect(layer).not.toBeNull();
    expect(layer?.querySelector('[data-game-ui]')).toBeNull();
    bus.dispatch({ match: matchAt(), type: 'match/update' });
    flush();
    const anchored = [
      ...view.container.querySelectorAll<HTMLElement>('[data-hud-element]')
    ];
    expect(anchored.map((element) => element.dataset.hudElement)).toEqual([
      'Score',
      'TeamBalance',
      'MOTDArea',
      'RoundTimer',
      'GameLeaderboard',
      'ChatWindow',
      'ChatInput',
      'AimDirection',
      'PowerBar',
      'Inventory'
    ]);
    const inventory = anchored.at(-1);
    expect(inventory?.style.getPropertyValue('--anchor-inset-right')).toBe(
      'calc(0% + 0px)'
    );
    expect(layer?.querySelector('[data-anchor-layer]')).not.toBeNull();
    view.unmount();
  });

  // T-415: the e2e console check caught `[STRICT_READ_UNTRACKED]` on the atlases handed to `AtlasesContext`; Solid's
  // development build reports such reads as console warnings, so mounting the HUD into a match must log none.
  test('mounting into a match logs no Solid diagnostic', () => {
    const capture = captureConsole();
    try {
      const bus = createGameBus();
      const view = render(() => (
        <main>
          <MatchHud bus={bus} />
        </main>
      ));
      bus.dispatch({ match: matchAt(), type: 'match/update' });
      flush();
      view.unmount();
    } finally {
      capture.restore();
    }
    expect(capture.logs).toEqual([]);
  });

  test("Ctrl + and Ctrl - step the multiplier, Ctrl 0 resets it; unmounted, the keys are the browser's again", () => {
    const bus = createGameBus();
    const view = render(() => <MatchHud bus={bus} />);
    zoomKey('=');
    expect(bus.getState().settings.userScale).toBe(1.25);
    zoomKey('-');
    zoomKey('-');
    expect(bus.getState().settings.userScale).toBe(0.75);
    zoomKey('0');
    expect(bus.getState().settings.userScale).toBe(1);
    view.unmount();
    zoomKey('=');
    expect(bus.getState().settings.userScale).toBe(1);
  });

  test('placements put each box where the 800x600 frame has it', () => {
    expect(hudPlacement('Score')).toEqual({
      offset: [0, 0],
      selfSite: 'top-left',
      target: { kind: 'layer' },
      targetSite: 'top-left'
    });
    expect(hudPlacement('RoundTimer').offset).toEqual([0, 0]);
    expect(hudPlacement('ChatWindow').offset).toEqual([19, -75]);
    expect(hudPlacement('ChatInput').offset).toEqual([0, -53]);
    expect(hudPlacement('PowerBar').offset).toEqual([106, 0]);
    expect(hudPlacement('Inventory').offset).toEqual([0, 0]);
  });
});
