// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering check a DOM test runs (the owner's "RSC-compatible" rule, read in T-403 as server-renderable
// with no client JS). One process cannot hold Solid's server and browser builds at once, so the server side runs in a
// child `bun` with the server preload and no DOM: it renders every case of a cases module to a string. The DOM test
// then mounts the same cases on the client and compares the two markups (`markup.ts`): equal means the first paint is
// final, with nothing that moves, appears or restyles when the client takes over.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { markupDifference, normalizeMarkup } from './markup.ts';
import { render } from './render.ts';

/** A cases module's default export: case name to a function returning the tree, framed as it should render. */
type ServerCases = Readonly<Record<string, () => unknown>>;

/** What the server side produced for each case. */
type ServerRender = {
  /** DOM globals the child process found (none is the point). */
  readonly dom: readonly string[];
  readonly results: Readonly<
    Record<
      string,
      {
        readonly error?: string;
        readonly html?: string;
        readonly logs: readonly string[];
      }
    >
  >;
};

/**
 * Renders every case of a cases module on Solid's server build, in a child process with no DOM.
 * @param cases the cases module's URL (`new URL('./Button.cases.tsx', import.meta.url)`) or absolute path
 * @returns each case's markup or error, and what it logged
 */
const renderOnServer = (cases: string | URL): ServerRender => {
  const path = cases instanceof URL ? fileURLToPath(cases) : cases;
  const runner = fileURLToPath(new URL('./server-runner.ts', import.meta.url));
  const preload = fileURLToPath(
    new URL('./preload-server.ts', import.meta.url)
  );
  const child = Bun.spawnSync(
    [process.execPath, '--preload', preload, runner, path],
    {
      cwd: dirname(runner),
      stderr: 'pipe',
      stdout: 'pipe'
    }
  );
  if (child.exitCode !== 0) {
    throw new Error(
      `server render of ${path} exited ${String(child.exitCode)}:\n${child.stderr.toString()}`
    );
  }
  return JSON.parse(child.stdout.toString()) as ServerRender;
};

/**
 * Checks that every case renders on the server without a DOM, an error or a console warning, and that mounting it on
 * the client gives the same markup. Throws one error listing every problem.
 * @param cases the cases module's URL or absolute path
 * @returns the case names checked
 */
export const checkServerRendering = async (
  cases: string | URL
): Promise<readonly string[]> => {
  const server = renderOnServer(cases);
  const module = (await import(
    cases instanceof URL ? fileURLToPath(cases) : cases
  )) as {
    default: ServerCases;
  };
  const problems: string[] = [];
  if (server.dom.length > 0)
    problems.push(
      `the server process had DOM globals: ${server.dom.join(', ')}`
    );
  const names = Object.keys(module.default);
  if (names.length === 0) problems.push('the cases module has no cases');
  for (const name of names) {
    const result = server.results[name];
    const ui = module.default[name];
    if (result === undefined || ui === undefined) {
      problems.push(`${name}: not rendered on the server`);
      continue;
    }
    if (result.error !== undefined)
      problems.push(`${name}: the server render threw\n${result.error}`);
    for (const log of result.logs)
      problems.push(`${name}: the server render logged ${log}`);
    if (result.html === undefined) continue;
    const view = render(() => ui() as never);
    // Solid sets a range input's and textarea's live value as a property. Preserve them when serializing the client
    // so we compare them with the server's rendered markup.
    for (const input of view.container.querySelectorAll<HTMLInputElement>(
      'input[type="range"]'
    )) {
      input.setAttribute('value', input.value);
    }
    for (const textarea of view.container.querySelectorAll<HTMLTextAreaElement>(
      'textarea'
    )) {
      if (textarea.value !== '' && textarea.textContent === '') {
        textarea.textContent = textarea.value;
      }
    }
    const difference = markupDifference(
      normalizeMarkup(result.html),
      normalizeMarkup(view.container.innerHTML)
    );
    view.unmount();
    view.container.remove();
    if (difference !== undefined)
      problems.push(
        `${name}: the client mount differs from the server markup\n${difference}`
      );
  }
  if (problems.length > 0) throw new Error(problems.join('\n\n'));
  return names;
};
