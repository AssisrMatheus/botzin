import type { LeverCommands } from '@botzin/levers/registry';

// The composition root (docs/specs/game/shell.md, "Composition root"): the one component the page mounts. It
// creates the bus once per mount, owns the canvas element, starts the viewport tracker and the engine, and
// tears all of it down on unmount. The canvas is a sibling of the HUD, never its child.
import { createLogger } from '@botzin/log/logger';
import { getHotkeyManager } from '@tanstack/hotkeys';
import { lazy, Loading, onSettled, Show, untrack, useContext } from 'solid-js';

import type { Observer } from '../classic-network/match-peer.ts';
import type { DecalCommands, DecalDebugSeam } from '../debug/decal-commands.ts';
import type { LiveRegistry } from '../debug/live-registry.ts';
import type { SandboxCommands } from '../debug/sandbox-controls.ts';
import type { ScenarioCommands } from '../debug/scenario-command.ts';
import type { SimCommands, SimDebugSeam } from '../debug/sim-commands.ts';
import type { StutterCapture } from '../debug/stutter-capture.ts';
import type { GpuSeam, TexturesSeam } from '../engine/engine.ts';
import type { PageParams } from '../pages/_page-params.ts';
import type { Engine } from '../renderer/engine.ts';
import type { TouchTuningSlot } from './touch/touch-tuning.ts';

import { m } from '../../__generated__/paraglide/messages.js';
import { DEBUG_BUILD } from '../debug/debug-build.ts';
import { RendererUnavailableError } from '../engine/backends/renderer-error.ts';
import {
  hasDebugTextureQuality,
  readTextureQuality
} from '../engine/player-graphics.ts';
import { matchParamsFromUrl } from '../pages/_page-params.ts';
import { createPage } from '../pages/_page.ts';
import { playerAdmission } from '../pages/_spectator-link.ts';
import { loadSceneDefinition } from '../scenes/registry.ts';
import { DeviceGamma } from './classic-menu/DeviceGamma.tsx';
import { ClassicMatchContext } from './classic-menu/match-context.ts';
import { createGameBus } from './game-bus.ts';
import { Hud } from './Hud.tsx';
import { botHudShown } from './hud/classic-text.ts';
import { createInputMode, InputModeContext } from './input/input-mode.ts';
import { createPadPort } from './input/pad-port.ts';
import { openChat } from './match-hud/ChatContainer.tsx';
import { bindMatchTitle } from './match-title.ts';
import { createTouchOnly, TouchOnlyContext } from './touch/touch-only.ts';
import { createTouchPort } from './touch/touch-port.ts';
import { trackViewport } from './viewport.ts';

const log = createLogger().scope('game');

/**
 * The Escape menu toggle: the menu's own (`ClassicMatchContext.escape`); a match page without the menu gets the Escape
 * key's press and release, as a keyboard would send them.
 * @param owner the menu's match owner, or null
 */
const escapeMenu = (owner: null | { readonly escape: () => void }) => {
  if (owner !== null) {
    owner.escape();
    return;
  }
  for (const type of ['keydown', 'keyup'])
    window.dispatchEvent(
      new KeyboardEvent(type, { bubbles: true, code: 'Escape', key: 'Escape' })
    );
};

// spec: docs/specs/ui/touch.md#the-touch-layer
/** The in-match touch layer: its chunk (and its CSS) loads only on a touch-only device. */
const TouchLayer = lazy(() => import('./touch/TouchLayerContainer.tsx'), {
  export: 'TouchLayerContainer'
});

