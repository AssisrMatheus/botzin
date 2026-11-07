// HUD container: reads what the HUD shows from the bus and turns clicks into bus actions and events. It holds no
// markup decisions; those live in `PureHud`.
import type { GameBus } from './game-bus.ts';

import { selectHudScale } from './game-bus.ts';
import { ClassicHud } from './hud/ClassicHud.tsx';
import { PureHud } from './PureHud.tsx';
import { useEventCount, useGameState } from './use-game-state.ts';

/** Mounts the HUD for one bus. */
export const Hud = ({ bus }: { readonly bus: GameBus }) => {
  const backend = useGameState(bus, (state) => state.backend);
  const labels = useGameState(bus, (state) => state.settings.labels);
  const match = useGameState(bus, (state) => state.match);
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
        onReset={() => {
          bus.emit({ type: 'scene/reset' });
        }}
        onStepScale={(direction) => {
          bus.dispatch({ direction, type: 'hud/step-scale' });
        }}
        onToggleLabels={() => {
          bus.dispatch({ type: 'hud/toggle-labels' });
        }}
        onTogglePaused={() => {
          bus.dispatch({ type: 'hud/toggle-paused' });
        }}
        paused={paused}
        scale={scale}
        status={status}
        terrain={terrain}
      />
      <ClassicHud bus={bus} />
    </>
  );
};
