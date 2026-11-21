// PostToolUse(Bash), async with rewake: runs the closing suites once a whole task or a whole section is finished, not on
// every commit (owner, 2026-11-18). After each Bash call it compares HEAD with the last HEAD it saw; when commits since
// then moved a task file into `docs/tasks/done/` and that finishes a unit of work, it runs the suites one after the
// other through `run-record` (a result already recorded for the same tree is reused), then wakes the agent with the
// summary (exit 2). A unit is finished when the task is a parent (`## Children`, or `children:` on its Agent line), a
// task with no parent, or the last child of its parent still open or blocked. While the suites run, `pre-bash.ts`
// refuses commits (lint-staged rewrites files and Vite reloads the page under the harness).
//
//   bun closing-suites.ts           the hook (stdin: the PostToolUse event)
//   bun closing-suites.ts --plan    prints what the hook would do for the commits since the last HEAD it saw, runs nothing
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { join } from 'node:path';

import {
  alive,
  BLOCK,
  closesUnit as closes,
  ROOT,
  CLOSING_RUN as RUNNING
} from './lib.ts';

/** One closing suite: where it runs, its time limit in seconds, and whether a pass means exit 0 or a caught FAIL. */
type Suite = {
  command: string[];
  cwd: string;
  expectFail?: boolean;
  name: string;
  timeout: number;
};

const GAME = join(ROOT, 'apps', 'game');

// The set from `.agents/skills/botzin-orchestrator/references/suites.md`, minus the map modes and the original-data
// cargo tests, which stay manual. The completion line (four suites) goes first: it is the whole-repository typecheck the commit hook
// no longer runs.
const SUITES: Suite[] = [
  ...['lint', 'format:check', 'typecheck', 'test'].map((script) => ({
    command: ['pnpm', script],
    cwd: ROOT,
    name: script.replace(':', '-'),
    timeout: 1800
  })),
  {
    command: ['bun', 'run', 'e2e/classic.ts'],
    cwd: GAME,
    name: 'classic',
    timeout: 600
  },
  {
    command: ['bun', 'run', 'e2e/run.ts'],
    cwd: GAME,
    name: 'e2e',
    timeout: 720
  },
  {
    command: ['bun', 'run', 'e2e/run.ts', '--mode', 'restart', '--strict'],
    cwd: GAME,
    name: 'restart',
    timeout: 720
  },
  {
    command: [
      'bun',
      'run',
      'e2e/run.ts',
      '--mode',
      'restart',
      '--plant',
      '--strict'
    ],
    cwd: GAME,
    expectFail: true,
    name: 'restart-planted',
    timeout: 720
  },
  {
    command: ['bun', 'run', 'e2e/run.ts', '--mode', 'mvp'],
    cwd: GAME,
    name: 'mvp',
    timeout: 1200
  },
  {
    command: ['bun', 'run', 'e2e/presets.ts'],
    cwd: GAME,
    name: 'presets',
    timeout: 720
  },
  {
    command: ['bun', 'run', 'e2e/waiting-camera.ts'],
    cwd: GAME,
    name: 'waiting-camera',
    timeout: 720
  }
];

const STATE = join(ROOT, 'work', '.claude-hooks');
const LAST_HEAD = join(STATE, 'closing-suites.head');

/** Runs git in the repository and returns its trimmed stdout, or '' on failure. */
const git = (args: string[]) => {
  const out = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  return out.status === 0 ? out.stdout.trim() : '';
};

/** Every task file still open or blocked, with its text. */
const pendingTasks = () =>
  ['open', 'blocked'].flatMap((state) => {
    const dir = join(ROOT, 'docs', 'tasks', state);
    return existsSync(dir)
      ? readdirSync(dir)
          .filter((name) => /^T-\d+.*\.md$/.test(name))
          .map((name) => readFileSync(join(dir, name), 'utf8'))
      : [];
  });

/** The finished units in the commits between `from` and `to`. */
const finishedUnits = (from: string, to: string) => {
  const pending = pendingTasks();
  return git([
    'diff',
    '--name-status',
    '-M',
    '--diff-filter=AR',
    from,
    to,
    '--',
    'docs/tasks/done/'
  ])
    .split('\n')
    .map((line) => line.split('\t').at(-1) ?? '')
    .filter((rel) => /\/T-\d+[^/]*\.md$/.test(rel))
    .flatMap((rel) => {
      const path = join(ROOT, rel);
      if (!existsSync(path)) return [];
      const why = closes(rel, readFileSync(path, 'utf8'), pending);
      return why === undefined ? [] : [why];
    });
};

