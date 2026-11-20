// spec: docs/specs/ui/storybook.md#visual-snapshots
// The snapshot runner's pure part: its command line, the stories it shoots (from the built Storybook's `index.json`),
// where each frame and baseline lives, the adapter key a baseline is filed under, and the frame-compare arguments.
// No I/O here; `cli.ts` does it.

/** What the runner was asked to do. */
export type SnapshotCommand =
  | {
      /**
       * A component whose scrim lets the world show (T-415): the reference goes under the component and this CSS
       * variable, the scrim's colour, is made transparent, so the world and the original's scrim are the reference's
       * own and the port's text and frame are what is compared.
       */
      readonly backdrop: string | undefined;
      /**
       * Draw the digits from the original's bitmap fonts (T-422, T-424, T-427): the runner checks that the built
       * Storybook holds the glyph atlas (its `assets/dev/index.json` names a `ui/atlases` manifest that lists it, copied
       * from `public/assets/` by the build) and opens the story with the `glyphs` global set to `original`, the default.
       */
      readonly glyphs: boolean;
      readonly kind: 'parity';
      readonly masks: readonly string[];
      readonly options: SnapshotOptions;
      readonly reference: string;
      readonly storyId: string;
    }
  | {
      readonly kind: 'bless' | 'compare';
      readonly options: SnapshotOptions;
    };

/** Options every command takes. */
export type SnapshotOptions = {
  /** The adapter key to file baselines under, instead of the one the browser reports. */
  readonly adapter: string | undefined;
  /** Story ids containing this text, or every story. */
  readonly only: string | undefined;
  /** Run on SwiftShader (a software adapter) instead of the real GPU. */
  readonly swiftshader: boolean;
  /** Hard limit of the whole run, in seconds. */
  readonly timeout: number;
};

/** The parts of a built Storybook's `index.json` the runner reads. */
export type StoryIndex = {
  readonly entries: Readonly<
    Record<
      string,
      {
        readonly id: string;
        readonly tags?: readonly string[];
        readonly type: string;
      }
    >
  >;
};

/** A tag that keeps a story out of the snapshot run (a story whose frame must not be stored, or is not stable). */
export const NO_SNAPSHOT_TAG = 'no-snapshot';

/** Default hard limit of a run, in seconds. */
export const DEFAULT_TIMEOUT = 600;

/**
 * Story-to-baseline comparison: a channel within 4 levels counts as equal, and 99.9% of the pixels must be equal. The
 * same build on the same adapter draws the same pixels; the slack absorbs rasteriser noise, never a changed look.
 */
export const REGRESSION_ARGS = ['--tolerance', '4', '--pass', '99.9'] as const;

/** Story-to-original comparison: frame-compare's own defaults, the owner's 95% look rule (`architecture/validation.md`). */
export const PARITY_ARGS = ['--tolerance', '24', '--pass', '95'] as const;

/** The element a story snapshot shows: the story frame's content, the component and nothing around it. */
export const FRAME_SELECTOR = '[data-story-frame]';

/** The element a parity snapshot shows: the first element inside the story frame, the component itself. */
export const SUBJECT_SELECTOR = '[data-story-frame] > *';

/** Usage text. */
export const USAGE = `Usage:
  bun src/snapshots/cli.ts [compare] [--only <text>] [--adapter <key>] [--swiftshader] [--timeout <s>]
  bun src/snapshots/cli.ts bless [--only <text>] [--adapter <key>] [--swiftshader] [--timeout <s>]
  bun src/snapshots/cli.ts parity <story-id> <reference.png> [--mask name=x,y,w,h]... [--backdrop <--css-variable>] [--original-glyphs] [--adapter <key>] [--swiftshader]

compare  screenshots every story of the built Storybook (dist/) and compares each with its baseline
bless    stores the screenshots as the baselines of this adapter (owner approval needed to re-bless)
parity   screenshots one story's component and compares it with a reference image by the 95% look rule`;

/**
 * Reads the command line.
 * @param argv the arguments after the script
 * @returns the command, or an error message
 */
export const parseArgs = (
  argv: readonly string[]
): SnapshotCommand | { readonly error: string } => {
  const positional: string[] = [];
  const masks: string[] = [];
  let adapter: string | undefined;
  let backdrop: string | undefined;
  let glyphs = false;
  let only: string | undefined;
  let swiftshader = false;
  let timeout = DEFAULT_TIMEOUT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    /** Takes the next argument as the current option's value. */
    const value = (): string | undefined => {
      index += 1;
      return argv[index];
    };
    if (arg === '--swiftshader') swiftshader = true;
    else if (arg === '--original-glyphs') glyphs = true;
    else if (arg === '--adapter') adapter = value();
    else if (arg === '--backdrop') {
      backdrop = value();
      if (backdrop === undefined || !/^--[\w-]+$/.test(backdrop)) {
        return { error: '--backdrop needs the scrim colour variable, --name' };
      }
    } else if (arg === '--only') only = value();
    else if (arg === '--mask') {
      const mask = value();
      if (mask === undefined) return { error: '--mask needs name=x,y,w,h' };
      masks.push(mask);
    } else if (arg === '--timeout') {
      timeout = Number(value());
      if (!Number.isFinite(timeout) || timeout <= 0) {
        return { error: '--timeout needs a positive number of seconds' };
      }
    } else if (arg.startsWith('--')) return { error: `unknown option ${arg}` };
    else positional.push(arg);
  }
  if (adapter !== undefined && !/^[\w.-]+$/.test(adapter)) {
    return { error: '--adapter takes letters, digits, ".", "-" and "_"' };
  }
  const options: SnapshotOptions = { adapter, only, swiftshader, timeout };
  const [kind = 'compare', ...rest] = positional;
  if (kind === 'compare' || kind === 'bless') {
    return rest.length === 0
      ? { kind, options }
      : { error: `${kind} takes no positional arguments` };
  }
  if (kind === 'parity') {
    const [storyId, reference] = rest;
    if (storyId === undefined || reference === undefined || rest.length > 2) {
      return { error: 'parity takes <story-id> <reference.png>' };
    }
    return {
      backdrop,
      glyphs,
      kind,
      masks,
      options,
      reference,
      storyId
    };
  }
  return { error: `unknown command ${kind}` };
};

