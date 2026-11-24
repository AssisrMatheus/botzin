import { describe, expect, test } from 'bun:test';

import { createGameBus } from '../../shell/game-bus.ts';
import { createMatchHudFeed } from './match-hud-feed.ts';

/** The active bot's aim in a report: bot 1, followed by the camera. */
type Aim = { readonly pitch: number; readonly yaw: number };

/** A tick report with the fields the HUD reads; with `aim`, bot 1 is the followed bot and has that aim. */
const report = (tick: number, clock: null | number, power: number, aim?: Aim) =>
  ({
    events: [],
    snapshot: {
      camera: { follow: aim === undefined ? null : 1 },
      entities:
        aim === undefined
          ? []
          : [
              {
                curr: { pitch: aim.pitch, position: [0, 0, 0], yaw: aim.yaw },
                health: 100,
                id: 1,
                kind: 'bot',
                maxHealth: 100,
                mountedWeapon: null
              }
            ],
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
  test('the crosshair follows the rendered camera between ticks', () => {
    const bus = createGameBus();
    const feed = createMatchHudFeed({
      bus,
      /** The first tick is in chase view. */
      hudFeed: () => ({ crosshair: undefined, lagging: false })
    });
    const atEye = { firstPerson: true, mode: 0, targetHealth: null } as const;
    feed.tick(report(1, 15_000, 0), false);
    feed.frameCrosshair(atEye);
    const drawn = bus.getState().match;
    expect(drawn?.crosshair).toEqual(atEye);
    feed.frameCrosshair(atEye);
    expect(bus.getState().match).toBe(drawn);
    expect(bus.live.tick).toBe(1);
  });
  // ADR 0040, T-421
  test('a turning bot never replaces the bus match: its aim goes to live and to aim/set only', () => {
    const bus = createGameBus();
    const feed = createMatchHudFeed({
      bus,
      /** No crosshair, no lag icon. */
      hudFeed: () => ({ crosshair: undefined, lagging: false })
    });
    const sent: { pitch: number; yaw: number }[] = [];

    bus.onEvent((event) => {
      if (event.type === 'aim/set')
        sent.push({ pitch: event.pitch, yaw: event.yaw });
    });
    feed.tick(report(1, 15_000, 0, { pitch: 0, yaw: 1 }), true);

    const first = bus.getState().match;

    for (let tick = 2; tick <= 40; tick += 1) {
      feed.tick(
        report(tick, 15_000 - tick * 32, 0, {
          pitch: tick * 0.01,
          yaw: 1 + tick * 0.02
        }),
        true
      );
    }

    expect(bus.getState().match).toBe(first);
    expect(bus.live.pitch).toBeCloseTo(0.4, 12);
    expect(bus.live.yaw).toBeCloseTo(1.8, 12);
    expect(sent).toHaveLength(40);
    expect(sent.at(-1)).toEqual({ pitch: 0.4, yaw: 1 + 40 * 0.02 });
  });
});
