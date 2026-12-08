import type { createRegistry } from '@botzin/levers/registry';
// The engine's entry point (engine-and-scene.md): `createEngine`, the facade over what exists once per page (the one
// WebGPU renderer, the KTX2 loader, the frame loop, the scene manager and the binding to the shell bus), and the
// versions boot check that runs before the first scene. The shell reaches it by dynamic import only (file-layout.md,
// "Import zones"), so three.js stays out of the first chunk.
import type { WebGPURenderer } from 'three/webgpu';

import { createLogger } from '@botzin/log/logger';

import type { SpectatorRole } from '../classic-network/match-peer.ts';
import type { GameBus } from '../shell/game-bus.ts';
import type { PadPort } from '../shell/input/pad-port.ts';
import type { TouchPort } from '../shell/touch/touch-port.ts';
import type {
  AnySceneDefinition,
  HistoryMode
} from './scenes/scene-definition.ts';
import type { ManagerEffect } from './scenes/state.ts';
import type { PageDecision } from './versions/boot.ts';
import type { VersionMismatchError, Versions } from './versions/versions.ts';

import {
  createGpuContentCache,
  type GpuContentCache
} from './assets/gpu-cache.ts';
import { createAudioContextSource, type EngineAudio } from './audio-context.ts';
import { backendIdOf } from './backends/backend.ts';
import { createRenderer } from './backends/create-renderer.ts';
import { RendererUnavailableError } from './backends/renderer-error.ts';
import { createKtxLoader } from './ktx-textures.ts';
import { createLoop, type Loop } from './loop.ts';
import {
  createSceneManager,
  type TransitionOutcome
} from './scenes/scene-manager.ts';
import {
  createWorldTextures,
  type ReadTextureQuality,
  type TextureVariants,
  type WorldTextures
} from './textures/world-textures.ts';
import {
  bootVersions,
  clientUrl,
  readPublishedClients
} from './versions/boot.ts';
import {
  ASSETS_BASE,
  BUILD_RELEASE,
  CLIENT_BASE,
  DEV_ASSETS_BASE
} from './versions/build-versions.ts';
import { fetchJson } from './versions/fetch-json.ts';
import { type BootCheckError, checkRelease } from './versions/release-check.ts';
import { createViewport, type EngineViewport } from './viewport.ts';

// The shell reaches the boot check's notice through this module, its one dynamic import of the engine.
export { bootLink, bootNotice } from './versions/boot.ts';

/** Reads a release document with the page's `fetch` (`versions/fetch-json.ts`: no HTTP cache, an HTTP error rejects). */
const readJson = (url: string) => fetchJson(url, fetch);

/**
 * The versions boot check, before the first scene: the release this page is (`checkRelease`), then the active-match
 * record (`bootVersions`), which may reload the page into the client a running match requires; on a reload the
 * returned promise never settles, so the page boots no further.
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const runBootCheck = async (page: {
  /** The page's base URL (`document.baseURI`), where this build's `client.json` sits. */
  readonly baseUri: string;
  readonly hash: string;
  /** Replaces the page with the required client. */
  readonly replace: (url: string) => void;
  readonly search: string;
  readonly spectator?: boolean;
}): Promise<BootCheckError | PageDecision> => {
  const release = await checkRelease(BUILD_RELEASE, {
    assetsBase: ASSETS_BASE,
    clientJsonUrl: new URL('client.json', page.baseUri).href,
    // The dev server's own assets index is checked at boot like a released one (T-392; versions.md, "Local now, CDN later").
    devAssetsBase: DEV_ASSETS_BASE,
    fetchJson: readJson
  });

  if (release !== undefined) {
    return release;
  }

  // A watcher checks the release but never touches the active player's recovery record.
  if (page.spectator) return { kind: 'continue' } as const;

  return bootVersions(BUILD_RELEASE, {
    clientBase: CLIENT_BASE,
    /** Reads the published-client list. */
    fetchReleases: () =>
      readJson(`${CLIENT_BASE.replace(/\/+$/u, '')}/releases.json`),
    hash: page.hash,
    now: Date.now,
    reload: page.replace,
    search: page.search,
    storage: localStorage
  });
};

