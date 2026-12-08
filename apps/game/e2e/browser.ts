import { randomUUID } from 'node:crypto';

import { releaseSession, trackSession } from './harness-lifecycle.ts';
import { recordCommand } from './timing.ts';

/**
 * Which GPU a run renders on (T-282). `real` (the default on Linux): headed on the caller's display with the AGENTS.md
 * "Jobs" flags, the host GPU. `swiftshader`: a headed Chrome on a virtual display (Xvfb, started by agent-browser),
 * the software adapter; selected by `--swiftshader` on the harness command line or `BOTZIN_ADAPTER=swiftshader`.
 * `refusal` (`adapter: false`): no adapter at all, for the WebGPU refusal check. Windows and macOS have one route.
 */
export type GpuMode = 'real' | 'refusal' | 'swiftshader';

// A `--swiftshader` flag also reaches the child harnesses (Classic spawns `readback.ts`) through the environment.
if (process.argv.includes('--swiftshader')) {
  process.env.BOTZIN_ADAPTER = 'swiftshader';
}

/**
 * Which renderer backend a run exercises (T-556). `webgpu` (the default): the page picks WebGPU. `webgl2`: selected by
 * `--backend webgl2` or `BOTZIN_BACKEND=webgl2`; every page the harness opens gets `renderer=webgl2`, the session drops
 * `--enable-features=Vulkan` (on this host that flag makes Chrome composite no WebGL canvas), and WebGPU goldens are
 * never compared.
 */
export type BackendName = 'webgl2' | 'webgpu';

// A `--backend webgl2` flag also reaches the child harnesses through the environment.
{
  const at = process.argv.indexOf('--backend');
  const value =
    process.argv.find((a) => a.startsWith('--backend='))?.slice(10) ??
    (at >= 0 ? process.argv[at + 1] : undefined);

  if (value === 'webgl2' || value === 'webgpu') {
    process.env.BOTZIN_BACKEND = value;
  }
}

/** The backend this run exercises (see `BackendName`). */
export const backendName = (): BackendName =>
  process.env.BOTZIN_BACKEND === 'webgl2' ? 'webgl2' : 'webgpu';

/** Adds `renderer=webgl2` to a page address on a WebGL 2 run; any other address is returned as given. */
export const withBackend = (address: string): string => {
  if (backendName() !== 'webgl2' || !/^https?:\/\//u.test(address)) {
    return address;
  }

  const url = new URL(address);
  url.searchParams.set('renderer', 'webgl2');

  return url.href;
};

/** The GPU mode of this run (see `GpuMode`). */
export const gpuMode = (adapter = true, realDisplay = false): GpuMode => {
  if (realDisplay) return 'real';
  if (!adapter) return 'refusal';

  return process.env.BOTZIN_ADAPTER === 'swiftshader' ? 'swiftshader' : 'real';
};

/**
 * Name of the adapter a run asked for, as `tooling/run-record --adapter` takes it: `rtx3070` for the real GPU of this
 * host, `swiftshader`. The adapter a page really got is read from `requestAdapter()` and logged per session.
 */
export const adapterName = () =>
  gpuMode() === 'swiftshader' ? 'swiftshader' : 'rtx3070';

/** Why a WebGL 2 run skips every comparison with a WebGPU golden. */
export const WEBGL2_GOLDEN_SKIP =
  'WebGL 2 frames never compare against WebGPU goldens (T-556)';

/**
 * Golden file name of one Classic view, per adapter (goldens are per adapter, AGENTS.md "Jobs"): the SwiftShader set
 * keeps its original names, the real-GPU set sits beside it under `classic-golden-rtx3070-*`.
 */
export const goldenName = (view: string) =>
  gpuMode() === 'swiftshader'
    ? `classic-golden-${view}`
    : `classic-golden-rtx3070-${view}`;

/**
 * Switches that make a real-GPU screenshot plain sRGB (T-311, `docs/research/screenshot-colour-srgb.md`): on Wayland
 * Chrome takes the display's wide-gamut colour space from the compositor (`WaylandWpColorManagerV1`) and encodes an
 * extended-range canvas, and with it the whole screenshot, in it; `--force-color-profile` alone does not change that.
 * T-415: on this host Chrome later began to report `(dynamic-range: high)` and `(color-gamut: p3)` with HDR off and
 * converted the captures (`rgb(43 139 225)` read back as `(73,137,218)`, `work/t-415-compare/for-t415.md`); turning
 * off `WaylandColorManagement` and `HDR` as well keeps them exact. One `--disable-features` switch: Chrome keeps only
 * the last one it is given.
 */
export const SRGB_OUTPUT_ARGS = [
  '--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR',
  '--force-color-profile=srgb'
];

