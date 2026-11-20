// spec: docs/specs/ui/storybook.md#visual-snapshots
// The story snapshot runner. It serves the built Storybook, opens each story alone in the preview frame with
// agent-browser (real GPU, muted), screenshots the story frame and compares it with the baseline of this adapter
// through `tooling/frame-compare`; `bless` stores new baselines (owner approval for a re-bless); `parity` compares one
// story's component with a reference image (a per-component crop of the original) by the 95% look rule. Native
// Storybook visual testing is the paid Chromatic service, so this runner is the route (ADR 0038).
//
// Prints a `PASS` or `FAIL` summary line last; exits 0 on PASS, 1 on FAIL, 2 on a usage or I/O error, 124 on timeout.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createSnapshotBrowser, type SnapshotBrowser } from './browser.ts';
import {
  adapterKey,
  FRAME_SELECTOR,
  GLYPH_ATLAS_FILE,
  newestGlyphRelease,
  ORIGINAL_GLYPHS_GLOBALS,
  PARITY_ARGS,
  parseArgs,
  REGRESSION_ARGS,
  RELEASE_ROUTE,
  type SnapshotCommand,
  snapshotPaths,
  storiesToShoot,
  type StoryIndex,
  storyUrl,
  SUBJECT_SELECTOR,
  USAGE
} from './plan.ts';
import { serveStatic, type StaticServer } from './serve.ts';

/** The repository root, ending in a separator. */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** The built Storybook. */
const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

/**
 * True once the story rendered (Storybook's `sb-show-main`) or failed (`sb-show-errordisplay`), the backgrounds addon
 * painted the preview's background (it injects its style after the story renders) and the fonts loaded.
 */
const READY = [
  `(document.body.classList.contains('sb-show-main') && document.querySelector('${FRAME_SELECTOR}') !== null || document.body.classList.contains('sb-show-errordisplay'))`,
  `document.getElementById('addon-backgrounds-color') !== null`,
  `document.fonts.status === 'loaded'`
].join(' && ');

/** The result of one frame-compare call. */
type Comparison = {
  readonly line: string;
  readonly verdict: 'error' | 'fail' | 'pass';
};

/**
 * Compares two PNGs with `tooling/frame-compare`.
 * @param shot the new frame
 * @param reference the baseline or reference
 * @param args frame-compare's options
 * @returns the verdict and frame-compare's first line (or its error)
 */
const frameCompare = async (
  shot: string,
  reference: string,
  args: readonly string[]
): Promise<Comparison> => {
  const child = Bun.spawn(
    [
      'pnpm',
      '--silent',
      '--filter',
      '@botzin/frame-compare',
      'start',
      'compare',
      shot,
      reference,
      ...args
    ],
    { cwd: ROOT, stderr: 'pipe', stdout: 'pipe' }
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);
  const line =
    stdout.split('\n').find((text) => /^(PASS|FAIL)\b/.test(text)) ??
    stderr.trim().split('\n').at(-1) ??
    `frame-compare exited ${String(code)}`;
  if (code === 0) return { line, verdict: 'pass' };
  return { line, verdict: code === 1 ? 'fail' : 'error' };
};

/**
 * Opens one story and screenshots an element of it.
 * @param browser the session
 * @param origin the static server's origin
 * @param storyId the story
 * @param selector the element to shoot
 * @param path the PNG to write
 */
const shoot = async (
  browser: SnapshotBrowser,
  origin: string,
  storyId: string,
  selector: string,
  path: string,
  globals?: string
): Promise<void> => {
  await browser.open(storyUrl(origin, storyId, globals), READY);
  if (await browser.failed()) throw new Error(`${storyId}: the story threw`);
  mkdirSync(dirname(path), { recursive: true });
  await browser.screenshot(selector, path);
};

/**
 * Runs one command against a served Storybook.
 * @param command the parsed command
 * @param browser the session
 * @param server the static server
 * @returns the exit code
 */