/** The published client versions from `<client base>/releases.json`, or undefined when the list cannot be read. */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const fetchPublishedClients = () =>
  readPublishedClients(() =>
    readJson(`${CLIENT_BASE.replace(/\/+$/u, '')}/releases.json`)
  );

const log = createLogger().scope('engine');

/** The GPU content cache's default budget: 256 MiB of geometry, texture and animation bytes (`HYPOTHESIS` until measured on a phone). */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const DEFAULT_GPU_BUDGET_BYTES = 256 * 1024 * 1024;

/** The engine's handle: a facade. Everything else is reached through the bus or through a scene. */
// spec: docs/specs/game/engine/engine-and-scene.md#the-engine
export type Engine = {
  /** The backend the renderer runs on (`webgpu` or `webgl2`), or null when the browser has neither. */
  readonly backend: null | string;
  /** Disposes the active scene and any pending transition, then the loop, the KTX2 loader and the renderer. Idempotent. */
  readonly dispose: () => void;
  /** Loads a scene by name with untrusted input; never rejects. Without WebGPU it resolves and does nothing. */
  readonly loadScene: (
    name: string,
    input: unknown,
    history?: HistoryMode
  ) => Promise<TransitionOutcome>;
};

/** What exists once per page, as every scene's `resolve` and `create` receive it. */
// spec: docs/specs/game/engine/engine-and-scene.md#the-engine
export type EngineContext = {
  /** The page's one audio context, created on the first gesture and closed by the engine's disposal only (audio.md). */
  readonly audio: EngineAudio;
  readonly bus: GameBus;
  readonly canvas: HTMLCanvasElement;
  /** The debug capability record, or undefined outside a debug session. */
  readonly debug: EngineDebug | undefined;
  /** Fetches a text file under a transition's signal; rejects on a failed response. */
  readonly fetchText: (url: string, signal: AbortSignal) => Promise<string>;
  /** The GPU content cache every scene leases its shape templates from (asset-loading.md, "GPU content caches"). */
  readonly gpu: GpuContentCache;
  readonly ktx: EngineKtx;
  readonly loop: Loop;
  /** The pad's link to the attached controls (`shell/input/pad-port.ts`), when the page has one. */
  readonly pad?: PadPort;
  /** What a scene may ask of the page: the page injects it, nothing below reads or writes the URL itself. */
  readonly page: EnginePage;
  readonly renderer: WebGPURenderer;
  readonly spectators?: SpectatorRole;
  /**
   * The renderer's file-backed texture and shape loader: its one KTX2 loader (`ktx`), the texture quality tiers and
   * one orientation for every texture (`engine/textures/world-textures.ts`).
   */
  readonly textures: WorldTextures;
  /** The touch layer's link to the attached controls (`shell/touch/touch-port.ts`), when the page has one. */
  readonly touch?: TouchPort;
  readonly versions: Pick<Versions, 'assets' | 'client'>;
  /** The canvas size and the render-scale cap (`viewport.ts`): the engine sizes the renderer, scenes read and subscribe. */
  readonly viewport: EngineViewport;
};

/**
 * The debug capability record: present only in debug builds behind `?debug` (the composition root decides). A scene
 * hands its test seams to `expose`; nothing else reaches into a scene from outside.
 */
// spec: docs/specs/game/engine/engine-and-scene.md#the-engine
export type EngineDebug = {
  /** Publishes a scene's seam under `name` (for the match: `match`, `net`, `resources`). */
  readonly expose: (name: string, seam: unknown) => void;
  /** Whether the page asked for the three.js Inspector (`?inspector`). */
  readonly inspector: boolean;
  /** The page's scoped lever binder and optional startup settings. */
  readonly levers?: EngineLevers;
};

