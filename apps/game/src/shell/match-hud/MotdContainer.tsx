// spec: docs/specs/ui/hud.md#motdarea
// Container of `MOTDArea`: the broadcast lines the bus carries (`motd/broadcast`, the MASE server's
// `infoInGameBroadCastList.addText`, `mase.cs:825-828`), kept for this match. Offline no server sends one.
import { MOTDArea } from '@botzin/ui/hud/motd-area';
import { createSignal, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { onBusEvent } from '../bus-signals.ts';
import { pushBroadcast } from './hud-rules.ts';

/**
 * Feeds the broadcast lines from the bus's events.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the area
 */
export const MotdContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const [lines, setLines] = createSignal<readonly string[]>([]);

  onBusEvent(bus, 'motd/broadcast', ({ text }) => {
    setLines((previous) => pushBroadcast(previous, text));
  });

  return <MOTDArea lines={lines()} />;
};
