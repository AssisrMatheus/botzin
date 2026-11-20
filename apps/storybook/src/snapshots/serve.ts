// spec: docs/specs/ui/storybook.md#visual-snapshots
// Serves the built Storybook (`dist/`) on a free loopback port, a secure origin for the browser (`http://127.0.0.1`).
import { normalize, resolve, sep } from 'node:path';

/** A folder served under a URL prefix besides the root (`--original-glyphs`, T-422). */
export type Mount = {
  /** The folder. */
  readonly dir: string;
  /** The URL prefix, starting and ending with `/`. */
  readonly prefix: string;
};

/** A running static server. */
export type StaticServer = {
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** Stops it. */
  readonly stop: () => void;
};

/**
 * Serves a folder, and other folders under their prefixes; a path outside its folder, or a missing file, is a 404.
 * @param root the folder to serve
 * @param mounts the other folders
 * @returns the server
 */
export const serveStatic = (
  root: string,
  mounts: readonly Mount[] = []
): StaticServer => {
  const server = Bun.serve({
    /** Answers one request with the file it names. */
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      const mount = mounts.find(({ prefix }) => pathname.startsWith(prefix));
      const base = resolve(mount?.dir ?? root);
      const relative = decodeURIComponent(
        mount !== undefined
          ? pathname.slice(mount.prefix.length - 1)
          : pathname === '/'
            ? '/index.html'
            : pathname
      );
      const path = normalize(resolve(base, `.${relative}`));
      if (path !== base && !path.startsWith(base + sep)) {
        return new Response('not found', { status: 404 });
      }
      const file = Bun.file(path);
      return (await file.exists())
        ? new Response(file)
        : new Response('not found', { status: 404 });
    },
    hostname: '127.0.0.1',
    port: 0
  });
  return {
    origin: `http://127.0.0.1:${String(server.port)}`,
    /** Stops the server and its open connections. */
    stop: () => {
      void server.stop(true);
    }
  };
};