/** What `?debug` exposes on `window.botzin` for the browser test: the demo scene's seam, or the match's. */
type DebugHandle = (
  | Pick<Engine, 'backend' | 'probe' | 'setTime'>
  | (Pick<MatchSeams, 'match' | 'net' | 'resources'> & { backend: string })
) & {
  /** The footprint decal command (T-219): place a print at a position, yaw and age. */
  decals?: DecalCommands;
  /** The engine's GPU content cache counters and its flush (T-390), read by the restart check. */
  gpu?: GpuSeam;
  /** The lever console commands (T-137), added once the registry is installed. */
  levers?: LeverCommands;
  /** The live timer, frame and listener counts (T-220), read by the restart check. */
  live?: LiveRegistry;
  /**
   * On a match page: loads the match again through the engine's `loadScene` (T-379); resolves to how it ended. A setup
   * query (`?match&map=…&roster=…`) loads that match instead, in the same page (T-552: the scene-to-scene memory check).
   */
  reloadScene?: (search?: string) => Promise<string>;
  /** Match operators while a local sandbox is active. */
  sandbox?: SandboxCommands;
  /** The scenario console command (T-164), on a match page. */
  scenario?: ScenarioCommands;
  /** The simulation debug commands (T-183): place a bot, spawn an item, kill or destroy a bot. */
  sim?: SimCommands;
  /** The stutter capture's commands (T-552): start, stop, mark, status and the JSON-lines dump. */
  stutter?: StutterCapture['commands'];
  /** The renderer's texture quality and the world files it refused for having no KTX2 form (strict KTX2 acceptance). */
  textures?: TexturesSeam;
};

/** The seams the match scene exposes, as the debug record keeps them: its own module types them, the shell does not import it. */
type MatchSeams = {
  match: DecalDebugSeam & SimDebugSeam;
  net: unknown;
  resources: unknown;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- augmenting the DOM's Window needs declaration merging
  interface Window {
    botzin?: DebugHandle;
  }
}

