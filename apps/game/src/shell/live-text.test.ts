import { describe, expect, test } from 'bun:test';

import { createGameBus } from './game-bus.ts';
import {
  clockText,
  createLiveText,
  powerText,
  TICK_DIGITS,
  writeDigits
} from './live-text.ts';

describe('live text', () => {
  test('reads the clock, power and tick of the match, and a dash outside one', () => {
    const bus = createGameBus();
    const live = createLiveText(bus);

    expect(live.read('clock')).toBe('-');
    expect(clockText(15_000)).toBe('15.0');
    expect(clockText(null)).toBe('-');
    expect(powerText(0.5)).toBe('0.50');
  });

  test('returns the same string while the number behind it has not moved', () => {
    const bus = createGameBus();
    const live = createLiveText(bus);

    bus.dispatch({
      match: {
        ammo: null,
        clients: [],
        clockRemainingMs: 1500,
        health: [],
        lastEvent: null,
        phase: 'active',
        pitch: 0,
        playerList: true,
        power: 0.25,
        roundNum: 1,
        simMs: 0,
        teamScores: [0, 0],
        tick: 7,
        tray: [],
        turnClient: 0,
        turnNum: 1,
        weapon: null,
        windDirection: [0, 0, 0],
        windSpeed: 0,
        yaw: 0
      },
      type: 'match/update'
    });

    expect(live.read('clock')).toBe('1.5');
    expect(live.read('power')).toBe('0.25');
    expect(live.read('tick')).toBe('7');
    expect(live.read('tick')).toBe(live.read('tick'));
  });
});

describe('digit spans (T-331)', () => {
  /** Ten fake spans and the text their parent would read. */
  const make = () => {
    const spans = Array.from({ length: TICK_DIGITS }, () => ({
      textContent: ''
    }));

    /** The text the parent element would read. */
    function readText() {
      return spans.map((span) => span.textContent).join('');
    }

    return {
      shown: new Uint8Array(TICK_DIGITS).fill(255),
      spans: spans as unknown as HTMLElement[],
      text: readText
    };
  };

  test('read as String(value), with no leading zeros, a zero, and a dash outside a match', () => {
    const { shown, spans, text } = make();

    for (const value of [0, 7, 10, 99, 100, 31_903, 4_294_967_295, 12, 0]) {
      writeDigits(spans, shown, value);
      expect(text()).toBe(String(value));
    }

    writeDigits(spans, shown, -1);
    expect(text()).toBe('-');
  });
});
