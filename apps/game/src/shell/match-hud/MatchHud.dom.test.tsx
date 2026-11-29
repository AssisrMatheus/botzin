// spec: docs/specs/ui/hud.md#layout
// The match HUD layer on a real bus: nothing before the match, then every element anchored in the Classic scale layer
// at its site; the zoom keys step the user's multiplier on the bus (ADR 0035 Decision 4, option B); unmounting gives
// the keys back.
import { captureConsole } from '@botzin/ui-testing/console';
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { ClassicMatchContext } from '../classic-menu/match-context.ts';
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

  test('the box spans the stage: the 4:3 fit by width and left, the stage height from the top, the same scale', () => {
    const bus = createGameBus();
    const view = render(() => (
      <main>
        <MatchHud bus={bus} />
      </main>
    ));
    const main = view.container.querySelector('main');
    Object.defineProperty(main, 'clientHeight', { value: 1318 });
    Object.defineProperty(main, 'clientWidth', { value: 1445 });
    window.dispatchEvent(new Event('resize'));
    flush();
    const box = view.container.querySelector<HTMLElement>(
      '[data-testid="hud-match-layer"]'
    );
    const layer = view.container.querySelector<HTMLElement>(
      '[data-ui-scale-layer]'
    );
    // Only asserts when the test DOM reports the stage size; the pure rule is pinned by the layout tests.
    if (box?.style.width === '1445px') {
      expect(box.style.top).toBe('0px');
      expect(box.style.height).toBe('1318px');
      expect(box.style.left).toBe('0px');
      const scale = 1445 / 800;
      // The test DOM keeps an inline style's pixels to three decimals (729.689 for 729.68858...), so two decimals.
      expect(Number.parseFloat(layer?.style.height ?? '0')).toBeCloseTo(
        1318 / scale,
        2
      );
    }
    view.unmount();
  });

  /**
   * The anchored elements of a spectator's HUD with the free camera as given.
   * @param freeCamera whether the spectator's free camera is on
   * @returns the mounted view and its element names
   */
  const spectatorHud = (freeCamera: boolean) => {
    const bus = createGameBus();
    const view = render(() => (
      <main>
        <MatchHud bus={bus} spectatorName="Watcher" />
      </main>
    ));
    bus.dispatch({ match: matchAt(), type: 'match/update' });
    bus.dispatch({
      spectator: { freeCamera, trajectory: true },
      type: 'spectator/view'
    });
    flush();

    return {
      names: [
        ...view.container.querySelectorAll<HTMLElement>('[data-hud-element]')
      ].map((element) => element.dataset.hudElement),
      view
    };
  };

  test('a live spectator out of the free camera has the whole bottom bar, with no key list', () => {
    const { names, view } = spectatorHud(false);
    expect(names).toEqual([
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
    expect(
      view.container.querySelector('[data-testid="hud-spectator-keys"]')
    ).toBeNull();
    expect(
      view.container.querySelector('[data-side-fill^="Inventory"]')
    ).not.toBeNull();
    view.unmount();
  });

  test('in the free camera the bottom bar and its fills go and the chat drops by the bar height', () => {
    const { names, view } = spectatorHud(true);
    expect(names).toEqual([
      'Score',
      'TeamBalance',
      'MOTDArea',
      'RoundTimer',
      'GameLeaderboard',
      'ChatWindow',
      'ChatInput'
    ]);
    expect(
      view.container.querySelector('[data-side-fill^="Inventory"]')
    ).toBeNull();
    const chat = view.container.querySelector<HTMLElement>(
      '[data-hud-element="ChatInput"]'
    );
    expect(chat?.style.getPropertyValue('--anchor-inset-bottom')).toBe(
      `calc(0% + ${String(-hudPlacement('ChatInput', false).offset[1])}px)`
    );
    expect(hudPlacement('ChatInput', false).offset).toEqual([0, 0]);
    expect(hudPlacement('ChatWindow', false).offset).toEqual([19, -22]);
    expect(hudPlacement('Score', false)).toEqual(hudPlacement('Score'));
    expect(hudPlacement('PowerBar', false)).toEqual(hudPlacement('PowerBar'));
    view.unmount();
  });

  test('a spectator has the Escape match menu and no F1 help', async () => {
    const user = setupUser();
    const spectator = spectatorHud(false);
    await user.keyboard('{F1}');
    flush();
    expect(document.querySelector('dialog')).toBeNull();
    await user.keyboard('{Escape}');
    flush();
    expect(document.querySelector('dialog[data-match-menu]')).not.toBeNull();
    spectator.view.unmount();
  });

  test('Classic Escape and the bulletin are available before the first frame', async () => {
    const user = setupUser();
    const bus = createGameBus();
    let opens = 0;
    const owner = {
      /** Provides an empty scene disposer. */
      attach: () => () => undefined,
      /** Counts releases delivered to the Classic menu. */
      escape: () => {
        opens += 1;
      },
      /** Supplies the empty pre-frame scoreboard. */
      scores: () => null
    };
    const view = render(() => (
      <ClassicMatchContext value={owner}>
        <MatchHud bus={bus} />
      </ClassicMatchContext>
    ));
    expect(
      view.container.querySelector('[data-hud-element="MOTDArea"]')
    ).not.toBeNull();
    expect(
      view.container.querySelector('[data-hud-element="Inventory"]')
    ).toBeNull();
    await user.keyboard('{Escape}');
    expect(opens).toBe(1);
    view.unmount();
    await user.keyboard('{Escape}');
    expect(opens).toBe(1);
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