/** Mounts the canvas and the HUD and runs the engine between mount and unmount. */
export const Game = (props: {
  readonly attachBus?: (bus: ReturnType<typeof createGameBus>) => () => void;
  readonly benchmark?: boolean;
  readonly inert?: boolean;
  readonly observer?: Observer;
  readonly url: PageParams | undefined;
}) => {
  // The component runs once per mount, so this is the bus of this mount.
  const bus = createGameBus();
  const owner = useContext(ClassicMatchContext);
  onSettled(() => (props.attachBus ?? owner?.attach)?.(bus));
  // spec: docs/specs/game/i18n.md#routes
  onSettled(() => {
    if (props.url?.match == null || props.benchmark) return undefined;
    return bindMatchTitle(bus);
  });
  // spec: docs/specs/ui/touch.md#the-controls-seam
  // The touch layer's link to the match's controls, and its tuning: one each per mount. The touch-only state is the
  // page's (`TouchOnlyContext`), or this mount's own from the URL override when the page provides none. The tuning slot
  // starts empty: the lazy touch layer or the debug touch levers fill it, so the desktop page loads no touch code.
  const touchPort = createTouchPort();
  const touchTuning: TouchTuningSlot = { current: undefined };
  const touchState =
    useContext(TouchOnlyContext) ??
    createTouchOnly(untrack(() => props.url?.touch));
  const touchOnly = touchState.touchOnly;
  // spec: docs/specs/ui/gamepad.md#input-mode
  // The page's input mode and pad reader (`InputModeContext`), or this mount's own when the page provides none; the
  // pad's link to the match's controls, one per mount.
  const inputMode = useContext(InputModeContext) ?? createInputMode(touchOnly);
  const padPort = createPadPort();
  let stage: HTMLElement | undefined;
  let canvas: HTMLCanvasElement | undefined;

  // Once the elements are in the page: start everything; the returned cleanup runs when the mount is disposed.
  onSettled(() => {
    const url = props.url;
    const stageElement = stage;
    const canvasElement = canvas;

    if (
      stageElement === undefined ||
      canvasElement === undefined ||
      url === undefined
    ) {
      return undefined;
    }

    // spec: docs/specs/game/shell.md#the-page-url
    // The Astro page supplies the parsed URL; this capability handles later navigation.
    const page = createPage(window);
    const admission =
      url.invitation && playerAdmission(window, url.invitation.round);
    const stopTracking = trackViewport(stageElement, bus);
    // Surface a boot or device failure immediately to the benchmark menu that owns this local frame.
    const stopBenchmarkErrors = props.benchmark
      ? bus.subscribe(() => {
          const { message, status } = bus.getState();
          if (status === 'error' || status === 'unsupported')
            window.parent.postMessage(
              { message, type: 'benchmark-error' },
              location.origin
            );
        })
      : undefined;
    let disposed = false;
    let stopEngine: (() => void) | undefined;
    let stopLevers: (() => void) | undefined;
    let stopLive: (() => void) | undefined;
    /** Reads `disposed` afresh: after an await, TypeScript cannot see that cleanup ran meanwhile. */
    const unmounted = () => disposed;
    // What a debug session puts on `window.botzin`: the match scene's seams as it exposes them, or the demo engine.
    const matchSeams: Partial<
      Pick<MatchSeams, 'match' | 'net' | 'resources'> & {
        gpu: GpuSeam;
        sandbox: SandboxCommands;
        sim: SimCommands;
        textures: TexturesSeam;
      }
    > = {};
    let matchBackend: null | string = null;
    let reloadMatch: ((search?: string) => Promise<string>) | undefined;
    let demoEngine: Engine | undefined;

    /** Boots the renderer; a failure becomes a status, never an exception into the UI. */
    const boot = async () => {
      try {
        // spec: docs/specs/release/versions.md#opening-the-game-during-a-match
        // The versions boot check runs before any scene (versions.md, "Opening the game during a match"): a record
        // naming another client reloads the page into it (the check then never returns); a broken release stops here
        // with an error status; otherwise the page shows the check's notice, if any, and boots on.
        const engineModule = await import('../engine/engine.ts');
        const versions = await engineModule.runBootCheck({
          baseUri: document.baseURI,
          hash: url.hash,
          replace: page.replace,
          search: url.search,
          spectator: !!props.observer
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

        // The live timer and listener counts (T-220) wrap the page's registrations before the engine makes any, so they
        // count every one. Same literal gate as the lever registry below (T-137).
        const live =
          (import.meta.env.DEV || import.meta.env.MODE === 'debug') && url.debug
            ? (await import('../debug/live-registry.ts')).installLiveRegistry()
            : undefined;

        stopLive = live?.uninstall;

        // T-552: the stutter capture wraps the GPU, decode and input calls before the engine creates its device, so every
        // pipeline and texture creation goes through it. Same literal gate (INV-LEVERS-002); it records only on `start`.
        const stutter =
          (import.meta.env.DEV || import.meta.env.MODE === 'debug') && url.debug
            ? (
                await import('../debug/stutter-capture.ts')
              ).installStutterCapture()
            : undefined;

        // The lever registry loads behind the same gate (ADR 0019 Decision 4.2). The engine's groups bind here; the match
        // binds its own through `debug.levers` before applying the starting `?levers=` settings. The
        // gate is written out here, not read from `DEBUG_BUILD`: esbuild folds a literal condition around the `import()`
        // before Rollup runs, while a gate imported from another module leaves the chunk in `dist/` unreferenced (T-137,
        // found by the bundle grep).
        const levers =
          (import.meta.env.DEV || import.meta.env.MODE === 'debug') && url.debug
            ? (await import('../debug/levers.ts')).installLevers({
                inspector: url.inspector,
                search: url.search
              })
            : undefined;

        stopLevers = levers?.dispose;

        if (unmounted()) {
          levers?.dispose();

          return;
        }

        // The match is in every build (T-392, Q17). A production host serves no dev assets, so there the match stops at
        // its boot with the reason; the scripted inputs, the dev camera and the lever registry stay out of production.
        if (url.match !== null) {
          const debugSession = DEBUG_BUILD && url.debug;
          // spec: docs/specs/game/engine/engine-and-scene.md#the-engine
          // One engine per page: it owns the renderer, the loop and the scene manager; the match is a scene it loads.
          const engine = await engineModule.createEngine(canvasElement, {
            bus,
            ...(debugSession
              ? {
                  debug: {
                    /** Keeps a scene's seam for `window.botzin` (the match exposes `match`, `net`, `resources`). */
                    expose: (name: string, seam: unknown) => {
                      if (seam === undefined) {
                        Reflect.deleteProperty(matchSeams, name);
                        if (window.botzin !== undefined)
                          Reflect.deleteProperty(window.botzin, name);
                        return;
                      }
                      Object.assign(matchSeams, { [name]: seam });

                      // A scene loaded again exposes its new seams: the handle follows.
                      if (window.botzin !== undefined) {
                        Object.assign(window.botzin, { [name]: seam });
                      }
                    },
                    inspector: url.inspector,
                    ...(levers === undefined ? {} : { levers: levers.levers })
                  }
                }
              : {}),
            ...(props.observer
              ? {
                  spectators: {
                    observer: props.observer,
                    role: 'spectator' as const
                  }
                }
              : url.invitation && admission && !props.benchmark
                ? {
                    spectators: {
                      link: url.invitation,
                      role: 'player' as const,
                      secret: admission.secret
                    }
                  }
                : {}),
            loadDefinition: loadSceneDefinition,
            pad: padPort,
            page,
            /** Seeds each scene with its starting Texture quality; benchmark frames stay classic, and explicit `?debug&preset=classic` holds unless overridden by a debug lever. */
            readTextureQuality: props.benchmark
              ? () => 'classic'
              : () =>
                  debugSession &&
                  url.match?.debug.preset === 'classic' &&
                  !hasDebugTextureQuality()
                    ? 'classic'
                    : readTextureQuality(),
            touch: touchPort,
            trackTimestamp: url.debug
          });

          // Unmounted while booting: the engine would outlive its mount and keep the GPU device.
          if (unmounted()) {
            engine.dispose();

            return;
          }

          stopEngine = engine.dispose;

          // spec: docs/specs/game/scenes/match.md#params
          // The match gets the params the page read from its URL and checks them itself (the scene's `resolve`). A
          // refusal, a scenario that cannot be read included, and a page without WebGPU are already on the bus when
          // this resolves.
          const outcome = await engine.loadScene('match', url.match);

          if (outcome.kind !== 'ready' || unmounted()) {
            return;
          }

          matchBackend = engine.backend;
          /** Debug only: loads the match again through the scene manager, with the params the page read or `search`'s. */
          reloadMatch = async (search?: string) => {
            const outcome = await engine.loadScene(
              'match',
              search === undefined
                ? url.match
                : matchParamsFromUrl({ hash: '', search })
            );

            return outcome.kind === 'failed'
              ? `failed: ${outcome.error.message}`
              : outcome.kind;
          };
        } else {
          const demo = await (
            await import('../renderer/engine.ts')
          ).createEngine({
            bus,
            canvas: canvasElement,
            manualClock: url.manualClock
          });

          if (demo instanceof Error) {
            bus.dispatch({
              message: demo.message,
              status:
                demo instanceof RendererUnavailableError
                  ? 'unsupported'
                  : 'error',
              type: 'renderer/failed'
            });

            return;
          }

          // Unmounted while booting: the engine would outlive its mount and keep the GPU device.
          if (unmounted()) {
            demo.dispose();

            return;
          }

          stopEngine = demo.dispose;
          demoEngine = demo;
        }

        if (DEBUG_BUILD && url.debug) {
          const { match, net, resources } = matchSeams;
          const handle: DebugHandle | undefined =
            demoEngine === undefined
              ? match === undefined ||
                net === undefined ||
                resources === undefined ||
                matchBackend === null
                ? undefined
                : {
                    backend: matchBackend,
                    ...(matchSeams.sim === undefined
                      ? {}
                      : { sim: matchSeams.sim }),
                    ...(matchSeams.sandbox === undefined
                      ? {}
                      : { sandbox: matchSeams.sandbox }),
                    ...(matchSeams.gpu === undefined
                      ? {}
                      : { gpu: matchSeams.gpu }),
                    ...(matchSeams.textures === undefined
                      ? {}
                      : { textures: matchSeams.textures }),
                    match,
                    net,
                    resources
                  }
              : {
                  backend: demoEngine.backend,
                  probe: demoEngine.probe,
                  setTime: demoEngine.setTime
                };

          if (handle === undefined) {
            return;
          }

          window.botzin = handle;

          if (reloadMatch !== undefined) {
            handle.reloadScene = reloadMatch;
          }

          if (live !== undefined) {
            handle.live = live;
          }

          if (stutter !== undefined) {
            handle.stutter = stutter.commands;
          }

          if (
            (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
            match !== undefined
          ) {
            handle.scenario = (
              await import('../debug/scenario-command.ts')
            ).createScenarioCommands(location);
            handle.decals = (
              await import('../debug/decal-commands.ts')
            ).createDecalCommands(match);
          }

          // Mounts the panel and exposes the commands after the scene loads.
          if (levers !== undefined) {
            // spec: docs/specs/ui/touch.md#levers
            const stopTouchLevers = (
              await import('./touch/touch-levers.ts')
            ).bindTouchLevers(levers.levers.bind, touchTuning, (override) => {
              touchState.setOverride(override);
            });
            // spec: docs/specs/ui/gamepad.md#levers
            const stopPadLevers = (
              await import('./input/gamepad-levers.ts')
            ).bindGamepadLevers(levers.levers.bind, inputMode.pad.tuning);
            const stopOtherLevers = stopLevers;
            /** Unbinds the touch and gamepad groups, then disposes the registry. */
            stopLevers = () => {
              stopTouchLevers();
              stopPadLevers();
              stopOtherLevers?.();
            };
            await levers.ready();

            if (!unmounted()) {
              handle.levers = levers.commands;
            }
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
      stopBenchmarkErrors?.();
      stopTracking();
      stopLevers?.();
      stopEngine?.();
      stopLive?.();
      if (DEBUG_BUILD) {
        delete window.botzin;
      }
    };
  });

  // spec: docs/specs/ui/gamepad.md#in-match-mapping
  // A player's match maps the pad (not a spectator or a benchmark frame). The mapping is a lazy chunk loaded when a pad
  // first connects, so a desktop without a pad never fetches it.
  onSettled(() => {
    if (props.url?.match == null || props.observer || props.benchmark)
      return undefined;
    let alive = true;
    let loading = false;
    let detach: (() => void) | undefined;
    /** Loads the mapping once and attaches it. */
    const attach = () => {
      if (loading) return;
      loading = true;
      void import('./input/pad-match.ts').then((module) => {
        if (!alive) return;
        detach = module.attachPadMatch(inputMode.pad, {
          /** Toggles the Escape menu. */
          escape: () => {
            escapeMenu(owner);
          },
          openChat,
          /** Whether this client's turn is active. */
          ownTurn: () => {
            const state = bus.getState();
            const { match } = state;
            return (
              match !== null &&
              match.phase === 'active' &&
              botHudShown(
                match.phase,
                match.turnClient,
                state.net?.client ?? null,
                state.localSeats
              )
            );
          },
          port: padPort,
          rumble: inputMode.pad.rumble,
          /** Whether the global scope is active. */
          scopeActive: () => getHotkeyManager().isScopeActive('global'),
          tuning: inputMode.pad.tuning
        });
      });
    };
    const stopConnection = inputMode.pad.onConnection((connected) => {
      if (connected) attach();
    });
    if (inputMode.pad.connected()) attach();
    return () => {
      alive = false;
      stopConnection();
      detach?.();
    };
  });

  /** The touch layer exists only on a touch-only device, for a player (not a spectator or a benchmark frame). */
  const touchLayer = () =>
    touchOnly() &&
    props.url?.match != null &&
    !props.observer &&
    !props.benchmark;
  /** Only a mounted, interactive match can offer shell debug controls. */
  const showDebugControls = () =>
    props.url !== undefined &&
    !props.observer &&
    !props.benchmark &&
    (owner === null || (DEBUG_BUILD && props.url.debug));
  return (
    <main
      class="stage"
      inert={props.inert}
      ref={(element) => {
        stage = element;
      }}
    >
      <canvas
        aria-label={m.port_aria_game_view()}
        class="canvas"
        ref={(element) => {
          canvas = element;
        }}
        role="img"
      />
      {/* spec: docs/specs/ui/touch.md#the-touch-layer */}
      <Show when={touchLayer()}>
        <Loading fallback={null}>
          <TouchLayer
            bus={bus}
            inputMode={inputMode}
            port={touchPort}
            tuning={touchTuning}
          />
        </Loading>
      </Show>
      <DeviceGamma canvas={() => canvas} />
      {/* A match the classic menu launched is an ordinary game: no Debug tab unless the page is a `?debug` session. */}
      <Hud
        bus={bus}
        debugControls={showDebugControls()}
        {...(props.observer ? { spectatorName: props.observer.name } : {})}
      />
    </main>
  );
};
