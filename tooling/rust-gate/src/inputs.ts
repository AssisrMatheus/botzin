import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { runStep } from './run.ts';

/** One workspace crate: its directory (repository-relative) and the names of the crates it depends on. */
type Crate = {
  readonly dependencies: readonly string[];
  readonly directory: string;
  readonly name: string;
};

/** Narrows an unknown value to a plain object. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the workspace crates (dependencies and dev-dependencies included) from `cargo metadata --no-deps`. */
const readCrates = (root: string) => {
  const metadata = runStep(
    {
      args: ['metadata', '--format-version', '1', '--locked', '--no-deps'],
      command: 'cargo'
    },
    root,
    { capture: true }
  );

  if (!metadata.ok) {
    return { error: metadata.output, ok: false as const };
  }

  const value: unknown = JSON.parse(metadata.stdout);
  const packages =
    isRecord(value) && Array.isArray(value.packages) ? value.packages : [];
  const crates: Crate[] = [];

  for (const item of packages) {
    if (
      isRecord(item) &&
      typeof item.name === 'string' &&
      typeof item.manifest_path === 'string' &&
      Array.isArray(item.dependencies)
    ) {
      crates.push({
        dependencies: item.dependencies.flatMap((dependency: unknown) =>
          isRecord(dependency) && typeof dependency.name === 'string'
            ? [dependency.name]
            : []
        ),
        directory: relative(root, dirname(item.manifest_path)).replaceAll(
          '\\',
          '/'
        ),
        name: item.name
      });
    }
  }

  return { crates, ok: true as const };
};

/** Every workspace crate `start` reaches through path dependencies, excluding `start` itself. */
const closure = (crates: readonly Crate[], start: Crate) => {
  const byName = new Map(crates.map((crate) => [crate.name, crate]));
  const seen = new Set<string>([start.name]);
  const queue = [start];

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const name of next.dependencies) {
      const dependency = byName.get(name);

      if (dependency !== undefined && !seen.has(name)) {
        seen.add(name);
        queue.push(dependency);
      }
    }
  }

  seen.delete(start.name);

  return [...seen]
    .flatMap((name) => byName.get(name) ?? [])
    .toSorted((a, b) => a.directory.localeCompare(b.directory));
};

/** The Turbo input globs that make a task depend on a crate's sources, and not on its build output. */
const globsFor = (directory: string) => [
  `$TURBO_ROOT$/${directory}/**`,
  `!$TURBO_ROOT$/${directory}/dist/**`,
  `!$TURBO_ROOT$/${directory}/node_modules/**`,
  `!$TURBO_ROOT$/${directory}/.turbo/**`
];

/** Marks the globs this command manages, so a later run replaces them instead of appending. */
const isManaged = (glob: string, directories: ReadonlySet<string>) =>
  [...directories].some((directory) =>
    glob.replace('!', '').startsWith(`$TURBO_ROOT$/${directory}/`)
  );

/**
 * Checks (or with `fix`, writes) that every task with `inputs` in a Rust crate's `turbo.json` lists the sources of
 * each workspace crate it depends on. Turbo hashes a task's own package and its pnpm dependencies only; a Rust
 * path dependency is invisible to it, so a change in `packages/game-schema` left `@botzin/sim`'s build cached and
 * restored an old `.wasm` (T-190). Returns the crates whose `turbo.json` differs from the expectation.
 */
export const checkInputs = (root: string, fix: boolean) => {
  const read = readCrates(root);

  if (!read.ok) {
    return { error: read.error, ok: false as const };
  }

  const workspaceDirectories = new Set(
    read.crates.map((crate) => crate.directory)
  );
  const drifted: string[] = [];

  for (const crate of read.crates) {
    const file = resolve(root, crate.directory, 'turbo.json');

    if (!existsSync(file)) {
      continue;
    }

    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const tasks =
      isRecord(parsed) && isRecord(parsed.tasks) ? parsed.tasks : {};
    const wanted = closure(read.crates, crate).flatMap((dependency) =>
      globsFor(dependency.directory)
    );
    let changed = false;

    for (const task of Object.values(tasks)) {
      if (!isRecord(task) || !Array.isArray(task.inputs)) {
        continue;
      }

      const current = task.inputs.filter(
        (item: unknown): item is string => typeof item === 'string'
      );
      const kept = current.filter(
        (glob) => !isManaged(glob, workspaceDirectories)
      );
      const next = [...kept, ...wanted];

      if (JSON.stringify(next) !== JSON.stringify(current)) {
        changed = true;
        task.inputs = next;
      }
    }

    if (changed) {
      drifted.push(crate.directory);

      if (fix) {
        writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`);
      }
    }
  }

  return { drifted, ok: true as const };
};
