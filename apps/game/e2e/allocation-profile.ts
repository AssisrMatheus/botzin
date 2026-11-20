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

/** One sample of a CDP sampling heap profile: `ordinal` is V8's sample id, so ordinal order is allocation order. */
export type ProfileSample = {
  readonly nodeId: number;
  readonly ordinal: number;
  readonly size: number;
};

/** A CDP sampling heap profile (`HeapProfiler.stopSampling`'s `profile`). */
export type SamplingProfile = {
  readonly head: ProfileNode;
  /** Absent in a hand-built profile: the sites then carry no per-frame statistics and every one counts as RECURRING. */
  readonly samples?: readonly ProfileSample[];
};

/** The harness's per-frame marker function (`allocation.ts`): its allocation, one per drawn frame, splits the samples into frames. */
export const FRAME_MARK = '__allocFrameMark';
/** The smallest sample that is a frame mark (the marker's elements store is 8 KB; its array header is 16 B). */
const MARK_MIN_SAMPLE = 4096;
/** Timeline bins per site (T-333, rule v2 part A). */
export const BINS = 10;

/** One allocation site: a leaf-side chain below the innermost port frame. */
export type Site = {
  /** Timeline: samples per tenth of the window's frames (all zero without sample data). */
  bins: number[];
  /** Bytes allocated at this site over the window, as the sampler scaled them. */
  bytes: number;
  /** The first frame below the innermost port frame (what the port called, or the port frame itself when it allocated), `file:line function`. */
  readonly callee: string;
  /** The callee's key (`file function`), as the engine list names it. */
  readonly calleeKey: string;
  /** True when this allocation is the engine's: a port call into a listed three.js entry point (decided per allocation). */
  readonly engine: boolean;
  /** The first and the last frame index with a sample (-1 without sample data). */
  firstFrame: number;
  /** The innermost port frame, `file:line function`. */
  readonly frame: string;
  /** Distinct frames that hold a sample of this site (0 without sample data). */
  frames: number;
  /** The stable key the accepted list uses: `file function => callee file function`, no line numbers. */
  readonly key: string;
  lastFrame: number;
  /** The leaf of the biggest allocation under this site, `file:line function`. */
  leaf: string;
  /** The owning module: the first directory under `src` (or the package) of the innermost port frame. */
  readonly module: string;
  /** Who made the allocation: the port's own code, three.js, or the browser and runtime. */
  readonly origin: 'browser' | 'port' | 'three';
  /** Samples of this site (0 without sample data). */
  samples: number;
  /** Sample sizes as the sampler scaled them, size to count. */
  sizes: Record<string, number>;
  /** The full stack, root first, `function (file:line)`. */
  readonly stack: readonly string[];
  /** Size of that biggest allocation, bytes. */
  top: number;
  /** The frames the window held (the marker's samples; 0 without sample data). */
  windowFrames: number;
};

/** Rule v2's class of a site (`work/t-314-gate/proposal.md` section 5 C). */
export type SiteClass = 'ONE-OFF' | 'RECURRING' | 'SINGLE';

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

/**
 * The owning module of a port path: the directory below `src` (a scene's folder for `scenes/<name>/`, so each scene's
 * sites stay apart, file-layout.md), or the package name, or `glue` for built WASM glue.
 */
export const moduleOf = (path: string) => {
  const below =
    /^(?:apps|packages)\/(?<pkg>[^/]+)\/src\/(?<dir>scenes\/[^/.]+(?=\/)|[^/]+)/.exec(
      path
    );

  if (below?.groups !== undefined) {
    const dir = below.groups.dir ?? '';

    return dir.includes('.')
      ? (below.groups.pkg ?? path)
      : `${below.groups.pkg ?? ''}/${dir}`;
  }

  const vite = /^src\/(?<dir>scenes\/[^/.]+(?=\/)|[^/]+)/.exec(path)?.groups
    ?.dir;

  if (vite !== undefined) return vite.includes('.') ? 'game' : `game/${vite}`;

  const dist = /^packages\/(?<pkg>[^/]+)\/dist\//.exec(path)?.groups?.pkg;

  return dist === undefined ? path : `${dist}/dist-glue`;
};

/** `file:line function` of one frame. */
const describeFrame = (node: ProfileNode) => {
  const { functionName, lineNumber, url } = node.callFrame;

  return `${sourcePath(url)}:${String(lineNumber + 1)} ${functionName === '' ? '(anonymous)' : functionName}`;
};

