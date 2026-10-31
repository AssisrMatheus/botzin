import { randomUUID } from 'node:crypto';

/**
 * Environment for a headed Chrome on a virtual display: WebGPU needs a real surface, and under Wayland Chrome
 * finds no adapter, so Linux runs drop the display variables and let agent-browser start Xvfb (T-009 oracle).
 */
const browserEnvironment = () => {
  const env = { ...process.env };

  if (process.platform === 'linux' && env.BOTZIN_HEADLESS === undefined) {
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    env.XDG_SESSION_TYPE = 'x11';
    env.AGENT_BROWSER_ARGS = '--ozone-platform=x11';
  }

  return env;
};

/** Creates an isolated agent-browser session with the WebGPU preset. */
export const createBrowser = (launchArgs: string[] = []) => {
  const session = `t014-${randomUUID()}`;
  const headed =
    process.platform === 'linux' && process.env.BOTZIN_HEADLESS === undefined
      ? ['--headed']
      : [];
  /** Runs a CLI command without blocking the local server. */
  const run = async (args: string[]) => {
    const child = Bun.spawn(
      [
        'agent-browser',
        '--session',
        session,
        '--webgpu',
        ...headed,
        ...launchArgs,
        ...args
      ],
      { env: browserEnvironment(), stderr: 'pipe', stdout: 'pipe' }
    );
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text()
    ]);

    if (code !== 0) {
      throw new Error(`agent-browser ${args[0] ?? ''}: ${stderr} ${stdout}`);
    }

    return stdout;
  };
  /** Reads a JSON-serializable page expression. */
  const evaluate = async <T>(expression: string) => {
    const response = JSON.parse(await run(['eval', '--json', expression])) as {
      data?: { result?: T };
      success: boolean;
    };

    if (!response.success) {
      throw new Error('browser evaluation failed');
    }

    return response.data?.result;
  };

  return { evaluate, run };
};
