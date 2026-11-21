// The two agent token tools these hooks drive (docs/architecture/tooling.md "Agent token tools"): rtk, which compresses
// command and tool output through the repository pipeline `.rtk/pipeline.toml`, and graphify, which nudges searches and
// reads toward the code knowledge graph in `graphify-out/`. Both are optional: when one is not on PATH, is switched off
// (`BOTZIN_RTK=0`, `BOTZIN_GRAPHIFY=0`), fails or is slow, the hook carries on as if it were not installed.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { type HookEvent, ROOT } from './lib.ts';

/** How long a tool may take before its hook gives up on it, in milliseconds. */
const LIMIT = 3000;

/** The fields of a tool's hook reply that these hooks read. */
export type ToolReply = {
  hookSpecificOutput?: {
    additionalContext?: string;
    permissionDecision?: string;
    updatedInput?: Record<string, unknown>;
  };
  reason?: string;
};

/**
 * Runs `program args` with the hook event on stdin and returns its JSON reply, or undefined when the tool is missing,
 * fails, times out or has nothing to say.
 */
const ask = (
  program: string,
  args: string[],
  event: HookEvent
): ToolReply | undefined => {
  const env = { ...process.env };
  // This channel relaxes rtk's approval gate; only a delegate that sets it itself may rely on it (rtk's own hook drops it too).
  delete env.RTK_REWRITE_HOST;
  const result = spawnSync(program, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env,
    input: JSON.stringify(event),
    timeout: LIMIT
  });
  if (result.error !== undefined || result.status !== 0) return undefined;
  const text = result.stdout.trim();
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as ToolReply;
  } catch {
    return undefined;
  }
};

/** True unless the variable switches the tool off. */
const enabled = (name: string) =>
  !['0', 'false', 'no', 'off'].includes(
    (process.env[name] ?? '').toLowerCase()
  );

/** rtk's reply to a Claude Code hook event (`rtk hook claude`), which reads `.rtk/pipeline.toml`. */
export const rtkHook = (event: HookEvent) =>
  enabled('BOTZIN_RTK') ? ask('rtk', ['hook', 'claude'], event) : undefined;

/** graphify's reply to a Claude Code hook event (`graphify hook-guard <mode>`), only when the graph exists. */
export const graphifyHook = (event: HookEvent, mode: string) =>
  enabled('BOTZIN_GRAPHIFY') &&
  existsSync(join(ROOT, 'graphify-out', 'graph.json'))
    ? ask('graphify', ['hook-guard', mode], event)
    : undefined;

/** The graph directory, and the lock a rebuild holds (the same one `.husky/graphify-update.sh` takes). */
const GRAPH = join(ROOT, 'graphify-out');
const LOCK = join(GRAPH, '.update.lock');

/** True when graphify is on PATH. */
const hasGraphify = () =>
  spawnSync('graphify', ['--version'], { stdio: 'ignore', timeout: LIMIT })
    .status === 0;

/**
 * Starts a background rebuild of the code graph when it is missing or older than the last commit, checkout, merge or
 * pull (git's HEAD log), unless another rebuild holds the lock. The rebuild is detached from the hook, so it outlives
 * it, and from any job scope, so stopping a scope does not kill it.
 */
export const refreshGraph = () => {
  if (!enabled('BOTZIN_GRAPHIFY')) return;
  const graph = join(GRAPH, 'graph.json');
  const head = join(ROOT, '.git', 'logs', 'HEAD');
  const stale =
    !existsSync(graph) ||
    (existsSync(head) && statSync(head).mtimeMs > statSync(graph).mtimeMs);
  if (!stale) return;
  // A lock older than ten minutes was left by a killed rebuild.
  if (existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs > 600_000)
    rmSync(LOCK, { force: true, recursive: true });
  if (!hasGraphify()) return;
  try {
    mkdirSync(GRAPH, { recursive: true });
    mkdirSync(LOCK);
  } catch {
    return;
  }
  spawn('bun', [join(ROOT, '.claude', 'hooks', 'graphify.ts'), 'update'], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore'
  }).unref();
};

/** Rebuilds the code graph (AST only, no LLM) and releases the lock `refreshGraph` took. */
export const updateGraph = () => {
  try {
    spawnSync('graphify', ['update', '.'], {
      cwd: ROOT,
      env: { ...process.env, GRAPHIFY_BACKEND: 'none' },
      stdio: 'ignore',
      timeout: 600_000
    });
  } finally {
    rmSync(LOCK, { force: true, recursive: true });
  }
};
