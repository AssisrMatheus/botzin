// T-095 seams that a source scan and the built files can hold without a GPU (the live ones are `e2e/inspector.ts`): the
// Inspector is reachable only from the dev-only match scene, the simulation group is read-only, and a production
// build holds no Inspector code.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { builtInspectorLeaks, DIST } from '../../e2e/inspector.ts';
import { fromHex, toHex } from '../renderer/inspector-colour.ts';

/** Reads a source file beside this test. */
const source = (name: string) =>
  Bun.file(new URL(name, import.meta.url)).text();

/** Every TypeScript source under `src`, with its text. */
const sources = () => {
  const root = new URL('../', import.meta.url);
  /** Lists every file under a folder. */
  const walk = (directory: URL): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? walk(new URL(`${entry.name}/`, directory))
        : [new URL(entry.name, directory).pathname]
    );

  return walk(root)
    .filter(
      (file) => /\.(?:ts|tsx)$/u.test(file) && !/\.test\.tsx?$/u.test(file)
    )
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }));
};

describe('the dev inspector reaches the page only through the dev-only match scene', () => {
  test('only the match scene imports it, dynamically, behind the dev-only debug flag', async () => {
    // A type-only import (the debug seam names the Inspector's shape) is erased from every build.
    const importers = sources().filter(
      ({ file, text }) =>
        !file.endsWith('dev-inspector.ts') &&
        text.replaceAll(/^import type [^;]*;/gmu, '').includes('dev-inspector')
    );
    const engine = await source('../scenes/match/scene.ts');

    expect(importers.map(({ file }) => file.split('/').pop())).toEqual([
      'scene.ts'
    ]);
    expect(engine).toContain("(await import('../../debug/dev-inspector.ts'))");
    expect(engine).not.toMatch(/^import (?!type)[^;]*dev-inspector\.ts'/mu);
    expect(engine).toMatch(
      /const debugPerformance =\s+import\.meta\.env\.DEV &&/u
    );
    expect(engine).toMatch(/debugPerformance && wantInspector/u);
  });

  test('no other file imports the three.js Inspector add-on', () => {
    const importers = sources().filter(({ text }) =>
      text.includes('three/addons/inspector')
    );

    // `lever-panel.ts` is the lever registry's Inspector adapter (ADR 0019 Decision 2.4): debug-build only like
    // `dev-inspector.ts`, reached by `await import()` behind the debug gate (INV-LEVERS-002).
    expect(importers.map(({ file }) => file.split('/').pop()).sort()).toEqual([
      'dev-inspector.ts',
      'lever-panel.ts'
    ]);
  });
});

describe('INV-DATA-001: the panel reads the simulation and never writes it', () => {
  test('INV-DATA-001: the Simulation group is built from read-outs only, and a read-out ignores writes', async () => {
    const text = await source('./dev-inspector.ts');
    const group = text.slice(
      text.indexOf("group('Simulation (read-only)')"),
      text.indexOf('timer = setInterval')
    );

    expect(group).toMatch(/readout\(\s*sim,/u);
    expect(group).not.toMatch(/\b(number|flag|choice|colour)\(\s*sim,/u);

    // The read-out's setter does nothing and its inputs are locked.
    const readout = text.slice(
      text.indexOf('const readout = ('),
      text.indexOf('/** Fills the Parameters tab')
    );

    expect(readout).toMatch(/set value\(_next[^)]*\) \{\s*\/\/ Read-only/u);
    expect(readout).toContain('lock(');
  });

  test('INV-DATA-001: the panel never calls a simulation or session method', async () => {
    const text = await source('./dev-inspector.ts');

    expect(text).not.toMatch(/\b(session|driver|netSession)\b/u);
    expect(text).not.toMatch(
      /\.(step|snapshot|tick|limit|peerLeft|createSession)\(/u
    );
  });
});

describe('the production bundle holds no Inspector code', () => {
  test.skipIf(!existsSync(DIST))(
    'the built files under dist hold none of the Inspector strings',
    () => {
      const { built, leaking } = builtInspectorLeaks();

      expect(built).toBeGreaterThan(0);
      expect(leaking).toEqual([]);
    }
  );
});

describe('the colour pickers', () => {
  test('hex and channels convert both ways, and the mission fog is the nearest 8-bit grey', () => {
    expect(toHex([0.82, 0.82, 0.82])).toBe('#d1d1d1');
    expect(toHex([2, -1, 0.5])).toBe('#ff0080');
    expect(fromHex(0xff0000)).toEqual([1, 0, 0]);
    expect(fromHex('#d1d1d1')[0]).toBeCloseTo(209 / 255, 6);
  });
});
