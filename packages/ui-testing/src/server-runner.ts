// spec: docs/specs/ui/testing.md#server-rendering
// The child process of `checkServerRendering`, started with the server preload: imports a cases module (its default
// export maps a case name to a function returning the tree), renders each case with Solid's `renderToString` and
// prints one JSON object: per case, the markup or the error, and every console warning or error the render logged.
// It runs with no DOM on the globals, so any browser access while rendering fails the case.
import { renderToString } from '@solidjs/web';

/** What one case produced. */
type CaseResult = {
  readonly error?: string;
  readonly html?: string;
  readonly logs: readonly string[];
};

const [casesPath] = process.argv.slice(2);
if (casesPath === undefined)
  throw new Error('usage: server-runner <cases module>');

const logs: string[] = [];
for (const level of ['error', 'warn'] as const) {
  /**
   * Records one warning or error of the render instead of printing it.
   * @param args what was logged
   */
  console[level] = (...args: unknown[]) => {
    logs.push(`${level}: ${args.map(String).join(' ')}`);
  };
}

const cases = (
  (await import(casesPath)) as { default: Record<string, () => unknown> }
).default;
const results: Record<string, CaseResult> = {};
const dom = ['window', 'document', 'HTMLElement'].filter(
  (name) => name in globalThis
);
for (const [name, ui] of Object.entries(cases)) {
  logs.length = 0;
  try {
    const html = renderToString(() => ui() as never);
    results[name] = { html, logs: [...logs] };
  } catch (error) {
    results[name] = {
      error:
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      logs: [...logs]
    };
  }
}
process.stdout.write(JSON.stringify({ dom, results }));