const run = async (
  command: SnapshotCommand,
  browser: SnapshotBrowser,
  server: StaticServer
): Promise<number> => {
  const index = JSON.parse(
    readFileSync(`${DIST}index.json`, 'utf8')
  ) as StoryIndex;
  const stories =
    command.kind === 'parity'
      ? [command.storyId]
      : storiesToShoot(index, command.options.only);
  const [first] = stories;
  if (first === undefined) {
    console.log('FAIL storybook snapshots: no story matched');
    return 1;
  }
  await browser.open(storyUrl(server.origin, first), READY);
  const reported = await browser.adapter();
  const adapter = command.options.adapter ?? adapterKey(reported);
  console.log(`ADAPTER ${reported} -> ${adapter}`);
  const high = await browser.dynamicRangeHigh();
  console.log(`DYNAMIC-RANGE high=${String(high)}`);
  // T-415: a high dynamic range page gets colour-converted screenshots; none is compared on the real GPU.
  if (high && !command.options.swiftshader) {
    console.log(
      'FAIL storybook snapshots: the page reports (dynamic-range: high), so captures are colour-converted (T-415)'
    );
    return 2;
  }
  const paths = snapshotPaths(ROOT, adapter);

  if (command.kind === 'parity') {
    const shot = `${ROOT}work/storybook/parity/${adapter}/${command.storyId}.png`;
    // T-422: the original's bitmap fonts only behind the switch, from this host's converted files.
    const globals = command.glyphs ? ORIGINAL_GLYPHS_GLOBALS : undefined;
    if (command.backdrop === undefined) {
      await shoot(
        browser,
        server.origin,
        command.storyId,
        SUBJECT_SELECTOR,
        shot,
        globals
      );
    } else {
      // T-415: the reference under the component and its scrim cleared, so the port's text and frame are compared.
      await browser.open(
        storyUrl(server.origin, command.storyId, globals),
        READY
      );
      if (await browser.failed()) {
        throw new Error(`${command.storyId}: the story threw`);
      }
      const image = readFileSync(resolve(command.reference)).toString('base64');
      await browser.backdrop(
        SUBJECT_SELECTOR,
        `data:image/png;base64,${image}`,
        command.backdrop
      );
      mkdirSync(dirname(shot), { recursive: true });
      await browser.screenshot(SUBJECT_SELECTOR, shot);
    }
    const masks = command.masks.flatMap((mask) => ['--mask', mask]);
    const side = shot.replace(/\.png$/, '.side.png');
    const result = await frameCompare(shot, resolve(command.reference), [
      ...PARITY_ARGS,
      ...masks,
      '--side',
      side
    ]);
    console.log(`${command.storyId}: ${result.line}`);
    console.log(
      `${result.verdict === 'pass' ? 'PASS' : 'FAIL'} storybook parity: ${command.storyId} against ${command.reference} (${adapter}); side by side ${side}`
    );
    return result.verdict === 'pass' ? 0 : 1;
  }

  const failures: string[] = [];
  for (const id of stories) {
    try {
      await shoot(browser, server.origin, id, FRAME_SELECTOR, paths.shot(id));
    } catch (error) {
      failures.push(id);
      console.log(`${id}: ERROR ${String(error)}`);
      continue;
    }
    if (command.kind === 'bless') {
      mkdirSync(paths.baselines, { recursive: true });
      copyFileSync(paths.shot(id), paths.baseline(id));
      console.log(`${id}: blessed`);
      continue;
    }
    if (!existsSync(paths.baseline(id))) {
      failures.push(id);
      console.log(`${id}: FAIL no baseline for ${adapter} (run bless)`);
      continue;
    }
    const result = await frameCompare(paths.shot(id), paths.baseline(id), [
      ...REGRESSION_ARGS,
      '--diff',
      paths.diff(id)
    ]);
    if (result.verdict !== 'pass') failures.push(id);
    console.log(`${id}: ${result.line}`);
  }

  if (command.kind === 'bless') {
    const blessed = stories.length - failures.length;
    console.log(
      `${failures.length === 0 ? 'PASS' : 'FAIL'} storybook snapshots: blessed ${String(blessed)}/${String(stories.length)} baselines for ${adapter} in ${paths.baselines}`
    );
  } else {
    console.log(
      failures.length === 0
        ? `PASS storybook snapshots: ${String(stories.length)}/${String(stories.length)} stories match their ${adapter} baselines`
        : `FAIL storybook snapshots: ${String(failures.length)}/${String(stories.length)} stories differ or failed (${adapter}): ${failures.join(' ')}`
    );
  }
  return failures.length === 0 ? 0 : 1;
};

// spec: docs/specs/ui/storybook.md#original-glyphs
/**
 * The folder of the newest released assets version under `root` whose `ui/atlases` manifest lists the glyph atlas.
 * @param root the released assets root
 * @returns the version's folder, or an Error naming what to run
 */
const glyphRelease = (root: string): Error | string => {
  const versions = existsSync(root) ? readdirSync(root) : [];
  const version = newestGlyphRelease(versions, (candidate) => {
    const manifest = join(root, candidate, 'ui', 'atlases', 'manifest.json');
    return (
      existsSync(manifest) &&
      readFileSync(manifest, 'utf8').includes(`"${GLYPH_ATLAS_FILE}"`)
    );
  });
  return version === undefined
    ? new Error(
        `no released assets version under ${root} holds ${GLYPH_ATLAS_FILE} (run asset-pack atlas, then asset-pack bundle)`
      )
    : join(root, version);
};

/**
 * Entry point: parses the arguments, enforces the time limit, and always stops the browser and the server.
 * @returns the exit code
 */
const main = async (): Promise<number> => {
  const command = parseArgs(process.argv.slice(2));
  if ('error' in command) {
    console.error(`${command.error}\n\n${USAGE}`);
    return 2;
  }
  if (!existsSync(`${DIST}index.json`)) {
    console.error(
      'no built Storybook: run `pnpm --filter @botzin/storybook build` first'
    );
    return 2;
  }
  // spec: docs/specs/ui/storybook.md#original-glyphs
  // T-424: `--original-glyphs` serves a released assets version whose `ui/atlases` bundle holds the glyph atlas
  // (`asset-pack atlas` then `bundle`; originals, never in `dist/`), the way a production page reads it.
  const release =
    command.kind === 'parity' && command.glyphs
      ? glyphRelease(resolve(ROOT, command.assets))
      : undefined;
  if (release instanceof Error) {
    console.error(`--original-glyphs: ${release.message}`);
    return 2;
  }
  if (release !== undefined) console.log(`ASSETS ${release}`);
  const server = serveStatic(
    DIST,
    release === undefined ? [] : [{ dir: release, prefix: RELEASE_ROUTE }]
  );
  const browser = createSnapshotBrowser(command.options.swiftshader);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Stops the browser and the server; called on every exit path. */
  const cleanup = async (): Promise<void> => {
    clearTimeout(timer);
    await browser.close();
    server.stop();
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void cleanup().then(() => process.exit(130));
    });
  }
  const timedOut = new Promise<number>((done) => {
    timer = setTimeout(() => {
      console.log(
        `FAIL storybook snapshots: TIMED OUT after ${String(command.options.timeout)} s`
      );
      done(124);
    }, command.options.timeout * 1000);
  });
  try {
    return await Promise.race([run(command, browser, server), timedOut]);
  } catch (error) {
    console.log(`FAIL storybook snapshots: ${String(error)}`);
    return 2;
  } finally {
    await cleanup();
  }
};

process.exit(await main());