/**
 * The path part of a key, the same on every checkout and dependency build (owner, 2026-11-19, T-400): a pre-bundled
 * chunk's content hash (8 characters with an uppercase letter or a digit, so `three-mesh-bvh.js` keeps its name) is
 * dropped (`vite-deps/three.tsl-C8SLHuoe.js` -> `vite-deps/three.tsl.js`), and a package file
 * served by absolute path is cut back to `packages/<name>/...` (the checkout's directory never enters a key).
 */
export const keyPath = (path: string) =>
  path
    .replace(
      /^(vite-deps\/[^/]+?)-(?=[^.]*[A-Z0-9])[A-Za-z0-9_-]{8}\.js$/,
      '$1.js'
    )
    .replace(/^(?:.*\/)?(packages\/[^/]+\/(?:src|dist)\/)/, '$1');

/** The accepted-list key of one frame: the file and function, never the line (lines move with edits). */
const keyOf = (node: ProfileNode) => {
  const { functionName, url } = node.callFrame;

  return `${keyPath(sourcePath(url))} ${functionName === '' ? '(anonymous)' : functionName}`;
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

/** Ids of every node at or below a function named `name`. */
const nodesUnder = (head: ProfileNode, name: string) => {
  const ids = new Set<number>();
  /** Collects one subtree, flagged or not. */
  const walk = (node: ProfileNode, inside: boolean) => {
    const now = inside || node.callFrame.functionName === name;

    if (now) ids.add(node.id);

    for (const child of node.children) walk(child, now);
  };

  walk(head, false);

  return ids;
};

/** The harness's frame marks in a profile: the ordinals (ascending) and the bytes of its samples. */
export const frameMarks = (profile: SamplingProfile) => {
  const ids = nodesUnder(profile.head, FRAME_MARK);
  const ordinals: number[] = [];
  let bytes = 0;

  for (const sample of profile.samples ?? []) {
    // Only the 8 KB elements store is a mark: the 16 B array header allocated beside it is sampled too, under the same node.
    if (ids.has(sample.nodeId) && sample.size >= MARK_MIN_SAMPLE) {
      ordinals.push(sample.ordinal);
      bytes += sample.size;
    }
  }

  ordinals.sort((a, b) => a - b);

  return { bytes, ordinals };
};

/** Index of the first element of the ascending `values` that is at least `value`. */
const lowerBound = (values: readonly number[], value: number) => {
  let low = 0;
  let high = values.length;

  while (low < high) {
    const mid = (low + high) >>> 1;

    if ((values[mid] ?? 0) < value) low = mid + 1;
    else high = mid;
  }

  return low;
};

/**
 * Gives every site its samples' frames (rule v2 part B): the samples between two marker samples are one frame, so a
 * sample's frame is the number of marker samples before it. Samples of the marker itself belong to no site.
 */
const addSamples = (
  profile: SamplingProfile,
  nodeSite: ReadonlyMap<number, Site>,
  sites: ReadonlyMap<string, Site>
) => {
  if (profile.samples === undefined) return;

  const { ordinals } = frameMarks(profile);
  const windowFrames = ordinals.length;
  const frameSets = new Map<Site, Set<number>>();

  for (const site of sites.values()) site.windowFrames = windowFrames;

  for (const sample of profile.samples) {
    const site = nodeSite.get(sample.nodeId);

    if (site === undefined) continue;

    const frame = lowerBound(ordinals, sample.ordinal);
    let set = frameSets.get(site);

    if (set === undefined) {
      set = new Set();
      frameSets.set(site, set);
    }

    set.add(frame);
    site.samples += 1;
    site.sizes[String(sample.size)] =
      (site.sizes[String(sample.size)] ?? 0) + 1;
    site.firstFrame =
      site.firstFrame < 0 ? frame : Math.min(site.firstFrame, frame);
    site.lastFrame = Math.max(site.lastFrame, frame);

    const bin = Math.min(
      BINS - 1,
      Math.floor((frame * BINS) / Math.max(1, windowFrames))
    );

    site.bins[bin] = (site.bins[bin] ?? 0) + 1;
  }

  for (const [site, set] of frameSets) site.frames = set.size;
};

/**
 * Walks the profile and returns every allocating call-tree node with a port frame in its stack as one site per
 * (innermost port frame, leaf), merging nodes that reach the same pair through different stacks. `bytes` is the
 * window's total for that pair.
 */
export const portSites = (profile: SamplingProfile) => {
  const sites = new Map<string, Site>();
  const nodeSite = new Map<number, Site>();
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
            bins: Array.from({ length: BINS }, () => 0),
            bytes: node.selfSize,
            callee: describeFrame(calleeNode),
            calleeKey: keyOf(calleeNode),
            engine,
            firstFrame: -1,
            frame: describeFrame(innerNode),
            frames: 0,
            key,
            lastFrame: -1,
            leaf: describeFrame(node),
            module: moduleOf(path),
            origin:
              calleeNode === innerNode
                ? 'port'
                : originOf(calleeNode.callFrame.url),
            samples: 0,
            sizes: {},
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
            top: node.selfSize,
            windowFrames: 0
          });
        } else {
          existing.bytes += node.selfSize;

          if (node.selfSize > existing.top) {
            existing.top = node.selfSize;
            existing.leaf = describeFrame(node);
          }
        }

        const site = sites.get(siteKey);

        if (site !== undefined) nodeSite.set(node.id, site);
      }
    }

    for (const child of node.children) visit(child);

    stack.pop();
  };

  visit(profile.head);
  addSamples(profile, nodeSite, sites);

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