/**
 * The stories a run shoots, in id order: every story entry, minus the ones tagged {@link NO_SNAPSHOT_TAG}, filtered by
 * `--only`.
 * @param index the built Storybook's index
 * @param only text the ids must contain, or undefined for all
 * @returns the story ids
 */
export const storiesToShoot = (
  index: StoryIndex,
  only: string | undefined
): readonly string[] =>
  Object.values(index.entries)
    .filter(
      (entry) =>
        entry.type === 'story' &&
        !(entry.tags ?? []).includes(NO_SNAPSHOT_TAG) &&
        (only === undefined || entry.id.includes(only))
    )
    .map((entry) => entry.id)
    .toSorted();

/**
 * The key a baseline set is filed under, from the adapter the page reported (`vendor/architecture/…`): `swiftshader`
 * for the software adapter, else the vendor and architecture (`nvidia-ampere`); `unknown` when there is none.
 * @param reported the page's adapter description
 * @returns the key
 */
export const adapterKey = (reported: string): string => {
  if (/swiftshader/i.test(reported)) return 'swiftshader';
  const [vendor = '', architecture = ''] = reported.split('/');
  const key = [vendor, architecture]
    .filter((part) => part !== '')
    .join('-')
    .toLowerCase()
    .replaceAll(/[^\w.-]+/g, '-');
  return key === '' || /^(none|no-webgpu)/.test(key) ? 'unknown' : key;
};

/** Where one run reads and writes, below the repository root. */
export type SnapshotPaths = {
  /** The baseline of one story. */
  readonly baseline: (storyId: string) => string;
  /** The baselines folder of this adapter. */
  readonly baselines: string;
  /** The diff image of one story. */
  readonly diff: (storyId: string) => string;
  /** This run's screenshot of one story. */
  readonly shot: (storyId: string) => string;
};

/**
 * The run's paths. Baselines are git-ignored scratch, per adapter, like the game's goldens (`work/`, AGENTS.md "Jobs"):
 * `work/storybook/baselines/<adapter>/<story-id>.png`; a run writes `work/storybook/latest/<adapter>/`.
 * @param root the repository root, ending in a separator
 * @param adapter the adapter key
 * @returns the paths
 */
export const snapshotPaths = (root: string, adapter: string): SnapshotPaths => {
  const baselines = `${root}work/storybook/baselines/${adapter}`;
  const latest = `${root}work/storybook/latest/${adapter}`;
  return {
    /** The baseline of one story. */
    baseline: (id) => `${baselines}/${id}.png`,
    baselines,
    /** The diff image of one story. */
    diff: (id) => `${latest}/${id}.diff.png`,
    /** This run's screenshot of one story. */
    shot: (id) => `${latest}/${id}.png`
  };
};

/**
 * The URL of one story alone in the preview frame, with the toolbar's initial globals unless some are given.
 * @param origin the static server's origin
 * @param storyId the story id
 * @param globals Storybook's `globals` URL value (`name:value;...`), or undefined
 * @returns the URL
 */
export const storyUrl = (
  origin: string,
  storyId: string,
  globals?: string
): string =>
  `${origin}/iframe.html?id=${encodeURIComponent(storyId)}&viewMode=story${globals === undefined ? '' : `&globals=${globals}`}`;

// spec: docs/specs/ui/storybook.md#original-glyphs
/** The glyph atlas's path in the `ui/atlases` bundle (`tooling/asset-pack/src/glyph_atlas.rs`). */
export const GLYPH_ATLAS_FILE = 'client/ui/atlas/glyphs.json';

/** The development pointer in the built Storybook (`asset-pack push`, copied from `public/assets/` by the build). */
export const BUILT_ASSETS_INDEX = 'assets/dev/index.json';

/**
 * The `ui/atlases` manifest a development pointer names, as a path under the built Storybook (T-427).
 * @param index the parsed `assets/dev/index.json`
 * @returns the manifest's path from the build's root, or undefined when the index names none
 */
// spec: docs/specs/ui/storybook.md#original-glyphs
export const uiAtlasesManifest = (index: unknown): string | undefined => {
  if (typeof index !== 'object' || index === null || !('bundles' in index)) {
    return undefined;
  }
  const bundles = index.bundles;
  const relative =
    typeof bundles === 'object' && bundles !== null && 'ui/atlases' in bundles
      ? bundles['ui/atlases']
      : undefined;
  if (typeof relative !== 'string') return undefined;
  const path = new URL(relative, `file:///${BUILT_ASSETS_INDEX}`).pathname;
  return path.slice(1);
};

/** The `globals` URL value that selects the original's bitmap fonts in the stories that offer them. */
export const ORIGINAL_GLYPHS_GLOBALS = 'glyphs:original';
