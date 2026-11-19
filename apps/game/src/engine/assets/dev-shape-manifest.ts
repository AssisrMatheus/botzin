// The dev server's shape manifest: every converted `.glb` under its public `/__dev/` route with the sha256 of its bytes,
// which the engine's GPU content cache keys shapes by (T-401). Node-only: `astro.config.mjs` imports it for the dev
// server, and no browser code does.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';

/** A dev shape bundle manifest: the shape of `parseBundleManifest`'s input. */
export type DevShapeManifest = {
  readonly bundle: 'dev/shapes';
  readonly dependencies: readonly string[];
  readonly files: Readonly<
    Record<string, { bytes: number; kind: 'gltf'; sha256: string }>
  >;
  readonly roles: { readonly shapes: readonly string[] };
};

/** The disk roots the dev server serves shapes from, with the dev server's own precedence (earlier roots win a route). */
export type DevShapeRoots = {
  /** The bot model, served at `/__dev/bot01.ktx2.glb`. */
  readonly bot: string;
  /** The converted shapes root, served under `/__dev/`. */
  readonly converted: string;
  /** The particle shapes, served under `/__dev/particles/`. */
  readonly particles: string;
  /** The scene shapes, served under `/__dev/` and searched before `converted`. */
  readonly scene: string;
  /** The weapon shapes, served under `/__dev/weapons/`. */
  readonly weapons: string;
  /** The wind-arrow model, served at `/__dev/windarrow.glb`. */
  readonly windArrow: string;
};

/**
 * Builds the manifest function. A file's hash is recomputed only when its size or modification time changed, so a
 * served manifest costs a `stat` per file, and a rewritten file gets a new hash (rule 2).
 */
// spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
export const createDevShapeManifest = (roots: DevShapeRoots) => {
  const hashes = new Map<
    string,
    { mtime: number; sha256: string; size: number }
  >();

  return (): DevShapeManifest => {
    const routes = new Map<string, string>();
    /** Walks one shape directory, keeping the first disk path a route names. */
    const walk = (root: string, prefix: string, relative = '') => {
      const dir = relative === '' ? root : `${root}/${relative}`;

      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = relative === '' ? entry.name : `${relative}/${entry.name}`;

        if (entry.isDirectory()) walk(root, prefix, path);
        else if (entry.isFile() && path.endsWith('.glb')) {
          const route = `/__dev/${prefix}${path}`;

          if (!routes.has(route)) routes.set(route, `${root}/${path}`);
        }
      }
    };

    walk(roots.scene, '');
    walk(roots.converted, '');
    walk(roots.weapons, 'weapons/');
    walk(roots.particles, 'particles/');
    if (existsSync(roots.bot)) routes.set('/__dev/bot01.ktx2.glb', roots.bot);
    if (existsSync(roots.windArrow))
      routes.set('/__dev/windarrow.glb', roots.windArrow);

    const files: Record<
      string,
      { bytes: number; kind: 'gltf'; sha256: string }
    > = {};

    for (const [route, path] of routes) {
      const stat = statSync(path);
      let record = hashes.get(path);

      if (record?.mtime !== stat.mtimeMs || record.size !== stat.size) {
        record = {
          mtime: stat.mtimeMs,
          sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
          size: stat.size
        };
        hashes.set(path, record);
      }
      files[route] = {
        bytes: record.size,
        kind: 'gltf',
        sha256: record.sha256
      };
    }

    return {
      bundle: 'dev/shapes',
      dependencies: [],
      files,
      roles: { shapes: Object.keys(files) }
    };
  };
};
