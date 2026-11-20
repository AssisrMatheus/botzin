// spec: docs/specs/ui/hud.md#powerbar
// Container of `PowerBar`: the charge as the sim glue reports it (`power/charge-start` with the rise to the clamp,
// `power/charge-end` with the resting value; `scenes/match/hud-events.ts`). The meter moves on its own clock in between.
// At mount it starts from the bus's live value (one read).
import type { MotionValue } from '@botzin/ui/motion';

import { PowerBar } from '@botzin/ui/hud/power-bar';
import { createSignal, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { onBusEvent } from '../bus-signals.ts';

/**
 * Feeds the power meter from the bus's events.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the meter
 */
export const PowerBarContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const [power, setPower] = createSignal<MotionValue>(bus.live.power);

  onBusEvent(bus, 'power/charge-start', ({ durationMs, from, to }) => {
    setPower({ duration: durationMs, from, to });
  });
  onBusEvent(bus, 'power/charge-end', ({ power: rest }) => {
    setPower(rest);
  });

  return <PowerBar power={power()} />;
};