/** Total bytes allocated over every node of the profile (port or not), the harness's own frame marks subtracted. */
export const totalBytes = (profile: SamplingProfile) => {
  let total = 0;
  /** Adds one node and its children. */
  const walk = (node: ProfileNode) => {
    total += node.selfSize;
    node.children.forEach(walk);
  };

  walk(profile.head);

  return total - frameMarks(profile).bytes;
};

/**
 * Rule v2's class (part C): one sample is SINGLE; two or more samples all in one frame are ONE-OFF; the rest, and every
 * site of a profile with no sample data, are RECURRING. No sample-count floor.
 */
export const classOf = (site: Site): SiteClass => {
  if (site.samples === 0) return 'RECURRING';

  if (site.samples === 1) return 'SINGLE';

  return site.frames <= 1 ? 'ONE-OFF' : 'RECURRING';
};

/** Triage note for a RECURRING site (never changes the verdict): its samples all fall in one half of the window. */
export const noteOf = (site: Site) => {
  if (site.samples === 0 || site.windowFrames === 0) return '';

  const half = site.windowFrames / 2;

  if (site.lastFrame < half) return 'DECAYING';

  return site.firstFrame >= half ? 'LATE' : '';
};

/** A warm-up entry's reason must cite the recorded diagnostic run, a path under `work/`. */
export const citesRecordedRun = (entry: AcceptedSite) =>
  /(?:^|[\s(])work\/[^\s)]+/.test(entry.reason);

/** The most samples an unaccepted site may hold in one window and still pass as minimal residue (owner, 2026-11-19). */
export const MINIMAL_SAMPLES = 4;

/** The page's Solid and JavaScript UI (`src/shell/`, `src/pages/`): outside the allocation rule (owner, 2026-11-19). */
export const UI_MODULES: ReadonlySet<string> = new Set([
  'game/pages',
  'game/shell'
]);

/**
 * The packages of that UI (T-403 moved it out of `src/shell/`): the Solid components (`@botzin/ui`, ADR 0037) and
 * their DOM behaviours (`@botzin/ui-behaviours`); only the shell imports them, never the canvas. Outside the rule too.
 */
export const UI_PACKAGES: ReadonlySet<string> = new Set([
  'ui',
  'ui-behaviours'
]);

/**
 * Whether a site's module is the Solid and JavaScript UI, which the gate reports but never judges.
 * @param module the site's module (`moduleOf`)
 * @returns true for the UI
 */
export const isUiModule = (module: string) =>
  UI_MODULES.has(module) || UI_PACKAGES.has(module.split('/')[0] ?? '');

/** The gate's verdict on one site and why. */
export type Verdict = {
  readonly fail: boolean;
  /** `accepted`, `engine`, `one-off`, or what failed. */
  readonly why: string;
};