/** Runs one suite through run-record and returns its one-line outcome and whether it passed. */
const runSuite = (suite: Suite): { line: string; pass: boolean } => {
  const recorder = join(
    ROOT,
    'target',
    'debug',
    process.platform === 'win32' ? 'run-record.exe' : 'run-record'
  );
  const args = [
    'run',
    '--suite',
    `closing-${suite.name}`,
    '--adapter',
    process.env.BOTZIN_ADAPTER ?? 'rtx3070',
    '--timeout',
    String(suite.timeout),
    '--',
    ...suite.command
  ];
  const out = existsSync(recorder)
    ? spawnSync(recorder, args, {
        cwd: suite.cwd,
        encoding: 'utf8',
        env: { ...process.env, AGENT_BROWSER_ARGS: '--mute-audio' },
        maxBuffer: 256 * 1024 * 1024
      })
    : spawnSync('pnpm', ['--filter', '@botzin/run-record', 'start', ...args], {
        cwd: suite.cwd,
        encoding: 'utf8',
        env: { ...process.env, AGENT_BROWSER_ARGS: '--mute-audio' },
        maxBuffer: 256 * 1024 * 1024
      });
  const text = `${out.stdout}\n${out.stderr}`;
  const summary =
    /^summary:\s*(.*)$/m.exec(text)?.[1] ??
    text.trim().split('\n').at(-1) ??
    '';
  const code = out.status ?? -1;
  // Exit 3 is an invalid run and 4 a lock timeout: neither a pass nor a FAIL.
  const invalid = code === 3 || code === 4 || code === 137;
  const pass =
    !invalid && (suite.expectFail === true ? code !== 0 : code === 0);
  const verdict = invalid ? 'INVALID' : pass ? 'PASS' : 'FAIL';
  return {
    line: `${verdict} ${suite.name}${suite.expectFail === true ? ' (control, must fail)' : ''}: exit ${String(code)}; ${summary}`,
    pass
  };
};

const head = git(['rev-parse', 'HEAD']);
const plan = process.argv.includes('--plan');
if (head === '') process.exit(0);
mkdirSync(STATE, { recursive: true });
if (process.argv.includes('--baseline')) {
  if (!existsSync(LAST_HEAD)) writeFileSync(LAST_HEAD, head, { flag: 'ax' });
  process.exit(0);
}
// `--plan --from <rev>` checks another range without touching the saved HEAD.
const from = plan
  ? process.argv[process.argv.indexOf('--from') + 1]
  : undefined;
const last =
  plan && process.argv.includes('--from') && from !== undefined
    ? git(['rev-parse', from])
    : existsSync(LAST_HEAD)
      ? readFileSync(LAST_HEAD, 'utf8').trim()
      : '';
if (last === head && !plan) process.exit(0);
// The first time, only remember HEAD: history before the hook existed is not re-run.
if (last === '') {
  if (plan)
    console.log('No HEAD seen yet: the next commit is the first one checked.');
  else writeFileSync(LAST_HEAD, head);
  process.exit(0);
}

const units = finishedUnits(last, head);
if (plan) {
  console.log(
    units.length === 0
      ? `No unit finished in ${last.slice(0, 7)}..${head.slice(0, 7)}.`
      : `Finished: ${units.join('; ')}\nWould run: ${SUITES.map((suite) => suite.name).join(', ')}`
  );
  process.exit(0);
}
if (units.length === 0) {
  writeFileSync(LAST_HEAD, head);
  process.exit(0);
}

if (existsSync(RUNNING)) {
  const pid = Number(readFileSync(RUNNING, 'utf8'));
  if (alive(pid)) {
    process.exit(0);
  }
}
// Multiple clients can observe the same commit before either advances LAST_HEAD.
const claims = join(STATE, 'closing-commits');
mkdirSync(claims, { recursive: true });
const claim = join(claims, head);
if (mkdirSync(claim, { recursive: true }) === undefined) process.exit(0);
writeFileSync(LAST_HEAD, head);
writeFileSync(RUNNING, String(process.pid));

const lines: string[] = [];
try {
  for (const suite of SUITES) {
    const result = runSuite(suite);
    lines.push(result.line);
    if (!result.pass) break;
  }
} finally {
  rmSync(RUNNING, { force: true });
}
const failed = lines.filter((line) => !line.startsWith('PASS'));
const moved = git(['rev-parse', 'HEAD']) !== head;
process.stderr.write(
  [
    `Closing suites at ${head.slice(0, 7)} (${units.join('; ')}): ${failed.length === 0 ? 'all PASS' : `${String(failed.length)} not passing`}. Records: work/runs/<key>/closing-<suite>.{log,result}.`,
    ...lines,
    ...(lines.length < SUITES.length
      ? [
          `Skipped after first failure: ${SUITES.slice(lines.length)
            .map((suite) => suite.name)
            .join(', ')}.`
        ]
      : []),
    ...(moved
      ? ['HEAD moved during the run: these results are for the commit above.']
      : []),
    failed.length === 0
      ? 'Report this to the user; nothing to fix.'
      : 'Attribute each FAIL to its task and fix it; an INVALID run (timeout, memory kill, lock timeout) is re-run, never a FAIL.'
  ].join('\n') + '\n'
);
process.exit(BLOCK);
