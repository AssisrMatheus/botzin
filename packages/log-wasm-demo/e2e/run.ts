import { type Level, render } from '@botzin/log/format';
/**
 * T-040 browser oracle. Serves the demo module and a page that logs from TypeScript and from Rust + C++ in one
 * Emscripten module, then reads Chrome's console through agent-browser (INV-PLATFORM-006) and checks that the
 * lines have the same format, colours and data dump.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const dist = join(import.meta.dirname, '../dist');
const session = `t040-${randomUUID()}`;
const LEVEL_OF_TYPE = {
  debug: 'debug',
  error: 'error',
  info: 'info',
  warning: 'warn'
} as const satisfies Record<string, Level>;
/** What C++ logs (`src/demo.cpp`), as the console must show it: the secret is redacted by the Rust crate. */
const CPP_TITLES = [
  'console debug from C++',
  'console info from C++',
  'console warn from C++ roomSecret=[redacted]',
  'console error from C++'
];

/** One console message as `agent-browser console --json` reports it. */
type Message = {
  readonly args: readonly { readonly value?: unknown }[];
  readonly type: string;
};

/** Runs the browser CLI and returns its standard output. */
const browser = async (args: string[]) => {
  const child = Bun.spawn(['agent-browser', '--session', session, ...args], {
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);

  if (code !== 0)
    throw new Error(`agent-browser ${args[0] ?? ''}: ${stderr} ${stdout}`);

  return stdout;
};

/** Evaluates an expression in the page and returns its JSON result. */
const evaluate = async (expression: string) => {
  const response = JSON.parse(
    await browser(['eval', '--json', expression])
  ) as { data?: { result?: unknown } };

  return response.data?.result;
};

/** The console arguments of a message as strings. */
const argsOf = (message: Message) =>
  message.args.map((arg) => String(arg.value));

/** Splits the console's styled log lines into the segments between `@@ name` markers. */
const segments = (messages: readonly Message[]) => {
  const result = new Map<string, Message[]>();
  let current: Message[] | undefined;

  for (const message of messages) {
    const first = argsOf(message)[0] ?? '';

    if (first.startsWith('@@ ')) {
      current = [];
      result.set(first.slice(3), current);
    } else if (first.startsWith('%c')) current?.push(message);
  }

  return result;
};

/** Compares the Rust and C++ lines with what the TypeScript logger renders. */
const verify = (messages: readonly Message[]) => {
  const failures: string[] = [];
  const parts = segments(messages);
  const typescript = parts.get('typescript') ?? [];
  const debug = parts.get('wasm debug') ?? [];
  const warn = parts.get('wasm warn') ?? [];
  /** Records a failure when a segment has the wrong number of lines. */
  const expectCount = (name: string, actual: number, expected: number) => {
    if (actual !== expected)
      failures.push(
        `${name} logged ${String(actual)} lines, expected ${String(expected)}`
      );
  };

  expectCount('typescript', typescript.length, 4);
  expectCount('wasm at debug (4 Rust, 4 C++)', debug.length, 8);
  expectCount('wasm at warn (Rust and C++ warn and error)', warn.length, 4);
  // The first four wasm lines are Rust's, with the TypeScript logger's fixed timestamp: equal, styles included.
  for (const [index, expected] of typescript.entries()) {
    const actual = debug[index];

    if (
      actual === undefined ||
      JSON.stringify(argsOf(actual)) !== JSON.stringify(argsOf(expected)) ||
      actual.type !== expected.type
    )
      failures.push(
        `Rust line ${String(index)} differs from TypeScript:\n  rust ${JSON.stringify(actual && argsOf(actual))}\n  ts   ${JSON.stringify(argsOf(expected))}`
      );
  }
  // The last four are C++'s, stamped by the clock: re-render each with the TypeScript logger from its own timestamp.
  for (const [index, message] of debug.slice(4).entries()) {
    const args = argsOf(message);
    const timestamp = Date.parse(
      /%c([0-9T:.Z-]+)%c/u.exec(args[0] ?? '')?.[1] ?? ''
    );
    const level = LEVEL_OF_TYPE[message.type as keyof typeof LEVEL_OF_TYPE];
    const expected = render(
      {
        data: [],
        level,
        scope: 'demo.cpp',
        timestamp,
        title: CPP_TITLES[index] ?? ''
      },
      'css'
    );

    if (
      !Number.isFinite(timestamp) ||
      JSON.stringify(args) !==
        JSON.stringify([expected.format, ...expected.args])
    )
      failures.push(
        `C++ line ${String(index)} differs from the TypeScript rendering:\n  c++ ${JSON.stringify(args)}\n  ts  ${JSON.stringify([expected.format, ...expected.args])}`
      );
  }
  if (!warn.every((message) => ['error', 'warning'].includes(message.type)))
    failures.push('the warn filter let a debug or info line through');
  const everything = JSON.stringify(messages);

  if (everything.includes('hunter2') || everything.includes('hidden'))
    failures.push('a secret reached the console');

  return { failures, lines: typescript.length + debug.length + warn.length };
};

/** Serves the demo and runs the page in Chrome. */
const main = async () => {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dirname, 'page.ts')],
    target: 'browser'
  });
  const bundle = built.outputs[0];

  if (!built.success || bundle === undefined)
    throw new Error('browser shell did not compile');
  const server = Bun.serve({
    /** Serve only the page and the module's two generated artifacts. */
    fetch: (request) => {
      const path = new URL(request.url).pathname;

      if (path === '/page.js')
        return new Response(bundle, {
          headers: { 'content-type': 'text/javascript' }
        });
      if (path === '/log-demo.mjs')
        return new Response(Bun.file(join(dist, 'log-demo.mjs')), {
          headers: { 'content-type': 'text/javascript' }
        });
      if (path === '/log-demo.wasm')
        return new Response(Bun.file(join(dist, 'log-demo.wasm')), {
          headers: { 'content-type': 'application/wasm' }
        });

      return new Response('<script type="module" src="/page.js"></script>', {
        headers: { 'content-type': 'text/html' }
      });
    },
    hostname: '127.0.0.1',
    port: 0
  });

  try {
    await browser(['open', `http://127.0.0.1:${String(server.port)}/`]);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const state = (await evaluate('window.logDemo')) as
        undefined | { error?: string; state: string };

      if (state?.state === 'failed')
        throw new Error(`page failed: ${state.error ?? ''}`);
      if (state?.state === 'done') break;
      await Bun.sleep(100);
    }
    const response = JSON.parse(await browser(['console', '--json'])) as {
      data?: { messages?: Message[] };
    };
    const { failures, lines } = verify(response.data?.messages ?? []);

    console.log(
      failures.length === 0
        ? `PASS T-040: ${String(lines)} lines from TypeScript, Rust and C++ share format, colours and data dump in Chrome's console`
        : 'FAIL T-040: console lines differ'
    );
    for (const failure of failures) console.log(failure);
    if (failures.length > 0) process.exitCode = 1;
  } finally {
    await browser(['close']);
    await server.stop();
  }
};

try {
  await main();
} catch (error: unknown) {
  console.log(`FAIL T-040: ${String(error)}`);
  process.exitCode = 1;
}
