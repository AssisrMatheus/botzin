// spec: docs/specs/ui/hud.md#aimdirection
// ADR 0040
// Container of `AimDirection`: the active bot's pitch and yaw as the sim glue reports a change the HUD shows
// (`aim/set`, `scenes/match/hud-events.ts`, T-421), moved from the shown value to the new one over the tick the change
// took, and whether this client's bot HUD shows (`classic-text.ts` `botReadoutShown`). At mount it starts from the bus's
// live aim (one read, the aim as the last tick left it).
import type { TweenHandle } from '@botzin/ui/motion';

import { AimDirection } from '@botzin/ui/hud/aim-direction';
import { tweenValue } from '@botzin/ui/motion';
import { createSignal, onSettled, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal, onBusEvent } from '../bus-signals.ts';
import { botReadoutShown } from '../hud/classic-text.ts';
import { aimAngle, aimDirection, aimTurn } from './hud-rules.ts';

/**
 * Feeds the aim readout from the bus's events.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the readout
 */
export const AimDirectionContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  /** The aim shown now, in radians: where the next change starts from. */
  const shown = { pitch: bus.live.pitch, yaw: bus.live.yaw };
  const [angle, setAngle] = createSignal(aimAngle(shown.pitch));
  const [direction, setDirection] = createSignal(aimDirection(shown.yaw));
  const visible = createBusSignal(bus, (state) => {
    const { match } = state;

    return (
      match === null ||
      botReadoutShown(
        match.phase,
        match.turnClient,
        state.net?.client ?? null,
        state.localSeats,
        state.spectator !== null
      )
    );
  });
  let running: TweenHandle | undefined;

  /**
   * Shows one aim.
   * @param pitch the pitch in radians
   * @param yaw the heading in radians
   */
  const show = (pitch: number, yaw: number) => {
    shown.pitch = pitch;
    shown.yaw = yaw;
    setAngle(aimAngle(pitch));
    setDirection(aimDirection(yaw));
  };

  onBusEvent(bus, 'aim/set', ({ durationMs, pitch, yaw }) => {
    running?.cancel();

    const fromPitch = shown.pitch;
    const fromYaw = shown.yaw;
    // The heading the short way round: the direction box wraps at 0 and 360.
    const turn = aimTurn(fromYaw, yaw);

    // Between the shown aim and this tick's, linearly; the last write is the event's exact value (INV-UI-001).
    running = tweenValue({ duration: durationMs, from: 0, to: 1 }, (share) => {
      if (share === 1) {
        show(pitch, yaw);
      } else {
        show(fromPitch + (pitch - fromPitch) * share, fromYaw + turn * share);
      }
    });
  });
  // The tween running when the readout is removed stops with it.
  onSettled(() => () => {
    running?.cancel();
  });

  return (
    <AimDirection angle={angle()} direction={direction()} shown={visible()} />
  );
};