/** The KTX2 loader the engine owns: one per page, bound to the one device (ADR 0016). */
export type EngineKtx = ReturnType<typeof createKtxLoader>;

/** What a scene may do with the lever registry: bind a group; the returned function unbinds it. */
// spec: docs/specs/game/engine/scene-levers.md#rules
export type EngineLevers = Pick<ReturnType<typeof createRegistry>, 'bind'> & {
  /** Applies the page's starting settings once the first match's groups are available. */
  readonly applyInitial?: () => Promise<void>;
};

/** What the page gives the engine. Everything is injected, so a test builds an engine without a GPU or a page. */
export type EngineOptions = {
  readonly bus: GameBus;
  /** The client base a version reload goes to (versions.md, "When versions do not fit"). */
  readonly clientBase?: string;
  /** Creates the audio source; the real one (gestures on `globalThis`) by default. */
  readonly createAudio?: () => EngineAudio;
  /** Creates the KTX2 loader on the renderer; the real one by default. */
  readonly createKtx?: (renderer: WebGPURenderer) => EngineKtx;
  /** Creates the renderer, or returns the refusal; the real one by default. */
  readonly createRenderer?: (
    canvas: HTMLCanvasElement,
    trackTimestamp: boolean
  ) => Promise<Error | WebGPURenderer>;
  /** The debug capability record (debug builds behind `?debug` only). */
  readonly debug?: EngineDebug;
  /** Reads the tier index of the build's game files; `texture-variants.json` by default. */
  readonly fetchTextureVariants?: () => Promise<TextureVariants>;
  /** The GPU content cache's total byte budget; `DEFAULT_GPU_BUDGET_BYTES` by default. */
  readonly gpuBudgetBytes?: number;
  /** Loads a scene definition by name: `scenes/registry.ts` `loadSceneDefinition`. */
  readonly loadDefinition: (
    name: string
  ) => Promise<AnySceneDefinition<EngineContext> | Error>;
  /** The pad's link to the attached controls; the match sets it while its player bindings are attached. */
  readonly pad?: PadPort;
  /** The page's capabilities (`pages/_page.ts` `createPage` on a real page, a fake in a test). */
  readonly page: EnginePage;
  /** Reads the player's texture quality (`work/texture-setting.md`); `classic` by default. */
  readonly readTextureQuality?: ReadTextureQuality;
  readonly spectators?: SpectatorRole;
  /** The touch layer's link to the attached controls; the match sets it while its player bindings are attached. */
  readonly touch?: TouchPort;
  /** Whether the renderer tracks GPU timestamps (the debug performance panel). */
  readonly trackTimestamp?: boolean;
  /** This build's client and assets versions. */
  readonly versions?: Pick<Versions, 'assets' | 'client'>;
};

/**
 * The page's capabilities, injected by the page (owner rule, 2026-11-18): the engine, the scenes and the net code
 * never read `location` or call `history`. The query and the fragment are the strings the page read once; the
 * functions are the only ways anything below changes the address bar or leaves the page.
 */
// spec: docs/specs/game/engine/engine-and-scene.md#the-page
export type EnginePage = {
  /** The page's fragment as the page read it: the room's secret, which only ever goes back into a URL fragment. */
  readonly hash: string;
  /**
   * The page's current URL, fragment included, read at call time: the match keeps it on the device as its rejoin link
   * (INV-NET-003 device-local exception), never sends it anywhere.
   */
  readonly link: () => string;
  /** Calls `listener` when the page is closed or navigated away; returns the unsubscribe. */
  readonly onHide: (listener: () => void) => () => void;
  /** Replaces the page with another URL (a version reload). */
  readonly replace: (url: string) => void;
  /** The page's query as the page read it. */
  readonly search: string;
  /** A host puts its fresh room into the address bar's fragment, for the player to share (INV-NET-003). */
  readonly shareRoom: (credentials: {
    readonly roomId: string;
    readonly secret: string;
  }) => void;
  /** Writes the active scene and its URL-safe params into the address bar, keeping the fragment byte for byte. */
  readonly writeScene: (
    name: string,
    query: Readonly<Record<string, string>>,
    history: HistoryMode
  ) => void;
};

