// spec: docs/specs/ui/hud.md#aimdirection
// Container of `AimDirection`: the active bot's pitch and yaw from the bus state, which changes only when the shown
// text would (`hud-same.ts`), and whether this client's bot HUD shows (`classic-text.ts` `botHudShown`).
import { AimDirection } from '@botzin/ui/hud/aim-direction';
import { untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal } from '../bus-signals.ts';
import { botHudShown } from '../hud/classic-text.ts';
import { aimAngle, aimDirection } from './hud-rules.ts';

/**
 * Feeds the aim readout from the bus.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the readout
 */
export const AimDirectionContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const pitch = createBusSignal(bus, (state) => state.match?.pitch ?? 0);
  const yaw = createBusSignal(bus, (state) => state.match?.yaw ?? 0);
  const shown = createBusSignal(bus, (state) => {
    const { match } = state;

    return (
      match === null ||
      botHudShown(match.phase, match.turnClient, state.net?.client ?? null)
    );
  });

  return (
    <AimDirection
      angle={aimAngle(pitch())}
      direction={aimDirection(yaw())}
      shown={shown()}
    />
  );
};
