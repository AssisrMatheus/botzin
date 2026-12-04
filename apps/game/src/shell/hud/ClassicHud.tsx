// Container for the Classic overlays (`PureClassicHud`): the match and the stage size from the bus (T-141). The match
// HUD's elements and their containers are `shell/match-hud/` (T-413).
import { createEffect, createMemo, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal, createBusSignalWhere } from '../bus-signals.ts';
import { classicSame } from '../hud-same.ts';
import { createHudAtlases } from '../match-hud/atlases.ts';
import { preloadCenterPrintSheets } from './CenterPrint.tsx';
import { PureClassicHud } from './PureClassicHud.tsx';

/** Mounts the Classic overlays for one bus. */
export const ClassicHud = (props: { readonly bus: GameBus }) => {
  // The bus is created once per mount by `Game` and never replaced.
  const bus = untrack(() => props.bus);
  // The match changes every tick; the overlays' bindings update only when something they draw changes (T-158).
  const atlases = createHudAtlases();
  const match = createBusSignalWhere(bus, (state) => state.match, classicSame);
  const hasMatch = createMemo(() => match() !== null);
  const height = createBusSignal(bus, (state) => state.viewport.cssHeight);
  const width = createBusSignal(bus, (state) => state.viewport.cssWidth);
  const localClient = createBusSignal(
    bus,
    (state) => state.net?.client ?? null
  );
  const localSeats = createBusSignal(bus, (state) => state.localSeats);

  // Preload center-print glyph sheets once the match starts so the first message does not stall (T-552).
  createEffect(
    () => hasMatch(),
    (active) => {
      if (active) {
        preloadCenterPrintSheets();
      }
    }
  );

  return (
    <PureClassicHud
      weaponsAtlas={atlases.weapons}
      localClient={localClient()}
      localSeats={localSeats()}
      match={match()}
      stage={{ height: height(), width: width() }}
    />
  );
};