/** Rule v2's verdict on one site (parts C, D and F). */
export const verdictOf = (
  site: Site,
  accepted: readonly AcceptedSite[] = ACCEPTED_SITES
): Verdict => {
  // Owner, 2026-11-19 (T-400): the allocation rule covers the three.js canvas only; the Solid and JavaScript UI is
  // reported but never judged; its packages are part of it (T-415).
  if (isUiModule(site.module)) return { fail: false, why: 'ui' };

  const entry = acceptedFor(site, accepted);

  if (entry !== undefined && site.engine) {
    return { fail: false, why: 'engine' };
  }

  if (entry === undefined) {
    const kind = classOf(site);

    // Owner, 2026-11-19 (T-400): a single sample in one frame is an event's allocation, accepted as a kind; a minimal
    // amount of allocation is accepted, and the gate keeps failing what recurs.
    if (kind === 'SINGLE') return { fail: false, why: 'single' };

    // Owner, 2026-11-19: a minimal amount is accepted. A site with at most MINIMAL_SAMPLES samples in the window (four
    // 512 B samples in 10 s, under 2 B/frame at 1200 frames) is the sampler catching an event's allocation; the gate fails what recurs
    // more than that.
    if (site.samples > 0 && site.samples <= MINIMAL_SAMPLES)
      return { fail: false, why: 'minimal' };

    return kind === 'ONE-OFF'
      ? { fail: false, why: 'one-off' }
      : { fail: true, why: `unaccepted ${kind}` };
  }

  // A hand-built profile has no sample data: a listed site is accepted as before.
  if (site.samples === 0) return { fail: false, why: 'accepted' };

  if (entry.kind === 'warm-up') {
    if (!citesRecordedRun(entry)) {
      return {
        fail: true,
        why: 'warm-up entry cites no recorded run of 120 s or more under work/'
      };
    }

    return site.lastFrame >= site.windowFrames / 2
      ? {
          fail: true,
          why: `warm-up site has a sample in the window's second half (last frame ${String(site.lastFrame)} of ${String(site.windowFrames)})`
        }
      : { fail: false, why: 'accepted warm-up' };
  }

  if (entry.maxFrames === undefined || entry.trigger === undefined) {
    return { fail: true, why: 'accepted without maxFrames and trigger' };
  }

  return site.frames > entry.maxFrames
    ? {
        fail: true,
        why: `accepted site spans ${String(site.frames)} frames, above its maxFrames ${String(entry.maxFrames)}`
      }
    : { fail: false, why: 'accepted' };
};

/** Sites the gate fails: no accepted entry covers them and they are RECURRING, or an accepted bound is broken. */
export const unacceptedSites = (
  sites: readonly Site[],
  accepted: readonly AcceptedSite[] = ACCEPTED_SITES
) => sites.filter((site) => verdictOf(site, accepted).fail);

/** What a window must show to be a measurement of a running match (rule v2 part B). */
export type WindowState = {
  readonly startOrigin: number;
  /** The HUD status text at STOP. */
  readonly status: string;
  readonly stopOrigin: number;
  /** Console messages starting `[vite]` or `[hmr]` that report a hot update, a reload or a lost server. */
  readonly updates: readonly string[];
};

/**
 * Vite's client prints these when it applies an update or reloads (`vite/dist/client/client.mjs` r8.3.5: `hot updated:`
 * :664, `css hot updated:` :1075, `invalidate` :532, `server connection lost` :1090, and `[hmr] ... Reloading page`
 * in `importUpdatedModule`). A page reload prints no such line and starts a new document, which `performance.timeOrigin` shows.
 */
export const VITE_UPDATE_LINE =
  /^\[vite\] (?:css hot updated|hot updated|invalidate|server connection lost)|^\[hmr\] /;

/** The reasons the window is not a valid measurement; empty when it is. */
export const invalidReasons = (state: WindowState) => {
  const reasons: string[] = [];

  for (const line of state.updates) {
    if (VITE_UPDATE_LINE.test(line))
      reasons.push(`vite: ${line.slice(0, 120)}`);
  }

  if (state.startOrigin !== state.stopOrigin) {
    reasons.push(
      `page reloaded (timeOrigin ${String(state.startOrigin)} to ${String(state.stopOrigin)})`
    );
  }

  if (state.status !== 'ready') {
    reasons.push(`HUD status ${JSON.stringify(state.status)} at STOP`);
  }

  return reasons;
};

/**
 * The line printed for a spoiled window (T-334). It starts with `INVALID`, never `FAIL`, so a `^FAIL` monitor does not
 * fire on a run that is no measurement.
 */
export const invalidLine = (
  label: string,
  reasons: readonly string[],
  profile: string
) => `INVALID [${label}] ${reasons.join('; ')}; profile ${profile}`;

/**
 * The checks the run reports (T-334). A run with a spoiled window is INVALID as a whole: it reports no check, so the
 * valid window's verdict never prints as a `FAIL` line beside the `INVALID` summary.
 */
export const reportedChecks = <T>(
  checks: readonly T[],
  invalid: boolean
): T[] => (invalid ? [] : [...checks]);
