/**
 * Writes the MatchValidator's test fixtures into `work/t-528/signed` (`sim-derive fixtures --synthetic --signed`: the
 * derived synthetic documents, a signed ranked replay played to the verdict by `.wasm` peers, and the T-135 tamper
 * set) and stages the documents (`sim-derive stage`) into `work/t-528/signed/validation`, unless they were already written for the current `packages/sim/dist/botzin_sim.wasm`. Runs on every platform:
 * `node:` APIs and `pnpm` only, no shell.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const out = join(root, 'work', 't-528', 'signed');
const stamp = join(out, 'sim.sha256');
const sim = createHash('sha256')
  .update(
    readFileSync(join(root, 'packages', 'sim', 'dist', 'botzin_sim.wasm'))
  )
  .digest('hex');

if (
  existsSync(join(out, 'signed.json')) &&
  existsSync(stamp) &&
  readFileSync(stamp, 'utf8') === sim
) {
  console.log(`fixtures: up to date for sim ${sim.slice(0, 12)}`);
} else {
  const run = spawnSync(
    'pnpm',
    [
      '--filter',
      '@botzin/sim-derive',
      'start',
      'fixtures',
      '--synthetic',
      '--sim-wasm',
      '../../packages/sim/dist/botzin_sim.wasm',
      '--signed',
      '4000',
      '--out',
      '../../work/t-528/signed'
    ],
    { cwd: root, shell: process.platform === 'win32', stdio: 'inherit' }
  );
  if (run.status !== 0) process.exit(run.status ?? 1);
  // The documents in the layout the MatchValidator fetches from its static assets.
  const stage = spawnSync(
    'pnpm',
    [
      '--filter',
      '@botzin/sim-derive',
      'start',
      'stage',
      '--docs',
      '../../work/t-528/signed/docs',
      '--out',
      '../../work/t-528/signed/validation'
    ],
    { cwd: root, shell: process.platform === 'win32', stdio: 'inherit' }
  );
  if (stage.status !== 0) process.exit(stage.status ?? 1);
  writeFileSync(stamp, sim);
}
