import { randomUUID } from 'node:crypto';

import { trackSession } from './harness-lifecycle.ts';
import { recordCommand } from './timing.ts';

/**
 * Environment for a headed Chrome on a virtual display: WebGPU needs a real surface, and under Wayland Chrome
 * finds no adapter, so Linux runs drop the display variables and let agent-browser start Xvfb. Set
 * `BOTZIN_HEADLESS` to keep the caller's display (macOS and Windows never need this).
 */
const browserEnvironment = (adapter: boolean, realDisplay: boolean) => {
  const env = { ...process.env };

  if (realDisplay) {
    // Real display and GPU (T-132 item 5): keep DISPLAY and WAYLAND_DISPLAY, headed, muted.
    env.AGENT_BROWSER_ARGS = [
      '--mute-audio',
      '--enable-unsafe-webgpu',
      '--ozone-platform=wayland',
      '--enable-features=Vulkan'
    ].join('\n');
  } else if (
    process.platform === 'linux' &&
    env.BOTZIN_HEADLESS === undefined
  ) {
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    env.XDG_SESSION_TYPE = 'x11';
    // Without the x11 ozone flag Chrome here exposes `navigator.gpu` but finds no adapter: the refusal path.
    env.AGENT_BROWSER_ARGS = adapter
      ? '--ozone-platform=x11\n--mute-audio'
      : '--mute-audio';
  } else {
    // Test browsers never play sound on the host (owner, 2026-11-07); audio checks read the Web Audio graph.
    const callerArgs = env.AGENT_BROWSER_ARGS ?? '';
    env.AGENT_BROWSER_ARGS = callerArgs.includes('--mute-audio')
      ? callerArgs
      : [callerArgs, '--mute-audio'].filter(Boolean).join('\n');
  }

  return env;
};

/**
 * Creates an isolated agent-browser session. `webgpu: false` launches the stock browser without the WebGPU
 * preset; `adapter: false` also keeps Chrome from finding a GPU adapter (Linux only), to test the refusal.
 */
export const createBrowser = ({
  adapter = true,
  launchArgs = [],
  realDisplay = false,
  webgpu = true
}: {
  adapter?: boolean;
  launchArgs?: string[];
  realDisplay?: boolean;
  webgpu?: boolean;
} = {}) => {
  const session = `t057-${randomUUID()}`;
  const headed =
    realDisplay ||
    (process.platform === 'linux' && process.env.BOTZIN_HEADLESS === undefined)
      ? ['--headed']
      : [];

  let launched = false;

  // T-281: the session is closed on every exit path of the harness, even when the check never reaches its own close.
  trackSession(session);

  /** Runs one CLI command and returns its output; a non-zero exit throws with both streams. */
  const run = async (args: string[]) => {
    const begin = performance.now();
    const child = Bun.spawn(
      [
        'agent-browser',
        '--session',
        session,
        ...(webgpu ? ['--webgpu'] : []),
        ...headed,
        ...launchArgs,
        ...args
      ],
      {
        env: browserEnvironment(adapter, realDisplay),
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

    return stdout;
  };

  /** Evaluates a JSON-serialisable page expression; a promise is awaited by the page, not the CLI. */
  const evaluate = async <T>(expression: string) => {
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

  return { evaluate, run };
};

/** The browser handle the checks use. */
export type Browser = ReturnType<typeof createBrowser>;
