// HUD container: reads what the HUD shows from the bus and turns clicks into bus actions and events. It holds no
// markup decisions; those live in `PureHud`.
import { useCallback } from 'react';

import type { GameBus } from './game-bus.ts';

import { selectHudScale } from './game-bus.ts';
import { panelSame } from './hud-same.ts';
import { ClassicHud } from './hud/ClassicHud.tsx';
import { PureHud } from './PureHud.tsx';
import {
  useEventCount,
  useGameState,
  useGameStateWhere
} from './use-game-state.ts';

/** Mounts the HUD for one bus. */
export const Hud = ({ bus }: { readonly bus: GameBus }) => {
  const backend = useGameState(bus, (state) => state.backend);
  const labels = useGameState(bus, (state) => state.settings.labels);
  const match = useGameStateWhere(bus, (state) => state.match, panelSame);
  const message = useGameState(bus, (state) => state.message);
  const net = useGameState(bus, (state) => state.net);
  const paused = useGameState(bus, (state) => state.settings.paused);
  const scale = useGameState(bus, selectHudScale);
  const status = useGameState(bus, (state) => state.status);
  const terrain = useGameState(bus, (state) => state.sceneTerrain);
  const device = useGameState(
    bus,
    ({ viewport }) =>
      `${String(viewport.deviceWidth)}x${String(viewport.deviceHeight)} @${String(viewport.dpr)}x`
  );
  const laps = useEventCount(bus, 'object/lap');
  // Stable callbacks keep the shell panel's memo valid across the per-tick re-render (T-158).
  const onReset = useCallback(() => {
    bus.emit({ type: 'scene/reset' });
  }, [bus]);
  const onStepScale = useCallback(
    (direction: -1 | 1) => {
      bus.dispatch({ direction, type: 'hud/step-scale' });
    },
    [bus]
  );
  const onToggleLabels = useCallback(() => {
    bus.dispatch({ type: 'hud/toggle-labels' });
  }, [bus]);
  const onTogglePaused = useCallback(() => {
    bus.dispatch({ type: 'hud/toggle-paused' });
  }, [bus]);

  return (
    <>
      <PureHud
        backend={backend}
        device={device}
        labels={labels}
        laps={laps}
        match={match}
        message={message}
        net={net}
        onReset={onReset}
        onStepScale={onStepScale}
        onToggleLabels={onToggleLabels}
        onTogglePaused={onTogglePaused}
        paused={paused}
        scale={scale}
        status={status}
        terrain={terrain}
      />
      <ClassicHud bus={bus} />
    </>
  );
};
