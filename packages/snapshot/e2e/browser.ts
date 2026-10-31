import { randomUUID } from 'node:crypto';

/** Creates an isolated agent-browser session for one peer. */
export const createBrowser = (launchArgs: string[] = []) => {
  const session = `t050-${randomUUID()}`;
  /** Runs a CLI command without blocking the local server. */
  const run = async (args: string[]) => {
    const child = Bun.spawn(
      ['agent-browser', '--session', session, ...launchArgs, ...args],
      { stderr: 'pipe', stdout: 'pipe' }
    );
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text()
    ]);
    if (code !== 0)
      throw new Error(`agent-browser ${args[0] ?? ''}: ${stderr} ${stdout}`);
    return stdout;
  };
  /** Reads a JSON-serializable page expression. */
  const evaluate = async <T>(expression: string) => {
    const response = JSON.parse(await run(['eval', '--json', expression])) as {
      data?: { result?: T };
      success: boolean;
    };
    if (!response.success) throw new Error('browser evaluation failed');
    return response.data?.result;
  };
  return { evaluate, run };
};
