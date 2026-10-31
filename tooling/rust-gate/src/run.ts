import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

/**
 * rustup installs cargo in `$CARGO_HOME/bin` (default `~/.cargo/bin`) on Windows, Linux and macOS, but a shell
 * started before the install, or an install without PATH changes, does not see it. Appending that directory
 * lets every gate find cargo and the pinned cargo tools without editing anyone's shell profile.
 */
const cargoBin = join(
  process.env.CARGO_HOME ?? join(homedir(), '.cargo'),
  'bin'
);
const PATH_KEY =
  Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ??
  'PATH';
const basePath = process.env[PATH_KEY] ?? '';
const searchPath =
  existsSync(cargoBin) && !basePath.split(delimiter).includes(cargoBin)
    ? `${basePath}${delimiter}${cargoBin}`
    : basePath;

/** Largest output a captured step may produce. */
const MAX_CAPTURE_BYTES = 256 * 1024 * 1024;

/** One external command a gate runs, with any extra environment it needs. */
export type Step = {
  readonly args: readonly string[];
  readonly command: string;
  readonly env?: Readonly<Record<string, string>>;
};

/** Formats a step the way a person would type it, for logs and error blocks. */
export const describeStep = (step: Step) =>
  [
    ...Object.entries(step.env ?? {}).map(([key, value]) => `${key}=${value}`),
    step.command,
    ...step.args
  ].join(' ');

/**
 * Runs one step in `cwd`. `capture` collects stdout and stderr into one string (for the negative checks);
 * otherwise the step writes straight to the terminal's stderr so stdout stays free for results.
 */
export const runStep = (
  step: Step,
  cwd: string,
  options: {
    readonly capture: boolean;
    readonly env?: Readonly<Record<string, string>>;
  }
) => {
  const result = spawnSync(step.command, step.args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      [PATH_KEY]: searchPath,
      ...options.env,
      ...step.env
    },
    // `cargo metadata` of a workspace with an async server outgrows Node's 1 MiB default (T-085).
    maxBuffer: MAX_CAPTURE_BYTES,
    stdio: options.capture ? 'pipe' : ['ignore', 'inherit', 'inherit']
  });
  // With `stdio: 'inherit'` Node leaves stdout and stderr null at run time, whatever the declared type says.
  const output = [result.stdout, result.stderr]
    .filter((part: null | string) => part !== null)
    .join('');

  if (result.error !== undefined) {
    return {
      ok: false as const,
      output: `${output}\n${result.error.message}`,
      status: -1,
      stdout: result.stdout
    };
  }

  return {
    ok: result.status === 0,
    output,
    status: result.status ?? -1,
    stdout: result.stdout
  };
};

/** Runs steps in order and stops at the first failure, as `&&` would. */
export const runSteps = (
  steps: readonly Step[],
  cwd: string,
  options: {
    readonly capture: boolean;
    readonly env?: Readonly<Record<string, string>>;
  }
) => {
  const outputs: string[] = [];

  for (const step of steps) {
    if (!options.capture) {
      console.error(`$ ${describeStep(step)}`);
    }

    const result = runStep(step, cwd, options);

    outputs.push(result.output);

    if (!result.ok) {
      return { failed: step, ok: false as const, output: outputs.join('\n') };
    }
  }

  return { failed: undefined, ok: true as const, output: outputs.join('\n') };
};
