// spec: docs/specs/ui/hud.md#aimdirection
// ADR 0040
// INV-UI-001
// The aim container on a real bus (T-421): degrees with one decimal from the live aim at mount, then from `aim/set`
// only, moved between the shown aim and the event's over the event's duration on the tween clock; blank while the
// client does not control its bot.
import { flush, screen } from '@botzin/ui-testing/render';
import {
  advanceTweens,
  leakedTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';

import { AimDirectionContainer } from './AimDirectionContainer.tsx';
import { aimAngle, aimDirection } from './hud-rules.ts';
import { busInMatch, matchAt, renderHud } from './hud-test-support.tsx';

/** One sim tick, milliseconds. */
const TICK_MS = 32;

/**
 * One axis's text, once Solid has applied the writes.
 * @param axis the axis
 * @returns the text
 */
const axis = (axis: 'angle' | 'direction') => {
  flush();

  return screen
    .getByRole('group', { name: 'Aim' })
    .querySelector(`[data-axis="${axis}"]`)?.textContent;
};

/**
 * The texts the sim's aim shows (`"%4.1f"`).
 * @param pitch radians
 * @param yaw radians
 * @returns the angle and direction texts
 */
const texts = (pitch: number, yaw: number) => [
  aimAngle(pitch).toFixed(1),
  aimDirection(yaw).toFixed(1)
];

describe('AimDirectionContainer', () => {
  test('starts from the live aim; the original frames read 53.9 at stored yaw 2.2; blank in flight', () => {
    const bus = busInMatch();
    renderHud(() => <AimDirectionContainer bus={bus} />);
    expect([axis('angle'), axis('direction')]).toEqual(['0.0', '0.0']);
    bus.emit({
      durationMs: 0,
      pitch: (12.5 * Math.PI) / 180,
      type: 'aim/set',
      yaw: 2.2
    });
    expect([axis('angle'), axis('direction')]).toEqual(['12.5', '53.9']);
    bus.dispatch({ match: matchAt({ phase: 'flying' }), type: 'match/update' });
    expect([axis('angle'), axis('direction')]).toEqual(['', '']);
  });

  test('a waiting player has blank aim boxes and a spectator following the bot sees its aim', () => {
    const bus = busInMatch({ turnClient: 1 }, { pitch: 0.1, yaw: 1 });
    bus.dispatch({ seats: [0], type: 'match/local-seats' });
    renderHud(() => <AimDirectionContainer bus={bus} />);
    expect([axis('angle'), axis('direction')]).toEqual(['', '']);
    bus.dispatch({
      spectator: { freeCamera: false, trajectory: true },
      type: 'spectator/view'
    });
    expect([axis('angle'), axis('direction')]).toEqual(texts(0.1, 1));
  });

  test('follows events only: a tick that changes the live aim and sends no event moves nothing', () => {
    const bus = busInMatch({}, { pitch: 0.1, yaw: 1 });
    renderHud(() => <AimDirectionContainer bus={bus} />);
    const before = texts(0.1, 1);
    expect([axis('angle'), axis('direction')]).toEqual(before);
    for (let tick = 1; tick <= 30; tick += 1) {
      bus.dispatch({
        aim: { pitch: 0.1 + tick * 0.01, yaw: 1 + tick * 0.02 },
        match: matchAt({ simMs: 1000 + tick * TICK_MS }),
        type: 'match/update'
      });
      advanceTweens(TICK_MS);
    }
    expect([axis('angle'), axis('direction')]).toEqual(before);
  });

  test('a 2 s turn: one event per tick, each tweened over its tick; start, middle and end read the sim', () => {
    const bus = busInMatch({}, { pitch: 0, yaw: 0.5 });
    const view = renderHud(() => <AimDirectionContainer bus={bus} />);
    // The mouse turns by a different amount each tick (`controls.ts` `mouseMove`), so the events carry values, not a rate.
    const ticks = Math.round(2000 / TICK_MS);
    /**
     * The sim's aim at a tick of the turn.
     * @param tick the tick
     * @returns the pitch and yaw, radians
     */
    const aim = (tick: number) => ({
      pitch: Math.min(1.4, 0.004 * tick * (1 + (tick % 3) / 2)),
      yaw: 0.5 + 0.03 * tick + 0.002 * (tick % 5)
    });
    let events = 0;
    const read: Record<string, string[]> = {};
    advanceTweens(1);
    read.start = [axis('angle') ?? '', axis('direction') ?? ''];
    for (let tick = 1; tick <= ticks; tick += 1) {
      const { pitch, yaw } = aim(tick);
      bus.emit({ durationMs: TICK_MS, pitch, type: 'aim/set', yaw });
      events += 1;
      advanceTweens(TICK_MS);
      advanceTweens(TICK_MS);
      if (tick === Math.floor(ticks / 2)) {
        read.middle = [axis('angle') ?? '', axis('direction') ?? ''];
        expect(read.middle).toEqual(texts(pitch, yaw));
      }
    }
    settleTweens();
    const last = aim(ticks);
    expect(read.start).toEqual(texts(0, 0.5));
    expect([axis('angle'), axis('direction')]).toEqual(
      texts(last.pitch, last.yaw)
    );
    expect(events).toBe(ticks);
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('a readout removed in the middle of a change stops its tween', () => {
    const bus = busInMatch({}, { pitch: 0, yaw: 1 });
    const view = renderHud(() => <AimDirectionContainer bus={bus} />);
    advanceTweens(1);
    bus.emit({ durationMs: 320, pitch: 0.5, type: 'aim/set', yaw: 1.5 });
    advanceTweens(160);
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('between two ticks it shows values between them, never past the new one', () => {
    const bus = busInMatch({}, { pitch: 0, yaw: 1 });
    renderHud(() => <AimDirectionContainer bus={bus} />);
    advanceTweens(1);
    bus.emit({ durationMs: 320, pitch: 0.5, type: 'aim/set', yaw: 1.5 });
    advanceTweens(160);
    const angle = Number(axis('angle'));
    const direction = Number(axis('direction'));
    expect(angle).toBeGreaterThan(0);
    expect(angle).toBeLessThan(aimAngle(0.5));
    expect(direction).toBeLessThan(aimDirection(1));
    expect(direction).toBeGreaterThan(aimDirection(1.5));
    settleTweens();
    expect([axis('angle'), axis('direction')]).toEqual(texts(0.5, 1.5));
  });

  test('the heading turns the short way across the direction box wrap', () => {
    // Yaw just below pi shows a direction just above 0; just past pi it shows just below 360.
    const bus = busInMatch({}, { pitch: 0, yaw: Math.PI - 0.05 });
    renderHud(() => <AimDirectionContainer bus={bus} />);
    advanceTweens(1);
    bus.emit({
      durationMs: 320,
      pitch: 0,
      type: 'aim/set',
      yaw: -Math.PI + 0.05
    });
    advanceTweens(160);
    const middle = Number(axis('direction'));
    expect(middle < 3 || middle > 357).toBe(true);
    settleTweens();
    expect(axis('direction')).toBe(texts(0, -Math.PI + 0.05)[1]);
  });
});
