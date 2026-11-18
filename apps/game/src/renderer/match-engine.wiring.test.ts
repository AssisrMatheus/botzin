// The body's calls into the pools and the effects (T-384 rule 6, T-386 rules 3-5): the body cannot be built in a unit
// test, so each call is pinned on its source until T-393 moves this wiring into the scene. Anchors are the effect and
// pool lines only.
// spec: docs/specs/game/scenes/match.md
import { describe, expect, test } from 'bun:test';

/** The body's source text with every run of whitespace squeezed to one space. */
const body = async () =>
  (
    await Bun.file(new URL('./match-engine.ts', import.meta.url)).text()
  ).replaceAll(/\s+/gu, ' ');

/** Asserts `parts` appear in this order in the text (each after the one before). */
const inOrder = (text: string, parts: readonly string[]) => {
  let from = -1;

  for (const part of parts) {
    const at = text.indexOf(part, from + 1);

    expect(at, part).toBeGreaterThan(from);
    from = at;
  }
};

describe("the body's pools", () => {
  test('the pools are sized from the content, and their growth is logged', async () => {
    const text = await body();

    expect(text).toContain('peaks: inFlightPeaks(content),');
    expect(text).toContain(
      'log: (message) => { log.warn(message); }, maxRenderDpr'
    );
  });
});

describe("the body's effects", () => {
  test('the effects are built from the lightning, then the world emitters are handed over', async () => {
    inOrder(await body(), [
      'rules: mapEnvironment.lightning,',
      'session: () => simLoop.session() ?? matchNet.session(),',
      'terrainCast, waters: mapEnvironment.waters });',
      'const matchEffects = createMatchEffects({',
      'lightning });',
      'matchEffects.attachWorldEmitters(worldEmitters);'
    ]);
  });

  test('a tick starts the effects after the sound and before the HUD', async () => {
    inOrder(await body(), [
      'sound.handleTick(report); matchEffects.onTick(report); //',
      'hud.onTick(report);'
    ]);
  });

  test('a restart clears the entities, then the effects, then the HUD', async () => {
    inOrder(await body(), [
      'driver.clear(); matchEffects.reset(); hud.clear();'
    ]);
  });

  test('a frame ages the effects after the entity step, with the latest snapshot', async () => {
    inOrder(await body(), [
      'driver.step(); matchEffects.advance(delta, simLoop.latest());'
    ]);
  });

  test('the stepped path ages the effects with every slice it advances', async () => {
    inOrder(await body(), [
      'simLoop.advance(); //',
      'matchEffects.advance(Math.min(left, MAX_FRAME_MS), simLoop.latest());'
    ]);
  });

  test('the strikes are drawn each frame at the sim tick the frame reached', async () => {
    expect(await body()).toContain(
      'lightning.update(clock.seconds, snapshot.tick, camera);'
    );
  });

  test('the dev strike passes the mission fields; the seam reports the lightning', async () => {
    const text = await body();

    expect(text).toContain('lightning.strikeAt(x, y, clock.seconds, fields);');
    expect(text).toContain('lightning: () => lightning.describe(),');
  });

  test('dispose frees the effects after the inspector, before the world', async () => {
    inOrder(await body(), [
      'inspector?.dispose(); matchEffects.dispose(); //',
      'matchWorld.dispose();'
    ]);
  });

  test('a failed start frees the effects before the sound is freed', async () => {
    // `fail` runs the list last built first, so the effects are registered before the sound (old body: sound, then effects).
    inOrder(await body(), [
      'driver.dispose(); }, //',
      '() => { matchEffects.dispose(); }, () => { sound.dispose(); } );'
    ]);
  });
});
