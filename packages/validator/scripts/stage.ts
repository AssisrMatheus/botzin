/**
 * Stages documents for the validator's tests the way the Durable Object reads them (`sim-derive stage`: the content
 * pack as its image, every interior with its hull polygons baked; T-530) into `work/t-135/staged`: the synthetic
 * fixture's documents, and every released map's under `work/sim/dev/<map>/` when that directory holds them (it is
 * git-ignored; without it only the synthetic documents are staged). Runs on every platform: `node:` APIs and `pnpm`
 * only, no shell.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const out = join(root, 'work', 't-135', 'staged');
const released = join(root, 'work', 'sim', 'dev');
const sources = [join(root, 'work', 't-135', 'synthetic', 'docs')];

if (existsSync(released))
  for (const map of readdirSync(released))
    if (existsSync(join(released, map, 'manifest.json')))
      sources.push(join(released, map));
for (const docs of sources) {
  const run = spawnSync(
    'pnpm',
    [
      '--filter',
      '@botzin/sim-derive',
      'start',
      'stage',
      '--docs',
      docs,
      '--out',
      out
    ],
    { cwd: root, shell: process.platform === 'win32', stdio: 'inherit' }
  );

  if (run.status !== 0) process.exit(run.status ?? 1);
}
console.log(`staged ${String(sources.length)} document sets in ${out}`);
