import type { LeverCommands } from '@botzin/levers/registry';

// The composition root (docs/specs/game/shell.md, "Composition root"): the one component the page mounts. It
// creates the bus once per mount, owns the canvas element, starts the viewport tracker and the engine, and
// tears all of it down on unmount. The canvas is a sibling of the HUD, never its child.
import { createLogger } from '@botzin/log/logger';
import { useEffect, useRef, useState } from 'react';

import type { DecalCommands } from '../debug/decal-commands.ts';
import type { LiveRegistry } from '../debug/live-registry.ts';
import type { ScenarioCommands } from '../debug/scenario-command.ts';
import type { SimCommands } from '../debug/sim-commands.ts';
import type { Engine } from '../renderer/engine.ts';
import type { MatchEngine } from '../renderer/match-engine.ts';

import { DEBUG_BUILD } from '../debug/debug-build.ts';
import { chooseBotsPerPlayer, parseBotsPerPlayer } from '../match/bot-count.ts';
import { chooseDifficulty, parseDifficulty } from '../match/difficulty.ts';
import { WebGpuUnavailableError } from '../renderer/webgpu-error.ts';
import { createGameBus } from './game-bus.ts';
import { Hud } from './Hud.tsx';
import { parseMapId } from './map-param.ts';
import { trackViewport } from './viewport.ts';

const log = createLogger().scope('game');

/** What `?debug` exposes on `window.botzin` for the browser test: the demo scene's seam, or the match's. */
type DebugHandle = (
  | Pick<Engine, 'backend' | 'probe' | 'setTime'>
  | Pick<MatchEngine, 'backend' | 'match' | 'net' | 'resources'>
) & {
  /** The footprint decal command (T-219): place a print at a position, yaw and age. */
  decals?: DecalCommands;
  /** The lever console commands (T-137), added once the registry is installed. */
  levers?: LeverCommands;
  /** The live timer, frame and listener counts (T-220), read by the restart check. */
  live?: LiveRegistry;
  /** The scenario console command (T-164), on a match page. */
  scenario?: ScenarioCommands;
  /** The simulation debug commands (T-183): place a bot, spawn an item, kill or destroy a bot. */
  sim?: SimCommands;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- augmenting the DOM's Window needs declaration merging
  interface Window {
    botzin?: DebugHandle;
  }
}

