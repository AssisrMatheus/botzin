// Which three.js backend this page renders on (INV-PLATFORM-001, ADR 0066): WebGPU where the browser has an adapter,
// else WebGL 2 as the fallback, else the refusal. The probes touch scratch objects only, never the game's canvas: a
// canvas keeps the first context type it is asked for.
// spec: docs/specs/game/engine/renderer-backends.md#selection

/** The backends a renderer shell exists for. */
export type RendererBackendId = 'webgl2' | 'webgpu';

/**
 * The backend a created renderer runs on: WebGL 2 only when its backend carries three.js's marker (not
 * `constructor.name`: production builds minify class names).
 */
export const backendIdOf = (renderer: {
  readonly backend?: object;
}): RendererBackendId =>
  renderer.backend !== undefined && 'isWebGLBackend' in renderer.backend
    ? 'webgl2'
    : 'webgpu';

/** What a browser can run, as the probes found it. */
export type BackendSupport = {
  readonly webgl2: boolean;
  readonly webgpu: boolean;
};

/** What the page may ask for: `auto` takes WebGPU first; `webgl2` skips WebGPU (the `?renderer=webgl2` test knob). */
export type RendererPreference = 'auto' | 'webgl2';

/** Whether `navigator.gpu` exists and yields an adapter. */
export const hasWebGpuAdapter = async () => {
  const gpu: unknown = Reflect.get(navigator, 'gpu');

  if (
    typeof gpu !== 'object' ||
    gpu === null ||
    !('requestAdapter' in gpu) ||
    typeof gpu.requestAdapter !== 'function'
  ) {
    return false;
  }

  try {
    const adapter: unknown = await Reflect.apply(gpu.requestAdapter, gpu, []);

    return adapter !== null && adapter !== undefined;
  } catch {
    return false;
  }
};

/** Whether a scratch canvas yields a WebGL 2 context; the context is released at once. */
export const hasWebGl2Context = () => {
  try {
    const context = document.createElement('canvas').getContext('webgl2');

    if (context === null) return false;

    context.getExtension('WEBGL_lose_context')?.loseContext();

    return true;
  } catch {
    return false;
  }
};

/**
 * The backend for a preference and what the browser supports; `undefined` when nothing can render. Pure, so the
 * choice is tested without a browser.
 */
// spec: docs/specs/game/engine/renderer-backends.md#selection
export const chooseBackend = (
  preference: RendererPreference,
  support: BackendSupport
): RendererBackendId | undefined => {
  if (preference === 'auto' && support.webgpu) return 'webgpu';

  return support.webgl2 ? 'webgl2' : undefined;
};

/** The page's preference: set once by the page boundary before any renderer exists (`?renderer=webgl2`). */
let preference: RendererPreference = 'auto';

/** Sets the page's preference. Only the page boundary calls it; the engine never reads the URL. */
export const setRendererPreference = (next: RendererPreference) => {
  preference = next;
  selected = undefined;
  current = undefined;
};

/** The selection once it is known, for code that cannot wait (the Options screen). */
let current: RendererBackendId | undefined;

/** The page's backend once `selectBackend` has answered; `undefined` before that and when nothing can render. */
export const currentBackend = () => current;

/** The one selection of this page: what a browser supports cannot change while the page lives. */
let selected: Promise<RendererBackendId | undefined> | undefined;

/** Probes the browser once and returns the backend every renderer of this page uses. */
export const selectBackend = () => {
  selected ??= (async () => {
    current = chooseBackend(preference, {
      webgl2: hasWebGl2Context(),
      // Not probed when the page skips WebGPU: a probe would wake the GPU process for an adapter nobody uses.
      webgpu: preference === 'auto' && (await hasWebGpuAdapter())
    });

    return current;
  })();

  return selected;
};

/** Who is told when the page's backend changes after selection (the menu's Classic-only state). */
const watchers = new Set<(backend: RendererBackendId) => void>();

/** Calls `listener` when a failed WebGPU start moves the page to WebGL 2; returns the unsubscribe. */
export const watchBackend = (
  listener: (backend: RendererBackendId) => void
) => {
  watchers.add(listener);

  return () => {
    watchers.delete(listener);
  };
};

/**
 * Records that WebGPU failed to start although an adapter answered: every later renderer of this page, the Options
 * screen and the effects use WebGL 2 from now on, with no question to the player.
 */
// spec: docs/specs/game/engine/renderer-backends.md#selection
export const fallBackToWebGl2 = () => {
  current = 'webgl2';
  selected = Promise.resolve<RendererBackendId | undefined>('webgl2');

  for (const watcher of watchers) watcher('webgl2');
};
