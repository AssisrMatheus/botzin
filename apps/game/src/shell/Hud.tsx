// spec: docs/specs/game/shell.md#layers
// HUD container: reads what the HUD shows from the bus and turns clicks into bus actions and events. It holds no
// markup decisions; those live in `PureHud`. The component runs once: every value below is a signal, and the callbacks
// are plain functions made once per mount.
import { createMemo, untrack } from 'solid-js';

import type { GameBus } from './game-bus.ts';

import { SITE_ROOT } from '../pwa/browser.ts';
import {
  createBusSignal,
  createBusSignalWhere,
  createEventCount
} from './bus-signals.ts';
import { selectHudScale } from './game-bus.ts';
import { panelSame } from './hud-same.ts';
import { ClassicHud } from './hud/ClassicHud.tsx';
import { replaceLocation } from './leave-guard.ts';
import { createLiveText } from './live-text.ts';
import { MatchHud } from './match-hud/MatchHud.tsx';
import { PureHud } from './PureHud.tsx';

/**
 * Mounts the HUD for one bus. `debugControls` false hides the match's `Debug` tab and its F9 key. `spectatorName`
 * makes the HUD a live spectator's: the ordinary scoreboard, timer, leaderboard and public chat under that nickname, no
 * player controls and no debug tab.
 */
export const Hud = (props: {
  readonly bus: GameBus;
  readonly debugControls?: boolean | undefined;
  readonly spectatorName?: string | undefined;
}) => {
  // The bus is created once per mount by `Game` and never replaced, so reading it once here is the whole story.
  const bus = untrack(() => props.bus);
  const backend = createBusSignal(bus, (state) => state.backend);
  const labels = createBusSignal(bus, (state) => state.settings.labels);
  const match = createBusSignalWhere(bus, (state) => state.match, panelSame);
  const loading = createBusSignal(bus, (state) => state.loading);
  const message = createBusSignal(bus, (state) => state.message);
  const net = createBusSignal(bus, (state) => state.net);
  const notice = createBusSignal(bus, (state) => state.notice);
  const paused = createBusSignal(bus, (state) => state.settings.paused);
  const scale = createBusSignal(bus, selectHudScale);
  const status = createBusSignal(bus, (state) => state.status);
  const terrain = createBusSignal(bus, (state) => state.sceneTerrain);
  const viewport = createBusSignal(bus, (state) => state.viewport);
  // The text is made when the viewport changes, not on every bus change (T-331).
  const device = createMemo(() => {
    const { deviceHeight, deviceWidth, dpr } = viewport();

    return `${String(deviceWidth)}x${String(deviceHeight)} @${String(dpr)}x`;
  });
  // The clock, power and tick write their own text per tick, so a tick updates only those three fields (T-331).
  const live = createLiveText(bus);
  const laps = createEventCount(bus, 'object/lap');

  return (
    <>
      <PureHud
        backend={backend()}
        debugControls={props.debugControls}
        device={device()}
        labels={labels()}
        laps={laps()}
        live={live}
        loading={loading()}
        match={match()}
        message={message()}
        net={net()}
        notice={notice()}
        onReturnHome={() => {
          replaceLocation(SITE_ROOT);
        }}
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
        paused={paused()}
        scale={scale()}
        status={status()}
        terrain={terrain()}
      />
      <ClassicHud bus={bus} />
      <MatchHud bus={bus} spectatorName={props.spectatorName} />
    </>
  );
};
