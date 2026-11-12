// T-252: a Vite dependency cache of its own for each e2e dev server (`astro.e2e.config.mjs` reads `BOTZIN_E2E_VITE_CACHE`), so
// parallel runs on one checkout cannot re-optimise each other's dependencies and reload each other's pages.
// A cold cache makes the first page load discover dependencies late and reload the page (`work/t-252/restart-1.log`,
// `classic9-1.log`: a reload at the first start), and the app's own `node_modules/.vite` is no seed (the e2e config drops the dev
// toolbar, which changes Vite's config hash, so Vite throws that cache away). So the first server to stop leaves its optimised
// cache as `.vite-e2e` (the template), and every later server starts as a copy of it.
import { cpSync, existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { track } from './harness-lifecycle.ts';

const MODULES = fileURLToPath(new URL('../node_modules/', import.meta.url));
const TEMPLATE = join(MODULES, '.vite-e2e');
const METADATA = join('deps', '_metadata.json');

/** The cache's optimiser metadata, or an empty string when there is none. */
const metadataOf = (dir: string) => {
  try {
    return readFileSync(join(dir, METADATA), 'utf8');
  } catch {
    return '';
  }
};

/**
 * The cache directory of the dev server on `port`, with the environment variable that hands it to the server's config.
 * Directories sit beside `.vite` in `node_modules` (git ignores them): the cached metadata names sources by paths relative to
 * the cache directory, so a copy only stays valid at the same depth.
 * @param port the server's port, unique among the servers running at once
 * @returns the directory, the variable, and `remove`, which retires the directory when the server has stopped
 */
export const devCache = (port: number | undefined) => {
  const dir = join(MODULES, `.vite-e2e-${String(process.pid)}-${String(port)}`);

  if (existsSync(TEMPLATE)) {
    cpSync(TEMPLATE, dir, { recursive: true });
  }

  // T-281: a harness that dies before `remove` leaves no directory behind (the template is not promoted on that path).
  track(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  return {
    dir,
    env: { BOTZIN_E2E_VITE_CACHE: dir },
    /** Makes the stopped server's cache the template when it is better than the current one, and deletes the directory otherwise. */
    remove: () => {
      const optimised = metadataOf(dir);

      if (optimised !== '' && optimised !== metadataOf(TEMPLATE)) {
        try {
          rmSync(TEMPLATE, { force: true, recursive: true });
          renameSync(dir, TEMPLATE);
        } catch {
          // Another server took the template first: this one is not needed.
        }
      }

      rmSync(dir, { force: true, recursive: true });
    }
  };
};
