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
  const stem = `${String(process.pid)}-${String(port)}`;
  const dir = join(MODULES, `.vite-e2e-${stem}`);
  let copied = false;

  /**
   * Copies the template into `dir` once, when a dev server asks for it (a preview server never does). The template is only
   * ever replaced by renames, so a copy sees a whole tree or none; a copy that loses the race with a replacement is retried.
   */
  const copy = () => {
    if (copied) return;

    copied = true;

    for (let attempt = 0; attempt < 3 && existsSync(TEMPLATE); attempt += 1) {
      try {
        cpSync(TEMPLATE, dir, { recursive: true });

        return;
      } catch {
        rmSync(dir, { force: true, recursive: true });
      }
    }
  };

  // T-281: a harness that dies before `remove` leaves no directory behind (the template is not promoted on that path).
  // T-268: and when the harness is killed outright, the next harness's start-up sweep (`sweepCaches`) removes it.
  track(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  return {
    dir,
    /** The variable that hands the cache to the server's config; reading it copies the template. */
    get env() {
      copy();

      return { BOTZIN_E2E_VITE_CACHE: dir };
    },
    /** Makes the stopped server's cache the template when it is better than the current one, and deletes the directory otherwise. */
    remove: () => {
      const optimised = metadataOf(dir);

      if (optimised !== '' && optimised !== metadataOf(TEMPLATE)) {
        // Both steps are renames: the full tree appears under the template's name at once, and the old one is
        // retired under a name the sweep knows, so no reader sees a half-written or half-deleted template.
        const old = join(MODULES, `.vite-e2e-old-${stem}`);

        try {
          if (existsSync(TEMPLATE)) renameSync(TEMPLATE, old);

          renameSync(dir, TEMPLATE);
        } catch {
          // Another server took the template first: this one is not needed.
        }

        rmSync(old, { force: true, recursive: true });
      }

      rmSync(dir, { force: true, recursive: true });
    }
  };
};
