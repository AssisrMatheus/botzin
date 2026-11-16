// T-214: the per-site part of the allocation check. A V8 sampling heap profile (CDP `HeapProfiler.startSampling`,
// samplingInterval 512 B, objects freed by minor and major collections included, so short-lived allocation shows) is
// read as a call tree; every node that allocated is a site, and a site belongs to the port when its stack holds a frame
// of the port's own code (`apps/*/src`, `packages/*/src`, WASM glue under `packages/*/dist`). Pure functions here;
// the CDP session and the run are in `allocation.ts`.
import {
  ACCEPTED_SITES,
  type AcceptedSite,
  ENGINE_ENTRYPOINTS
} from './allocation-sites.ts';

/** One call-tree node of a CDP sampling heap profile. */
export type ProfileNode = {
  readonly callFrame: {
    readonly columnNumber: number;
    readonly functionName: string;
    readonly lineNumber: number;
    readonly url: string;
  };
  readonly children: readonly ProfileNode[];
  readonly id: number;
  readonly selfSize: number;
};

/** A CDP sampling heap profile (`HeapProfiler.stopSampling`'s `profile`). */
export type SamplingProfile = {
  readonly head: ProfileNode;
};

/** One allocation site: a leaf-side chain below the innermost port frame. */
export type Site = {
  /** Bytes allocated at this site over the window, as the sampler scaled them. */
  bytes: number;
  /** The first frame below the innermost port frame (what the port called, or the port frame itself when it allocated), `file:line function`. */
  readonly callee: string;
  /** The callee's key (`file function`), as the engine list names it. */
  readonly calleeKey: string;
  /** True when this allocation is the engine's: a port call into a listed three.js entry point (decided per allocation). */
  readonly engine: boolean;
  /** The innermost port frame, `file:line function`. */
  readonly frame: string;
  /** The stable key the accepted list uses: `file function => callee file function`, no line numbers. */
  readonly key: string;
  /** The leaf of the biggest allocation under this site, `file:line function`. */
  leaf: string;
  /** The owning module: the first directory under `src` (or the package) of the innermost port frame. */
  readonly module: string;
  /** Who made the allocation: the port's own code, three.js, or the browser and runtime. */
  readonly origin: 'browser' | 'port' | 'three';
  /** The full stack, root first, `function (file:line)`. */
  readonly stack: readonly string[];
  /** Size of that biggest allocation, bytes. */
  top: number;
};

/** A frame's source as a path from the repository root, or the raw URL when it has none. */
export const sourcePath = (url: string) => {
  let path = url;

  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    /* not an absolute URL: keep it */
  }

  const fs = /\/@fs(?<abs>\/.*)$/.exec(path)?.groups?.abs;

  if (fs !== undefined) path = fs;

  const root = /\/botzin\/(?<rest>(?:apps|packages|tooling)\/.*)$/.exec(path)
    ?.groups?.rest;

  if (root !== undefined) return root;

  // A pre-bundled dependency: the dev server's cache directory name changes per run, the file does not.
  const dep = /node_modules\/\.vite[^/]*\/deps\/(?<file>[^/]+)$/.exec(path)
    ?.groups?.file;

  if (dep !== undefined) return `vite-deps/${dep}`;

  return path === '' ? '(native)' : path.replace(/^\//, '');
};

/** True when `path` is the port's own code (not a dependency): `apps/*\/src`, `packages/*\/src`, `packages/*\/dist` glue. */
export const isPortPath = (path: string) =>
  !path.includes('node_modules') &&
  (/^(?:apps|packages)\/[^/]+\/(?:src|dist)\//.test(path) ||
    /^(?:src|@fs)\//.test(path) ||
    path.startsWith('src/'));

/** The owning module of a port path: the directory below `src`, or the package name, or `glue` for built WASM glue. */
export const moduleOf = (path: string) => {
  const below = /^(?:apps|packages)\/(?<pkg>[^/]+)\/src\/(?<dir>[^/]+)/.exec(
    path
  );

  if (below?.groups !== undefined) {
    const dir = below.groups.dir ?? '';

    return dir.includes('.')
      ? (below.groups.pkg ?? path)
      : `${below.groups.pkg ?? ''}/${dir}`;
  }

  const vite = /^src\/(?<dir>[^/]+)/.exec(path)?.groups?.dir;

  if (vite !== undefined) return vite.includes('.') ? 'game' : `game/${vite}`;

  const dist = /^packages\/(?<pkg>[^/]+)\/dist\//.exec(path)?.groups?.pkg;

  return dist === undefined ? path : `${dist}/dist-glue`;
};

/** `file:line function` of one frame. */
const describeFrame = (node: ProfileNode) => {
  const { functionName, lineNumber, url } = node.callFrame;

  return `${sourcePath(url)}:${String(lineNumber + 1)} ${functionName === '' ? '(anonymous)' : functionName}`;
};

/** The accepted-list key of one frame: the file and function, never the line (lines move with edits). */
const keyOf = (node: ProfileNode) => {
  const { functionName, url } = node.callFrame;

  return `${sourcePath(url)} ${functionName === '' ? '(anonymous)' : functionName}`;
};