/** Mounts the canvas and the HUD and runs the engine between mount and unmount. */
export const Game = () => {
  const [bus] = useState(createGameBus);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const stageElement = stage.current;
    const canvasElement = canvas.current;

    if (stageElement === null || canvasElement === null) {
      return;
    }

    const params = new URLSearchParams(location.search);
    chooseBotsPerPlayer(parseBotsPerPlayer(params.get('bots')));
    chooseDifficulty(parseDifficulty(params.get('difficulty')));
    const stopTracking = trackViewport(stageElement, bus);
    let disposed = false;
    let stopEngine: (() => void) | undefined;
    let stopLevers: (() => void) | undefined;
    let stopLive: (() => void) | undefined;
    /** Reads `disposed` afresh: after an await, TypeScript cannot see that cleanup ran meanwhile. */
    const unmounted = () => disposed;

    /** Boots the renderer; a failure becomes a status, never an exception into React. */
    const boot = async () => {
      try {
        // spec: docs/specs/release/versions.md#opening-the-game-during-a-match
        // The versions boot check runs before any scene (versions.md, "Opening the game during a match"): a record
        // naming another client reloads the page into it (the check then never returns); a broken release stops here
        // with an error status; otherwise the page shows the check's notice, if any, and boots on.
        const engineModule = await import('../engine/engine.ts');
        const versions = await engineModule.runBootCheck({
          hash: location.hash,
          search: location.search
        });

        if (versions instanceof Error) {
          bus.dispatch({
            message: versions.message,
            status: 'error',
            type: 'renderer/failed'
          });

          return;
        }

        if (unmounted()) {
          return;
        }

        const notice = engineModule.bootNotice(versions);

        if (notice !== undefined) {
          bus.dispatch({ message: notice, type: 'versions/notice' });
        }

        const manualClock = params.get('clock') === 'manual';

        // A scenario (T-164) overrides the match's start and is read before the setup is built. The match exists only in dev,
        // so the branch, `scenario.ts` and its dev route vanish from production builds.
        if (import.meta.env.DEV && params.has('match')) {
          const items = await import('../match/items.ts');

          items.chooseItems(items.parseItems(params.get('items')));

          const scenario = await (
            await import('../match/scenario-load.ts')
          ).loadScenario(params.get('scenario'));

          if (scenario instanceof Error) {
            bus.dispatch({
              message: scenario.message,
              status: 'error',
              type: 'renderer/failed'
            });

            return;
          }
        }
        // The live timer and listener counts (T-220) wrap the page's registrations before the engine makes any, so they
        // count every one. Same literal gate as the lever registry below (T-137).
        const live =
          (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
          params.has('debug')
            ? (await import('../debug/live-registry.ts')).installLiveRegistry()
            : undefined;

        stopLive = live?.uninstall;

        // The match loads the original terrain and the converted bot, so it exists only in dev (INV-ORIGINALS-002);
        // the branch and its imports vanish from production builds.
        const engine =
          import.meta.env.DEV && params.has('match')
            ? await (
                await import('../renderer/match-engine.ts')
              ).createMatchEngine({
                aim: params.get('aim') === 'enemy',
                bus,
                canvas: canvasElement,
                idle: Number(params.get('idle') ?? 0),
                lagMs: Number(params.get('lag') ?? 0),
                location: {
                  hash: location.hash,
                  host: params.has('host'),
                  href: location.href
                },
                manualClock,
                map: parseMapId(params.get('map')),
                script: params.get('script') === 'fire',
                seed: [
                  Number(params.get('seed') ?? 2),
                  Number(params.get('seed2') ?? 3)
                ],
                shots: Number(params.get('shots') ?? 1)
              })
            : await (
                await import('../renderer/engine.ts')
              ).createEngine({ bus, canvas: canvasElement, manualClock });

        if (engine instanceof Error) {
          bus.dispatch({
            message: engine.message,
            status:
              engine instanceof WebGpuUnavailableError
                ? 'unsupported'
                : 'error',
            type: 'renderer/failed'
          });

          return;
        }

        // Unmounted while booting: the engine would outlive its mount and keep the GPU device.
        if (disposed) {
          engine.dispose();

          return;
        }

        stopEngine = engine.dispose;

        if (DEBUG_BUILD && params.has('debug')) {
          const handle: DebugHandle =
            'match' in engine
              ? {
                  backend: engine.backend,
                  match: engine.match,
                  net: engine.net,
                  resources: engine.resources
                }
              : {
                  backend: engine.backend,
                  probe: engine.probe,
                  setTime: engine.setTime
                };

          window.botzin = handle;

          if (live !== undefined) {
            handle.live = live;
          }

          if (
            (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
            'match' in engine
          ) {
            handle.scenario = (
              await import('../debug/scenario-command.ts')
            ).createScenarioCommands(location);
            handle.sim = (
              await import('../debug/sim-commands.ts')
            ).createSimCommands(engine.match);
            handle.decals = (
              await import('../debug/decal-commands.ts')
            ).createDecalCommands(engine.match);
          }

          // The lever registry loads behind the same gate (ADR 0019 Decision 4.2) and joins the handle once ready. The
          // gate is written out here, not read from `DEBUG_BUILD`: esbuild folds a literal condition around the
          // `import()` before Rollup runs, while a gate imported from another module leaves the chunk in `dist/`
          // unreferenced (T-137, found by the bundle grep).
          const levers =
            import.meta.env.DEV || import.meta.env.MODE === 'debug'
              ? await (
                  await import('../debug/levers.ts')
                ).installLevers({
                  inspector: params.has('inspector'),
                  search: location.search
                })
              : undefined;

          if (levers === undefined) {
            return;
          }

          if (unmounted()) {
            levers.dispose();
          } else {
            stopLevers = levers.dispose;
            handle.levers = levers.commands;
          }
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);

        log.error('boot failed', { message });
        bus.dispatch({ message, status: 'error', type: 'renderer/failed' });
      }
    };

    void boot();

    return () => {
      disposed = true;
      stopTracking();
      stopLevers?.();
      stopEngine?.();
      stopLive?.();
      if (DEBUG_BUILD) {
        delete window.botzin;
      }
    };
  }, [bus]);

  return (
    <main className="stage" ref={stage}>
      <canvas
        aria-label="Game view"
        className="canvas"
        ref={canvas}
        role="img"
      />
      <Hud bus={bus} />
    </main>
  );
};
