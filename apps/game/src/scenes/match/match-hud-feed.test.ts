import { describe, expect, test } from 'bun:test';

import { createGameBus } from '../../shell/game-bus.ts';
import { createMatchHudFeed } from './match-hud-feed.ts';

/** A tick report with the fields the HUD reads. */
const report = (tick: number, clock: null | number, power: number) =>
  ({
    events: [],
    snapshot: {
      camera: { follow: null },
      entities: [],
      hud: {
        ammo: null,
        clients: [],
        clockRemainingMs: clock,
        phase: 'active',
        power,
        roundLimit: 3,
        roundNum: 1,
        teamScores: [0, 0],
        tray: [],
        turnClient: 0,
        turnNum: 1,
        windDirection: [0, 0, 0],
        windSpeed: 0
      },
      simMs: tick * 32,
      tick
    }
  }) as never;

/** The match HUD feed. */
describe('match HUD feed', () => {
  test('replaces the bus match only when a drawn value changed; the per-tick values go to live', () => {
    const bus = createGameBus();
    const feed = createMatchHudFeed({
      bus,
      /** No crosshair, no lag icon. */
      hudFeed: () => ({ crosshair: undefined, lagging: false })
    });

    feed.tick(report(1, 15_000, 0), true);

    const first = bus.getState().match;

    expect(first?.phase).toBe('active');

    feed.tick(report(2, 14_968, 0), true);
    feed.tick(report(3, 14_936, 0), true);

    expect(bus.getState().match).toBe(first);
    expect(bus.live.tick).toBe(3);
    expect(bus.live.clockMs).toBe(14_936);
    expect(bus.live.clockRunning).toBe(true);
  });
});
