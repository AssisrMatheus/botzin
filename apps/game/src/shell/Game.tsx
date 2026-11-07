// The composition root (docs/specs/game/shell.md, "Composition root"): the one component the page mounts. It
// creates the bus once per mount, owns the canvas element, starts the viewport tracker and the engine, and
// tears all of it down on unmount. The canvas is a sibling of the HUD, never its child.
import { createLogger } from '@botzin/log/logger';
import { useEffect, useRef, useState } from 'react';

import type { Engine } from '../renderer/engine.ts';
import type { MatchEngine } from '../renderer/match-engine.ts';

import { WebGpuUnavailableError } from '../renderer/webgpu-error.ts';
import { DEBUG_BUILD } from './debug-build.ts';
import { createGameBus } from './game-bus.ts';
import { Hud } from './Hud.tsx';
import { trackViewport } from './viewport.ts';

const log = createLogger().scope('game');

/** What `?debug` exposes on `window.botzin` for the browser test: the demo scene's seam, or the match's. */
type DebugHandle =
  | Pick<Engine, 'backend' | 'probe' | 'setTime'>
  | Pick<MatchEngine, 'backend' | 'match' | 'net' | 'resources'>;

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
    const stopTracking = trackViewport(stageElement, bus);
    let disposed = false;
    let stopEngine: (() => void) | undefined;

    /** Boots the renderer; a failure becomes a status, never an exception into React. */
    const boot = async () => {
      try {
        const manualClock = params.get('clock') === 'manual';
        // The match loads the original terrain and the converted bot, so it exists only in dev (INV-ORIGINALS-002);
        // the branch and its imports vanish from production builds.
        const engine =
          import.meta.env.DEV && params.has('match')
            ? await (
                await import('../renderer/match-engine.ts')
              ).createMatchEngine({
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
          window.botzin =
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
      stopEngine?.();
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
