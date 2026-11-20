// spec: docs/specs/ui/hud.md#roundtimer
// Container of `RoundTimer`: the clock as the sim glue sets it (`clock/set`, `scenes/match/hud-events.ts`); the element
// counts down on its own. At mount it starts from the bus's live values (one read, the clock as the last tick left it).
// The shell's pause holds it and a resume starts it again from the clock the sim kept. In development the seconds are
// drawn from the original's `Ozone_38` glyphs (`glyph-fonts.ts`, T-422).
import {
  ROUND_TIMER_DIGIT_FONT,
  type RoundClock,
  RoundTimer
} from '@botzin/ui/hud/round-timer';
import { createEffect, createSignal, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal, onBusEvent } from '../bus-signals.ts';
import { createGlyphFont } from './glyph-fonts.ts';

/**
 * The clock as the live values hold it now.
 * @param bus the bus
 * @param running whether it may count down
 * @returns the clock
 */
const liveClock = (bus: GameBus, running: boolean): RoundClock => ({
  remainingMs: bus.live.clockRunning ? bus.live.clockMs : 0,
  running: running && bus.live.clockRunning
});

/**
 * Feeds the turn clock from the bus's events.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the timer
 */
export const RoundTimerContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const paused = createBusSignal(bus, (state) => state.settings.paused);
  const [clock, setClock] = createSignal<RoundClock>(
    liveClock(bus, !bus.getState().settings.paused)
  );

  onBusEvent(bus, 'clock/set', ({ remainingMs }) => {
    setClock({
      remainingMs: remainingMs ?? 0,
      running: remainingMs !== null && !bus.getState().settings.paused
    });
  });
  createEffect(paused, (isPaused, wasPaused) => {
    if (wasPaused !== undefined) {
      setClock(liveClock(bus, !isPaused));
    }
  });

  const digitFont = createGlyphFont(ROUND_TIMER_DIGIT_FONT);

  return <RoundTimer clock={clock()} digitFont={digitFont()} />;
};
