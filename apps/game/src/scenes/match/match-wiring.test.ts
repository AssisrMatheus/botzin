// The match body's calls into the released-sim code (T-392), pinned as source text because the body
// (`renderer/match-engine.ts`) cannot be built in a unit test; until T-393 moves them into modules, deleting or
// swapping any of these fails here. The same for the engine's dev-index check and the shell's lack of a DEV gate.
// spec: docs/specs/release/versions.md#integrity
import { describe, expect, test } from 'bun:test';

/** Reads a source file of the app by its path below `src/`. */
const read = (path: string) =>
  Bun.file(new URL(`../../${path}`, import.meta.url)).text();

describe('the match body hands the match its own versions', () => {
  test('loads the files of the sim version the params name, before it instantiates the simulation', async () => {
    const body = await read('renderer/match-engine.ts');
    const files = body.indexOf('loadSimFiles(map, data.params.versions.sim)');
    const wasm = body.indexOf('loadSimWasm(simBytes)');

    expect(files).toBeGreaterThan(0);
    expect(wasm).toBeGreaterThan(files);
  });

  test('the active-match record and the peers hello carry the params versions, each field as it is', async () => {
    const body = await read('renderer/match-engine.ts');

    expect(body).toMatch(
      /storage: localStorage,\s*[^\n]*\n\s*versions: data\.params\.versions\s*\}\)/u
    );
    expect(body).toMatch(
      /secret: room\.secret,\s*versions: data\.params\.versions\s*\}\)/u
    );
    expect(body).not.toContain('sim: DEV');
  });
});

describe('the shell and the engine', () => {
  test('the engine passes the dev assets base to the boot check', async () => {
    expect(await read('engine/engine.ts')).toContain(
      'devAssetsBase: DEV_ASSETS_BASE'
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

  test('the dev camera and dev pose strings and conversions are behind the debug gate, and nothing else of the body names them', async () => {
    const body = await read('renderer/match-engine.ts');

    expect(body).toContain(
      "const DEV_CAMERA_MARKER = DEBUG_BUILD ? CAMERA_MARKER : '';"
    );
    expect(body).toContain(
      "const DEV_POSE_MARKER = DEBUG_BUILD ? POSE_MARKER : '';"
    );
    expect(body).toMatch(
      /const sceneToTorque = DEBUG_BUILD\s*\? toTorque\s*:/u
    );
    expect(body).toMatch(
      /const torqueMatrix = DEBUG_BUILD\s*\? toTorqueMatrix\s*:/u
    );
    // Every import of the two modules is renamed, so no un-gated use of the real names can slip in.
    for (const renamed of [
      'DEV_CAMERA_MARKER as CAMERA_MARKER',
      'sceneToTorque as toTorque',
      'DEV_POSE_MARKER as POSE_MARKER',
      'torqueMatrix as toTorqueMatrix'
    ]) {
      expect(body).toContain(renamed);
    }
  });

  test('the lever registry is imported dynamically and only behind the debug gate; no other shell or scene file imports it', async () => {
    for (const file of [
      'renderer/match-engine.ts',
      'scenes/match/scene.ts',
      'engine/engine.ts'
    ]) {
      expect(await read(file)).not.toMatch(/from '[^']*debug\/levers/u);
    }
  });
});