/** Flags of the real-GPU route (AGENTS.md "Jobs", "GPU"): never `--native`, never a minimized window; sRGB output. */
export const REAL_GPU_ARGS = [
  '--class=botzin-e2e',
  '--mute-audio',
  '--enable-unsafe-webgpu',
  '--ozone-platform=wayland',
  '--enable-features=Vulkan',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  ...SRGB_OUTPUT_ARGS
];

/** The real-GPU flags of a WebGL 2 run: the same without `--enable-features=Vulkan` (blank WebGL canvases here). */
const WEBGL2_GPU_ARGS = REAL_GPU_ARGS.filter(
  (flag) => flag !== '--enable-features=Vulkan'
);

/** True when this run launches headed: the real display, or the virtual one of SwiftShader and the refusal check. */
const headedRun = (mode: GpuMode) =>
  mode === 'real' ||
  (process.platform === 'linux' && process.env.BOTZIN_HEADLESS === undefined);

/**
 * Opt-in V8 flags for a diagnostic run (T-327): `BOTZIN_JS_FLAGS="--allow-natives-syntax"` adds one
 * `--js-flags=` switch to the browser's arguments, after the mode's own (the muted real-GPU flags stay as they are).
 * Unset or blank, nothing changes. A run with V8 flags is a diagnostic, never an oracle run: flags change what V8
 * compiles.
 */
const v8Flags = () => {
  const flags = process.env.BOTZIN_JS_FLAGS?.trim();

  return flags === undefined || flags === '' ? undefined : flags;
};

/**
 * Environment of one agent-browser command. Real GPU: DISPLAY and WAYLAND_DISPLAY stay, so the window opens on the
 * owner's display (covered, never minimized). SwiftShader and refusal: WebGPU finds no adapter under Wayland here, so
 * Linux runs drop the display variables and let agent-browser start Xvfb. Set `BOTZIN_HEADLESS` to keep the caller's
 * display (macOS and Windows never need this).
 */
const browserEnvironment = (
  mode: GpuMode,
  extraArgs: readonly string[] = []
) => {
  const env = { ...process.env };

  if (process.platform === 'linux' && mode === 'real') {
    env.AGENT_BROWSER_ARGS = (
      backendName() === 'webgl2' ? WEBGL2_GPU_ARGS : REAL_GPU_ARGS
    ).join('\n');
  } else if (
    process.platform === 'linux' &&
    env.BOTZIN_HEADLESS === undefined
  ) {
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    env.XDG_SESSION_TYPE = 'x11';
    // Without the x11 ozone flag Chrome here exposes `navigator.gpu` but finds no adapter: the refusal path.
    env.AGENT_BROWSER_ARGS =
      mode === 'swiftshader'
        ? '--ozone-platform=x11\n--mute-audio'
        : '--mute-audio';
  } else {
    // Test browsers never play sound on the host (owner, 2026-11-07); audio checks read the Web Audio graph.
    const callerArgs = env.AGENT_BROWSER_ARGS ?? '';
    env.AGENT_BROWSER_ARGS = callerArgs.includes('--mute-audio')
      ? callerArgs
      : [callerArgs, '--mute-audio'].filter(Boolean).join('\n');
  }

  // T-552: extra browser switches of one harness go after the mode's own, which they never replace.
  if (extraArgs.length > 0) {
    env.AGENT_BROWSER_ARGS = [env.AGENT_BROWSER_ARGS, ...extraArgs]
      .filter(Boolean)
      .join('\n');
  }

  const jsFlags = v8Flags();

  if (jsFlags !== undefined) {
    env.AGENT_BROWSER_ARGS = `${env.AGENT_BROWSER_ARGS}\n--js-flags=${jsFlags}`;
  }

  return env;
};

/** The page expression that reads whether the page sees a high dynamic range display (T-415: a converted capture). */
export const DYNAMIC_RANGE_EXPRESSION =
  "matchMedia('(dynamic-range: high)').matches";

/** The page expression that reads the adapter; it returns a one-line description or `none`. */
const ADAPTER_EXPRESSION = `(async () => {
  if (!navigator.gpu) return 'no-webgpu (insecure origin or no navigator.gpu)';
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return 'none';
  const i = adapter.info ?? {};
  return [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join('/') + (adapter.isFallbackAdapter ? ' (fallback)' : '');
})()`;

/** The device-wide key `onboarding/experience.ts` reads for a profile without its own answer. */
const ONBOARDED_KEY = 'botzin.onboarding.v1';

/** True for an http or https address. */
const isHttp = (value: string) => /^https?:\/\//u.test(value);

/**
 * Creates an isolated agent-browser session. `webgpu: false` launches the stock browser without the WebGPU
 * preset; `adapter: false` also keeps Chrome from finding a GPU adapter (Linux only), to test the refusal.
 */