/** Origin of a leaf outside the port: three.js frames in `node_modules/three`, else the browser or runtime. */
const originOf = (url: string): Site['origin'] =>
  /\/three(?:[/_.]|$)/.test(url) ? 'three' : 'browser';

/** Whether `node` or anything below it in the call tree is a function named `name` (memoised per name). */
const reaches = (
  node: ProfileNode,
  name: string,
  memo: WeakMap<ProfileNode, boolean>
): boolean => {
  const known = memo.get(node);

  if (known !== undefined) return known;

  const found =
    node.callFrame.functionName === name ||
    node.children.some((child) => reaches(child, name, memo));

  memo.set(node, found);

  return found;
};

/** Per-name memo tables of `reaches`. */
const memos = new Map<string, WeakMap<ProfileNode, boolean>>();

/**
 * True when a call into `callee` is a listed engine entry point: its key is in `ENGINE_ENTRYPOINTS` and, where the entry
 * names a `requiresBelow` function, the callee's call tree reaches it. Decided on the call tree, per allocation, so an
 * entry that allocates itself before its later call reaches the engine path stays the engine's whatever the walk order.
 */
const isEngineCall = (callee: ProfileNode) => {
  const key = keyOf(callee);

  return ENGINE_ENTRYPOINTS.some((entry) => {
    if (entry.key !== key) return false;

    if (entry.requiresBelow === undefined) return true;

    let memo = memos.get(entry.requiresBelow);

    if (memo === undefined) {
      memo = new WeakMap();
      memos.set(entry.requiresBelow, memo);
    }

    return reaches(callee, entry.requiresBelow, memo);
  });
};

/**
 * Walks the profile and returns every allocating call-tree node with a port frame in its stack as one site per
 * (innermost port frame, leaf), merging nodes that reach the same pair through different stacks. `bytes` is the
 * window's total for that pair.
 */
export const portSites = (profile: SamplingProfile) => {
  const sites = new Map<string, Site>();
  const stack: ProfileNode[] = [];

  /** Depth-first walk of the call tree. */
  const visit = (node: ProfileNode) => {
    stack.push(node);

    if (node.selfSize > 0) {
      let inner = -1;

      for (let i = stack.length - 1; i >= 0; i -= 1) {
        const frame = stack[i];

        if (
          frame !== undefined &&
          isPortPath(sourcePath(frame.callFrame.url))
        ) {
          inner = i;
          break;
        }
      }

      if (inner >= 0) {
        const innerNode = stack.at(inner);

        if (innerNode === undefined) return;

        const calleeNode = stack[inner + 1] ?? innerNode;
        const path = sourcePath(innerNode.callFrame.url);
        const key = [keyOf(innerNode), keyOf(calleeNode)].join(' => ');
        const engine =
          calleeNode !== innerNode &&
          originOf(calleeNode.callFrame.url) === 'three' &&
          isEngineCall(calleeNode);
        // Engine and port allocations of one pair stay apart: a site is port only from its port allocations.
        const siteKey = engine ? [key, 'engine'].join(' #') : key;
        const existing = sites.get(siteKey);

        if (existing === undefined) {
          sites.set(siteKey, {
            bytes: node.selfSize,
            callee: describeFrame(calleeNode),
            calleeKey: keyOf(calleeNode),
            engine,
            frame: describeFrame(innerNode),
            key,
            leaf: describeFrame(node),
            module: moduleOf(path),
            origin:
              calleeNode === innerNode
                ? 'port'
                : originOf(calleeNode.callFrame.url),
            stack: stack.map((item) =>
              [
                item.callFrame.functionName === ''
                  ? '(anonymous)'
                  : item.callFrame.functionName,
                ' (',
                sourcePath(item.callFrame.url),
                ':',
                String(item.callFrame.lineNumber + 1),
                ')'
              ].join('')
            ),
            top: node.selfSize
          });
        } else {
          existing.bytes += node.selfSize;

          if (node.selfSize > existing.top) {
            existing.top = node.selfSize;
            existing.leaf = describeFrame(node);
          }
        }
      }
    }

    for (const child of node.children) visit(child);

    stack.pop();
  };

  visit(profile.head);

  return [...sites.values()].sort((a, b) => b.bytes - a.bytes);
};

/**
 * The accepted entry that covers `site`, if any: a listed site, or a call of the port into a listed engine entry point
 * (the renderer's own work, attributed with a cited three.js line; it does not count against the port).
 */
export const acceptedFor = (
  site: Site,
  accepted: readonly AcceptedSite[] = ACCEPTED_SITES
) =>
  accepted.find((entry) => entry.key === site.key) ??
  (site.engine
    ? ENGINE_ENTRYPOINTS.find((entry) => entry.key === site.calleeKey)
    : undefined);

/** Total bytes allocated over every node of the profile (port or not). */
export const totalBytes = (profile: SamplingProfile) => {
  let total = 0;
  /** Adds one node and its children. */
  const walk = (node: ProfileNode) => {
    total += node.selfSize;
    node.children.forEach(walk);
  };

  walk(profile.head);

  return total;
};

/** Sites with a port frame that no accepted entry covers: the gate's failures. */
export const unacceptedSites = (
  sites: readonly Site[],
  accepted: readonly AcceptedSite[] = ACCEPTED_SITES
) => sites.filter((site) => acceptedFor(site, accepted) === undefined);
