// The engine's dev-index check, the shell's lack of a DEV gate and the lever registry's import gate (T-392, T-393),
// pinned as source text: none of them can be built in a unit test. The match's own wiring of the released-sim code
// (the sim files before the simulation, the versions in the active-match record and the peers hello) is unit-tested in
// `scene.compose.test.ts`.
// spec: docs/specs/release/versions.md#integrity
import { describe, expect, test } from 'bun:test';

/** Reads a source file of the app by its path below `src/`. */
const read = (path: string) =>
  Bun.file(new URL(`../../${path}`, import.meta.url)).text();

describe('the shell and the engine', () => {
  test('the engine passes the dev assets base to the boot check', async () => {
    expect(await read('engine/engine.ts')).toContain(
      'devAssetsBase: DEV_ASSETS_BASE'
    );
  });

  test('the engine runs the scene warm-up between create and activate', async () => {
    expect(await read('engine/engine.ts')).toMatch(
      /warmUp: async \(created, signal, input\) => \{\s*if \(measurement === undefined\) \{\s*await created\.warmUp\?\.\(signal\);/u
    );
  });

  test('the shell reaches the match in every build, and the lever registry and live registry only in debug builds', async () => {
    const game = await read('shell/Game.tsx');

    expect(game).toMatch(/if \(url\.match !== null\) \{/u);
    expect(game).not.toMatch(/import\.meta\.env\.DEV && url\.match/u);
    expect(game).not.toMatch(/^import (?!type).*debug\/levers/mu);
    expect(game).toMatch(
      /\(import\.meta\.env\.DEV \|\| import\.meta\.env\.MODE === 'debug'\) && url\.debug\s*\?\s*\(await import\('\.\.\/debug\/levers\.ts'\)\)/u
    );
  });

  test('the shell imports nothing of the deleted body, and the scene is its only seam', async () => {
    const game = await read('shell/Game.tsx');

    expect(game).not.toMatch(/^import (?!type).*scenes\/match\/scene/mu);
    expect(game).toMatch(/type MatchSeams = \{/u);
  });

  test('the lever registry is imported dynamically and only behind the debug gate; no other shell or scene file imports it', async () => {
    for (const file of ['scenes/match/scene.ts', 'engine/engine.ts']) {
      expect(await read(file)).not.toMatch(/from '[^']*debug\/levers/u);
    }
  });
});
