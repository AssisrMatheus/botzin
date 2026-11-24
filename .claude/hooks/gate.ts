// The end-of-work gates, cheapest check first, stopping at the first failure. Each checks only what this agent (the main
// agent or one subagent) edited in this session, and runs nothing when those files have not changed since the last
// pass. A failure is fed back with exit 2, so the agent fixes it instead of stopping. Heavy steps run in `botzin.slice`
// with a time limit (`lib.ts` `run`).
//
//   bun gate.ts task   TaskCompleted: the tests next to the edited files, then the edited crates' cargo tests.
//   bun gate.ts stop   Stop and SubagentStop: `bun lint` on the edited files, Rust lint, then typecheck and tests of the
//                      edited workspaces and their dependents (Turbo, cached).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  block,
  editedFiles,
  fingerprint,
  nearest,
  readEvent,
  readState,
  REPO_BUN,
  ROOT,
  run,
  tail,
  writeState
} from './lib.ts';

const mode = process.argv[2] === 'task' ? 'task' : 'stop';
const event = readEvent();
const edits = editedFiles(event);

if (edits.length === 0) process.exit(0);

const print = fingerprint(edits);

if (readState(event, `${mode}-passed`) === print) process.exit(0);
// Loop guard (hooks reference): the agent was already told about this exact state and stops again without a change.
if (
  event.stop_hook_active === true &&
  readState(event, `${mode}-failed`) === print
)
  process.exit(0);

/** A workspace (directory with a package.json) and its package name. */
const packageName = (dir: string) => {
  const file = join(ROOT, dir, 'package.json');

  return dir !== '' && existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as { name?: string }).name
    : undefined;
};

/** The crate name of a Rust file's nearest Cargo.toml. */
const crateName = (rel: string) => {
  const dir = nearest(rel, 'Cargo.toml');
  const file = join(ROOT, dir, 'Cargo.toml');

  return dir !== '' && existsSync(file)
    ? /^\s*name\s*=\s*"([^"]+)"/m.exec(readFileSync(file, 'utf8'))?.[1]
    : undefined;
};

/** Groups items by a key, dropping undefined keys. */
const groupBy = <T>(items: T[], key: (item: T) => string | undefined) => {
  const groups = new Map<string, T[]>();

  for (const item of items) {
    const name = key(item);
    if (name !== undefined)
      groups.set(name, [...(groups.get(name) ?? []), item]);
  }

  return groups;
};

/** Runs one step; on failure records the state and blocks with what to fix. */
const step = (
  title: string,
  command: string[],
  cwd: string,
  timeoutSeconds: number
) => {
  const result = run(command, {
    cwd,
    name: `${mode}-${title.replace(/\W+/g, '-')}`,
    timeoutSeconds
  });

  if (result.code === 0 && !result.timedOut) return;
  writeState(event, `${mode}-failed`, print);
  block([
    result.timedOut
      ? `${title}: TIMED OUT after ${String(result.seconds)} s. Narrow the change or find what hangs.`
      : `${title}: FAILED (exit ${String(result.code)}, ${String(result.seconds)} s, \`${command.join(' ')}\` in ./${cwd}).`,
    tail(result.output, 40),
    mode === 'task'
      ? `The task stays open (${event.task_subject ?? 'this task'}): fix it, then mark it completed again.`
      : 'Fix it before you stop; this gate runs again when you do.'
  ]);
};

const bun = process.execPath;
const rustCrates = [
  ...new Set(
    edits
      .filter((rel) => rel.endsWith('.rs'))
      .map(crateName)
      .filter((name) => name !== undefined)
  )
];

if (mode === 'task') {
  // The tests next to what changed, including DOM companions of edited source files.
  const tests = edits.flatMap((rel) =>
    /\.test\.tsx?$/.test(rel)
      ? [rel]
      : /\.tsx?$/.test(rel)
        ? ['.test.ts', '.test.tsx', '.dom.test.tsx']
            .map((suffix) => rel.replace(/\.tsx?$/, suffix))
            .filter((test) => existsSync(join(ROOT, test)))
        : []
  );

  for (const [dir, files] of groupBy(
    [...new Set(tests)],
    (rel) => nearest(rel, 'package.json') || undefined
  )) {
    const separateDom = existsSync(join(ROOT, dir, 'bunfig.dom.toml'));
    const server = files.filter(
      (rel) => !separateDom || !rel.endsWith('.dom.test.tsx')
    );
    if (server.length > 0) {
      step(
        `bun test (${dir})`,
        // `./` makes each a path: a bare argument is a name filter, and bun walks the whole tree (work/, vendor/) for it.
        [bun, 'test', ...server.map((rel) => `./${rel.slice(dir.length + 1)}`)],
        dir,
        300
      );
    }
    if (server.length < files.length) {
      step(`test:dom (${dir})`, ['pnpm', 'run', 'test:dom'], dir, 300);
    }
  }
  if (rustCrates.length > 0) {
    step(
      'cargo test',
      [
        'cargo',
        'test',
        '--quiet',
        ...rustCrates.flatMap((name) => ['-p', name])
      ],
      '',
      900
    );
  }
} else {
  // 1. `bun lint` on the edited files, one process per ESLint configuration, run from that config's directory so the
  //    nearest tsconfig.json gives the type-aware rules their types (about 0.5 s each).
  const lintable = edits.filter((rel) =>
    /\.(ts|tsx|js|mjs|cjs|astro|md|json)$/.test(rel)
  );

  for (const [dir, files] of groupBy(lintable, (rel) =>
    nearest(rel, 'eslint.config.mjs')
  )) {
    step(
      `bun lint (${dir || 'root'})`,
      [
        REPO_BUN,
        'lint',
        '--no-script',
        '--max-warnings',
        '0',
        '--no-warn-ignored',
        ...files.map((rel) => (dir === '' ? rel : rel.slice(dir.length + 1)))
      ],
      dir,
      300
    );
  }

  // 2. Rust lint (clippy through rust-gate) of the edited crates' workspaces.
  const workspaces = [
    ...new Set(
      edits
        .filter((rel) => /\.(ts|tsx|astro|rs|toml|json)$/.test(rel))
        .map((rel) => packageName(nearest(rel, 'package.json')))
        .filter((name) => name !== undefined)
    )
  ];
  const rustWorkspaces = [
    ...new Set(
      edits
        .filter((rel) => rel.endsWith('.rs'))
        .map((rel) => packageName(nearest(rel, 'package.json')))
        .filter((name) => name !== undefined)
    )
  ];
  const turbo = [
    bun,
    join(ROOT, 'node_modules', 'turbo', 'bin', 'turbo'),
    'run'
  ];
  const quiet = ['--concurrency=2', '--output-logs=errors-only'];

  if (rustWorkspaces.length > 0) {
    step(
      'rust lint',
      [
        ...turbo,
        'lint',
        ...quiet,
        ...rustWorkspaces.map((name) => `--filter=${name}`)
      ],
      '',
      900
    );
  }

  // 3. The biggest job last: typecheck and tests of the edited workspaces and everything that depends on them.
  if (workspaces.length > 0) {
    step(
      'typecheck and tests',
      [
        ...turbo,
        'typecheck',
        'test',
        ...quiet,
        ...workspaces.map((name) => `--filter=...${name}`)
      ],
      '',
      1500
    );
  }
}

writeState(event, `${mode}-passed`, print);
