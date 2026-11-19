// spec: docs/specs/ui/storybook.md#visual-snapshots
// One agent-browser session for the snapshot runner (INV-PLATFORM-006), launched the way AGENTS.md "Jobs" ("GPU")
// asks: headed on the real display with the real GPU, muted, never minimized, sRGB output; `--swiftshader` selects the
// software adapter on a virtual display instead. The game's harness does the same in `apps/game/e2e/browser.ts`; an app
// never imports another app, so the few flags are repeated here.
import { randomUUID } from 'node:crypto';

/** The real-GPU flags (AGENTS.md "Jobs", "GPU"), with the switches that make a screenshot plain sRGB (T-311). */
const REAL_GPU_ARGS = [
  '--mute-audio',
  '--enable-unsafe-webgpu',
  '--ozone-platform=wayland',
  '--enable-features=Vulkan',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-features=WaylandWpColorManagerV1',
  '--force-color-profile=srgb'
];

/** The page expression that describes the adapter: `vendor/architecture/device/description`, or why there is none. */
const ADAPTER_EXPRESSION = `(async () => {
  if (!navigator.gpu) return 'no-webgpu';
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return 'none';
  const i = adapter.info ?? {};
  return [i.vendor, i.architecture, i.device, i.description].join('/');
})()`;

/** A browser session. */
export type SnapshotBrowser = {
  /** Reads the adapter the page got. */
  readonly adapter: () => Promise<string>;
  /** Closes the session; safe to call twice. */
  readonly close: () => Promise<void>;
  /** True when Storybook shows its error display instead of the story. */
  readonly failed: () => Promise<boolean>;
  /** Opens a URL and waits until a page expression is true. */
  readonly open: (url: string, readyExpression: string) => Promise<void>;
  /** Screenshots one element to a PNG file. */
  readonly screenshot: (selector: string, path: string) => Promise<void>;
};

/**
 * The environment of one agent-browser command: the real-GPU flags on Linux (DISPLAY and WAYLAND_DISPLAY kept), or
 * SwiftShader on a virtual display (the display variables dropped, X11), or only `--mute-audio` elsewhere.
 * @param swiftshader whether to run on the software adapter
 * @returns the environment
 */
const browserEnvironment = (swiftshader: boolean): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  if (process.platform === 'linux' && !swiftshader) {
    env.AGENT_BROWSER_ARGS = REAL_GPU_ARGS.join('\n');
  } else if (process.platform === 'linux') {
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    env.XDG_SESSION_TYPE = 'x11';
    env.AGENT_BROWSER_ARGS = '--ozone-platform=x11\n--mute-audio';
  } else {
    env.AGENT_BROWSER_ARGS = '--mute-audio';
  }
  return env;
};

/**
 * Starts a session (lazily: the first command launches the browser).
 * @param swiftshader whether to run on the software adapter
 * @returns the session
 */
export const createSnapshotBrowser = (
  swiftshader: boolean
): SnapshotBrowser => {
  const session = `bz-storybook-${randomUUID()}`;
  const env = browserEnvironment(swiftshader);
  let closed = false;

  /**
   * Runs one agent-browser command; a non-zero exit throws with its output.
   * @param args the command and its arguments
   * @returns its standard output
   */
  const run = async (args: readonly string[]): Promise<string> => {
    const child = Bun.spawn(
      [
        'agent-browser',
        '--session',
        session,
        '--headed',
        ...(swiftshader ? ['--webgpu'] : []),
        ...args
      ],
      { env, stderr: 'pipe', stdout: 'pipe' }
    );
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text()
    ]);
    if (code !== 0) {
      throw new Error(
        `agent-browser ${args[0] ?? ''}: ${stderr.trim()} ${stdout.trim()}`
      );
    }
    return stdout;
  };

  /**
   * Evaluates a page expression; a promise is awaited by the page.
   * @param expression the JavaScript expression
   * @returns its JSON result
   */
  const evaluate = async (expression: string): Promise<unknown> => {
    const out = JSON.parse(await run(['eval', '--json', expression])) as {
      data?: { result?: unknown };
    };
    return out.data?.result;
  };
  let sized = false;

  return {
    /** Reads the adapter the page got. */
    async adapter() {
      const result = await evaluate(ADAPTER_EXPRESSION);
      return typeof result === 'string' ? result : 'none';
    },
    /** Closes the session; safe to call twice. */
    async close() {
      if (closed) return;
      closed = true;
      await run(['close']).catch(() => '');
    },
    /** True when Storybook shows its error display instead of the story. */
    async failed() {
      return (
        (await evaluate(
          "document.body.classList.contains('sb-show-errordisplay')"
        )) === true
      );
    },
    /**
     * Opens a URL and waits until a page expression is true.
     * @param url the page
     * @param readyExpression the expression to wait for
     */
    async open(url, readyExpression) {
      await run(['open', url]);
      if (!sized) {
        // DPR 1 and a fixed viewport: one CSS pixel is one image pixel, and every run lays out the same.
        await run(['set', 'viewport', '1280', '720', '1']);
        sized = true;
      }
      await run(['wait', '--fn', readyExpression]);
    },
    /**
     * Screenshots one element to a PNG file.
     * @param selector the element
     * @param path the file
     */
    async screenshot(selector, path) {
      await run(['screenshot', selector, path]);
    }
  };
};