export const createBrowser = ({
  adapter = true,
  extraArgs = [],
  launchArgs = [],
  onboarded = true,
  realDisplay = false,
  webgpu = true
}: {
  adapter?: boolean;
  /** Browser switches added after the mode's own (`AGENT_BROWSER_ARGS`), never replacing them (T-552). */
  extraArgs?: string[];
  launchArgs?: string[];
  /** `false` leaves the profile without a starting experience, so the onboarding screen opens (T-549). */
  onboarded?: boolean;
  realDisplay?: boolean;
  webgpu?: boolean;
} = {}) => {
  const session = `t057-${randomUUID()}`;
  const mode = gpuMode(adapter, realDisplay);
  const headed = headedRun(mode) ? ['--headed'] : [];

  let launched = false;
  let adapterLogged = false;

  let sessionTracked = false;
  /** The origins whose storage already says the player chose a starting experience. */
  const seeded = new Set<string>();

  /** Runs one CLI command and returns its output; a non-zero exit throws with both streams. */
  const run = async (given: string[]): Promise<string> => {
    // A WebGL 2 run asks every page it opens for the fallback backend.
    const args =
      given[0] === 'open'
        ? given.map((arg) => (isHttp(arg) ? withBackend(arg) : arg))
        : given;
    const closing = args[0] === 'close';

    if (!sessionTracked) {
      if (closing) return '';
      trackSession(session);
      sessionTracked = true;
    }

    // spec: docs/specs/ui/classic-menu.md#onboarding
    // A harness plays as a player who already chose a starting experience: before the first page of an origin, its
    // storage gets the device-wide answer from a page of that origin that runs none of the game.
    const target = args[0] === 'open' ? args.find(isHttp) : undefined;
    if (onboarded && target !== undefined) {
      const { origin } = new URL(target);
      if (!seeded.has(origin)) {
        seeded.add(origin);
        const logged = adapterLogged;
        adapterLogged = true;
        await run(['open', `${origin}/__onboarded`]);
        await run(['eval', `localStorage.setItem('${ONBOARDED_KEY}', 'e2e')`]);
        adapterLogged = logged;
      }
    }

    const begin = performance.now();
    const child = Bun.spawn(
      [
        'agent-browser',
        '--session',
        session,
        // The preset forces SwiftShader on Linux; the real route gets WebGPU from the AGENTS.md flags instead.
        ...(webgpu && mode !== 'real' ? ['--webgpu'] : []),
        ...headed,
        ...launchArgs,
        ...args
      ],
      {
        env: browserEnvironment(mode, extraArgs),
        stderr: 'pipe',
        stdout: 'pipe'
      }
    );
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text()
    ]);

    recordCommand(
      launched ? (args[0] ?? '') : `launch+${args[0] ?? ''}`,
      performance.now() - begin,
      args.slice(1).join(' ')
    );
    launched = true;

    if (code !== 0) {
      throw new Error(`agent-browser ${args[0] ?? ''}: ${stderr} ${stdout}`);
    }

    if (closing) {
      releaseSession(session);
      sessionTracked = false;
      adapterLogged = false;
    }
    if (args[0] === 'open' && !adapterLogged) await logAdapter();

    return stdout;
  };

  /** Evaluates a JSON-serialisable page expression; a promise is awaited by the page, not the CLI. */
  const evaluate = async <T>(expression: string): Promise<T | undefined> => {
    const response = JSON.parse(await run(['eval', '--json', expression])) as {
      data?: { result?: T };
      error?: string;
      success: boolean;
    };

    if (!response.success) {
      throw new Error(
        `browser evaluation failed: ${response.error ?? expression}`
      );
    }

    return response.data?.result;
  };

  /**
   * Reads the adapter from `requestAdapter()` and prints one `ADAPTER` line (once per session) so every run log names
   * it. The real-GPU route throws when the page got a software adapter: a run labelled real must not be SwiftShader.
   */
  const logAdapter = async () => {
    if (adapterLogged || !webgpu || mode === 'refusal') return;

    adapterLogged = true;

    const info = (await evaluate<string>(ADAPTER_EXPRESSION)) ?? 'none';
    const high = (await evaluate<boolean>(DYNAMIC_RANGE_EXPRESSION)) === true;

    const backendTag = backendName() === 'webgl2' ? ' backend=webgl2' : '';

    console.error(`ADAPTER [${mode}] ${session}${backendTag}: ${info}`);
    console.error(`DYNAMIC-RANGE [${mode}] ${session}: high=${String(high)}`);

    if (mode === 'real' && /swiftshader|llvmpipe|\bnone\b/i.test(info)) {
      throw new Error(
        `real-GPU run got adapter "${info}" (T-282); fix the display or pass --swiftshader`
      );
    }

    // T-415: a page that sees a high dynamic range display gets colour-converted screenshots; stop before scoring one.
    if (mode === 'real' && high) {
      throw new Error(
        'real-GPU run reports (dynamic-range: high): its captures are colour-converted (T-415); check SRGB_OUTPUT_ARGS'
      );
    }
  };

  return { evaluate, logAdapter, mode, run };
};

/** The browser handle the checks use. */
export type Browser = ReturnType<typeof createBrowser>;