/** The debug seam over the GPU content cache (`window.botzin.gpu`): its counters and the flush the baseline check uses. */
export type GpuSeam = Pick<
  GpuContentCache,
  'builds' | 'bytes' | 'entries' | 'flush'
>;

/** The debug seam over the renderer's texture loader (`window.botzin.textures`): its quality and the refused world files. */
export type TexturesSeam = Pick<WorldTextures, 'missingKtx2' | 'quality'>;

/** Fetches text under a signal; a failed response rejects with its status. */
const fetchText = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { signal });

  if (!response.ok) {
    throw new Error(`HTTP ${String(response.status)}`);
  }

  return response.text();
};

/** The handle of a page without WebGPU: the same shape, and `loadScene` resolves without doing anything. */
const INERT_ENGINE: Engine = {
  backend: null,
  /** Nothing to release. */
  dispose: () => undefined,
  /** No renderer: no scene loads, and no call site has to branch on availability. */
  loadScene: () => Promise.resolve({ kind: 'aborted' })
};

/**
 * Creates the page's engine on `canvas`: the one renderer (so one GPU device), the KTX2 loader, the frame loop on the
 * renderer's animation loop and the scene manager. Without WebGPU it sets the bus status to `unsupported` and returns a
 * handle of the same shape that loads nothing (INV-PLATFORM-001, ADR 0002).
 */
