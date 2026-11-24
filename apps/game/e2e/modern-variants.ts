// T-457: settings and lever variants inside one `e2e/modern.ts` scene run, so a phase measures several levels of its
// settings in one boot. `--variants <file.json>` names a list of `{ name, settings?, levers? }`; for each, the harness
// resets every lever, sets every setting to `classic`, applies the variant's settings and levers, takes one frame per
// pose (`<pose>.<name>.png`) and a perf snapshot (`perf.<name>.json`), and writes `variants.json`: the GPU frame time
// and the per-pass GPU times of each variant, so on-minus-off is one subtraction.
// spec: docs/specs/game/scenes/validation.md#the-harness
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser } from './browser.ts';

/** One variant: a name (file-safe), the settings over all-classic, the levers over their defaults. */
export type Variant = Readonly<{
  levers?: Readonly<Record<string, unknown>>;
  name: string;
  settings?: Readonly<Record<string, unknown>>;
}>;

/** What `variants.json` records of one variant. */
export type VariantRecord = Readonly<{
  frames: readonly string[];
  gpuFrameMs: null | number;
  name: string;
  passes: Readonly<Record<string, number>>;
  report: unknown;
}>;

/** Reads and checks a variants file: a non-empty list of named variants with file-safe, distinct names. */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const parseVariants = (text: string): Error | Variant[] => {
  const parsed: unknown = JSON.parse(text);

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return new Error('--variants: the file must hold a non-empty JSON array');
  }

  const names = new Set<string>();

  for (const entry of parsed as unknown[]) {
    const name = (entry as { name?: unknown }).name;

    if (
      typeof name !== 'string' ||
      !/^[\w-]+$/u.test(name) ||
      names.has(name)
    ) {
      return new Error(
        `--variants: bad or repeated name ${JSON.stringify(name)}`
      );
    }

    names.add(name);
  }

  return parsed as Variant[];
};

/** The per-pass GPU means of a perf snapshot, by pass name. */
export const passTimes = (perf: Record<string, unknown>) => {
  const passes =
    (
      perf.gpu as
        undefined | { passes?: { gpuMs?: { mean?: number }; name?: string }[] }
    )?.passes ?? [];

  return Object.fromEntries(
    passes
      .filter((pass) => typeof pass.name === 'string')
      .map((pass) => [pass.name, pass.gpuMs?.mean ?? 0])
  ) as Record<string, number>;
};

/** The hooks a variant run needs from the harness. */
export type VariantHooks = Readonly<{
  /** Draws `count` frames (the perf probe counts them). */
  draw: (count: number, timeout?: number) => Promise<void>;
  /** Takes the frame into `path`. */
  shoot: (path: string) => Promise<unknown>;
}>;

/** Runs every variant over the open scene; returns the records (also written to `variants.json`). */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const runVariants = async (
  browser: Browser,
  options: Readonly<{
    dir: string;
    file: string;
    hooks: VariantHooks;
    perfFrames: number;
    poses: readonly string[];
    seam: string;
    settleFrames: number;
  }>
) => {
  const variants = parseVariants(readFileSync(options.file, 'utf8'));

  if (variants instanceof Error) throw variants;

  const records: VariantRecord[] = [];

  for (const variant of variants) {
    await browser.evaluate('window.botzin.levers.reset()');

    const report = await browser.evaluate<unknown>(
      `(() => { window.botzin.graphics.applyToAll('classic'); return window.botzin.graphics.setMany(${JSON.stringify(variant.settings ?? {})}); })()`
    );

    if (typeof report === 'object' && report !== null && 'error' in report) {
      throw new Error(
        `variant ${variant.name}: settings refused: ${JSON.stringify(report)}`
      );
    }

    if (variant.levers !== undefined) {
      const set = await browser.evaluate<unknown>(
        `window.botzin.levers.setMany(${JSON.stringify(variant.levers)})`
      );

      if (typeof set === 'object' && set !== null && 'error' in set) {
        throw new Error(
          `variant ${variant.name}: levers refused: ${JSON.stringify(set)}`
        );
      }
    }

    const frames: string[] = [];

    for (const pose of options.poses) {
      await browser.evaluate(
        `window.botzin.${options.seam}.setPose(${JSON.stringify(pose)})`
      );
      await options.hooks.draw(options.settleFrames);

      const path = join(options.dir, `${pose}.${variant.name}.png`);

      await options.hooks.shoot(path);
      frames.push(path);
    }

    await options.hooks.draw(options.perfFrames, 180_000);

    const perf =
      (await browser.evaluate<Record<string, unknown>>(
        `JSON.parse(JSON.stringify(window.botzin.perf.snapshot(${String(options.perfFrames)})))`
      )) ?? {};

    writeFileSync(
      join(options.dir, `perf.${variant.name}.json`),
      `${JSON.stringify(perf, undefined, 1)}\n`
    );
    records.push({
      frames,
      gpuFrameMs:
        (perf.gpu as undefined | { frameMs?: { mean?: number } })?.frameMs
          ?.mean ?? null,
      name: variant.name,
      passes: passTimes(perf),
      report
    });
  }

  writeFileSync(
    join(options.dir, 'variants.json'),
    `${JSON.stringify(records, undefined, 1)}\n`
  );

  return records;
};