// spec: docs/specs/game/engine/engine-and-scene.md#the-engine
export const createEngine = async (
  canvas: HTMLCanvasElement,
  options: EngineOptions
): Promise<Engine> => {
  const { bus, debug } = options;
  const { page } = options;
  const versions = options.versions ?? BUILD_RELEASE;
  const renderer = await (options.createRenderer ?? createRenderer)(
    canvas,
    options.trackTimestamp === true
  );

  if (renderer instanceof Error) {
    bus.dispatch({
      message: renderer.message,
      status:
        renderer instanceof RendererUnavailableError ? 'unsupported' : 'error',
      type: 'renderer/failed'
    });

    return INERT_ENGINE;
  }

  const ktx = (options.createKtx ?? createKtxLoader)(renderer);
  const textures = createWorldTextures({
    ...(options.fetchTextureVariants === undefined
      ? {}
      : { fetchVariants: options.fetchTextureVariants }),
    ...(options.readTextureQuality === undefined
      ? {}
      : { readQuality: options.readTextureQuality }),
    ktx
  });
  // spec: docs/specs/game/engine/engine-and-scene.md#disposal
  const gpu = createGpuContentCache({
    budgetBytes: options.gpuBudgetBytes ?? DEFAULT_GPU_BUDGET_BYTES,
    /** The over-budget diagnostic. */
    warn: (message, data) => {
      log.warn(message, data);
    }
  });
  const loop = createLoop({
    /** The renderer's animation loop drives the page's one frame loop. */
    schedule: (callback) => {
      void renderer.setAnimationLoop(callback);
    }
  });
  // spec: docs/specs/game/engine/shader-warm-up.md#rules
  const measurement =
    import.meta.env.MODE !== 'production'
      ? await import('./scenes/warm-up-metrics.ts')
      : undefined;
  const viewport = createViewport({ bus, renderer });
  const audio = (options.createAudio ?? createAudioContextSource)();
  const context: EngineContext = {
    ...(options.spectators ? { spectators: options.spectators } : {}),
    ...(options.touch ? { touch: options.touch } : {}),
    ...(options.pad ? { pad: options.pad } : {}),
    audio,
    bus,
    canvas,
    debug,
    fetchText,
    gpu,
    ktx,
    loop,
    page,
    renderer,
    textures,
    versions,
    viewport
  };
  // The first scene of a page load is the one its URL names, so the URL is already right and is left byte for byte;
  // later navigations write theirs.
  let urlIsCurrent = true;
  // spec: docs/specs/game/engine/shader-warm-up.md#rules
  // The page asked for the development measurement on the transition being warmed up (`?warmupmetrics`).
  let readyMetrics = false;
  const manager = createSceneManager<EngineContext>({
    /**
     * No bundle exists to lease while scenes read the dev routes (asset-bundles.md): a scope that holds nothing, until
     * the asset runtime is wired with the dev assets index (T-392).
     */
    createAssets: () => ({
      /** Nothing leased. */
      dispose: () => undefined,
      /** Nothing to wait for. */
      load: () => Promise.resolve(undefined)
    }),
    engine: context,
    loadDefinition: options.loadDefinition,
    // spec: docs/specs/game/engine/shader-warm-up.md#rules
    /** Records the first frames after the ready event. */
    onReady: (disposer) => {
      if (readyMetrics) measurement?.measureReadyFrames(loop, disposer);
    },
    /** The shell shows loading and failures; a scene publishes its own ready state when it activates. */
    publishStatus: (effect: ManagerEffect) => {
      if (effect.status === 'loading') {
        bus.dispatch({ status: 'loading', type: 'renderer/loading' });
      } else if (effect.status === 'error') {
        bus.dispatch({
          message: effect.message ?? `scene ${effect.name} failed`,
          status: 'error',
          type: 'renderer/failed'
        });
      }
    },
    /** An error after a scene activated never stops that scene: it is logged. */
    reportError: (error) => {
      log.error('scene transition', { message: error.message });
    },
    /** Reloads into the client the input requires, keeping the query and the fragment (the room secret). */
    requestReload: (error: VersionMismatchError) => {
      page.replace(
        clientUrl(
          options.clientBase ?? CLIENT_BASE,
          error.required.client,
          page.search,
          page.hash
        )
      );
    },
    setFrame: loop.setActive,
    versions,
    /** The scene's own warm-up runs between `create` and `activate` (shader-warm-up.md); a scene with none is not waited for. */
    warmUp: async (created, signal, input) => {
      if (measurement === undefined) {
        await created.warmUp?.(signal);
      } else {
        readyMetrics = await measurement.measureWarmUp(created, signal, input);
      }
    },
    /** The page writes the active scene into its URL; the first scene of a page load came from that URL already. */
    writeUrl: (name, query, history) => {
      if (urlIsCurrent) {
        urlIsCurrent = false;

        return;
      }

      page.writeScene(name, query, history);
    }
  });
  let disposed = false;

  debug?.expose('gpu', {
    builds: gpu.builds,
    bytes: gpu.bytes,
    entries: gpu.entries,
    flush: gpu.flush
  } satisfies GpuSeam);
  // The renderer's texture loader: the quality it reads and the world files it refused for having no KTX2 form.
  debug?.expose('textures', {
    missingKtx2: textures.missingKtx2,
    quality: textures.quality
  } satisfies TexturesSeam);

  /**
   * Releases the scene, the manager, the GPU content cache, the audio context, the loop, the KTX2 loader and the GPU
   * device, in that order (engine-and-scene.md "Disposal").
   */
  const dispose = () => {
    if (disposed) {
      return;
    }

    disposed = true;
    stopHide();
    manager.dispose();
    // After the scene has given its leases back, before the loop and the renderer: the cache frees its geometry and textures.
    gpu.dispose();
    audio.dispose();
    loop.dispose();
    viewport.dispose();
    textures.dispose();
    void renderer.dispose();
  };

  // A page that is closed or navigated away drops its GPU device now, instead of letting the browser destroy it under
  // a running loop (which logs "Device Lost").
  const stopHide = page.onHide(dispose);
  loop.start();

  return {
    backend: backendIdOf(renderer),
    dispose,
    /** Loads a scene through the manager; nothing after `dispose`. */
    loadScene: (name, input, history) =>
      disposed
        ? Promise.resolve({ kind: 'aborted' })
        : manager.loadScene(name, input, history)
  };
};
